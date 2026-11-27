import {
  SUPABASE_URL,
  supabaseHeaders,
  applyCorsHeaders,
  isAuthorizedAdminOrCron,
  getCodPilotConfig,
  normalizePhone10,
  extractCodPilotMeta,
  mergeCodPilotMetaIntoItems,
  restoreStockForOrder
} from './_codpilot.js';

const CANCEL_CONFIRMATION_SLUGS = new Set(['cancelled', 'fake_number', 'annulee']);
const DUPLICATE_CONFIRMATION_SLUGS = new Set(['duplicated']);
const RETURNED_FOLLOW_SLUGS = new Set(['returned']);
const CANCELLED_FOLLOW_SLUGS = new Set(['cancelled']);

export default async function handler(req, res) {
  applyCorsHeaders(req, res);

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'GET' && req.method !== 'POST') {
    return res.status(405).json({ success: false, error: 'Method Not Allowed' });
  }

  if (!isAuthorizedAdminOrCron(req)) {
    return res.status(401).json({ success: false, error: 'Unauthorized: Valid CRON_SECRET or Admin token required.' });
  }

  try {
    const cfg = await getCodPilotConfig();
    if (!cfg.apiToken || !cfg.subdomain) {
      return res.status(500).json({ success: false, error: 'CodPilot API credentials missing' });
    }

    // 1. Query CodPilot orders directly (0 bytes of Supabase Egress!)
    const maxPages = Math.min(3, Math.max(1, Number(req.query?.pages || 2)));
    const allCpOrders = [];

    for (let page = 1; page <= maxPages; page++) {
      const cpRes = await fetch(`${cfg.baseUrl}/orders?page=${page}&size=100`, {
        headers: {
          'Authorization': `Bearer ${cfg.apiToken}`,
          'Accept': 'application/json'
        },
        signal: AbortSignal.timeout(10000)
      });

      if (!cpRes.ok) {
        const errTxt = await cpRes.text().catch(() => '');
        return res.status(cpRes.status === 429 ? 429 : 502).json({
          success: false,
          error: `CodPilot API HTTP ${cpRes.status}`,
          details: errTxt.slice(0, 300)
        });
      }

      const cpJson = await cpRes.json();
      const rows = Array.isArray(cpJson?.data) ? cpJson.data : [];
      allCpOrders.push(...rows);

      const lastPage = Number(cpJson?.meta?.last_page || 1);
      if (page >= lastPage || rows.length === 0) break;
    }

    // Filter strictly to orders that are Cancelled or Returned in CodPilot
    const targetCpOrders = allCpOrders.filter(cpOrd => {
      const confSlug = String(cpOrd?.confirmation_status?.slug || '').toLowerCase();
      const followSlug = String(cpOrd?.follow_status?.slug || '').toLowerCase();
      return (
        CANCEL_CONFIRMATION_SLUGS.has(confSlug) ||
        DUPLICATE_CONFIRMATION_SLUGS.has(confSlug) ||
        RETURNED_FOLLOW_SLUGS.has(followSlug) ||
        CANCELLED_FOLLOW_SLUGS.has(followSlug)
      );
    });

    // Zero-Egress optimization: if CodPilot has zero cancelled/returned orders, skip Supabase reads entirely!
    if (targetCpOrders.length === 0) {
      return res.status(200).json({
        success: true,
        checkedCodPilot: allCpOrders.length,
        cancelledOrReturnedInCodPilot: 0,
        restoredOrdersCount: 0,
        updatedStatusOnlyCount: 0,
        message: 'لا توجد طلبيات ملغاة أو روتور في CodPilot حالياً'
      });
    }

    // 2. Fetch lightweight recent non-finalized/sync-eligible Supabase orders
    const ordRes = await fetch(
      `${SUPABASE_URL}/rest/v1/orders?select=id,status,phone,trackingNumber,product,price,items,created_at,deliveryMode&status=in.(nouvelle,confirmee,expediee,abandonnee,annulee,retour)&order=created_at.desc&limit=250`,
      { headers: supabaseHeaders(), signal: AbortSignal.timeout(8000) }
    );
    if (!ordRes.ok) {
      const ordErrText = await ordRes.text().catch(() => '');
      return res.status(500).json({ success: false, error: `Failed to query Supabase orders: ${ordErrText.slice(0, 200)}` });
    }
    const dbOrders = await ordRes.json();
    const ordersList = Array.isArray(dbOrders) ? dbOrders : [];

    // Pre-index Supabase orders for O(1) exact matching and phone matching
    const byCodpilotId = new Map();
    const byTracking = new Map();
    const byPhone9 = new Map();

    ordersList.forEach(o => {
      const cpMeta = extractCodPilotMeta(o);
      if (cpMeta.codpilotId !== undefined && cpMeta.codpilotId !== null) {
        byCodpilotId.set(String(cpMeta.codpilotId), o);
      }
      const trk = cpMeta.codpilotTracking || o.trackingNumber;
      if (trk) byTracking.set(String(trk).trim(), o);

      const p9 = normalizePhone10(o.phone).slice(-9);
      if (p9.length >= 8) {
        if (!byPhone9.has(p9)) byPhone9.set(p9, []);
        byPhone9.get(p9).push(o);
      }
    });

    const matchesToProcess = [];

    for (const cpOrd of targetCpOrders) {
      const confSlug = String(cpOrd?.confirmation_status?.slug || '').toLowerCase();
      const followSlug = String(cpOrd?.follow_status?.slug || '').toLowerCase();
      const isReturned = RETURNED_FOLLOW_SLUGS.has(followSlug);
      const isDuplicateOnly =
        DUPLICATE_CONFIRMATION_SLUGS.has(confSlug) &&
        !CANCEL_CONFIRMATION_SLUGS.has(confSlug) &&
        !isReturned &&
        !CANCELLED_FOLLOW_SLUGS.has(followSlug);

      let matchedDb = byCodpilotId.get(String(cpOrd.id)) || null;
      let isExactMatch = Boolean(matchedDb);

      if (!matchedDb && cpOrd.tracking) {
        matchedDb = byTracking.get(String(cpOrd.tracking).trim()) || null;
        if (matchedDb) isExactMatch = true;
      }

      // Phone fallback strictly excludes ambiguous 'duplicated' status so the valid original isn't cancelled
      if (!matchedDb && !isDuplicateOnly) {
        const cpPhone9 = normalizePhone10(cpOrd.customer_phone).slice(-9);
        const candidates = cpPhone9.length >= 8 ? (byPhone9.get(cpPhone9) || []) : [];
        if (candidates.length === 1) {
          matchedDb = candidates[0];
        } else if (candidates.length > 1) {
          const cpTs = new Date(cpOrd.created_at || 0).getTime();
          const eligible = candidates.find(c => {
            const cCp = extractCodPilotMeta(c);
            if (cCp.stockRestored) return false;
            const cTs = new Date(c.created_at || 0).getTime();
            return !cpTs || !cTs || Math.abs(cpTs - cTs) <= 6 * 3600 * 1000;
          });
          if (eligible) matchedDb = eligible;
        }
      }

      if (!matchedDb) continue;
      if (isDuplicateOnly && !isExactMatch) continue;

      const cpMeta = extractCodPilotMeta(matchedDb);
      if (cpMeta.stockRestored === true) continue;

      const nextDbStatus = isReturned ? 'retour' : 'annulee';
      // Abandoned drafts never deducted stock unless previously converted via _cp.stockDeducted
      const isAbandonedNeverDeducted = matchedDb.status === 'abandonnee' && cpMeta.stockDeducted !== true;
      // Orders manually marked annulee/retour in the past before _cp tracking already restored their stock in UI
      const wasManuallyRestoredBefore = (matchedDb.status === 'annulee' || matchedDb.status === 'retour') && cpMeta.stockRestored === undefined;

      matchesToProcess.push({
        dbOrder: matchedDb,
        cpOrder: cpOrd,
        confSlug,
        followSlug,
        nextDbStatus,
        shouldRestoreStock: !isAbandonedNeverDeducted && !wasManuallyRestoredBefore
      });
    }

    if (matchesToProcess.length === 0) {
      return res.status(200).json({
        success: true,
        checkedCodPilot: allCpOrders.length,
        cancelledOrReturnedInCodPilot: targetCpOrders.length,
        restoredOrdersCount: 0,
        updatedStatusOnlyCount: 0,
        message: 'كل الطلبيات الملغاة والروتور محدّثة ومسترجعة مسبقاً'
      });
    }

    // Fetch products from Supabase ONLY if at least one order genuinely needs stock restoration
    let workingProducts = [];
    const needsProducts = matchesToProcess.some(m => m.shouldRestoreStock);
    if (needsProducts) {
      const prodRes = await fetch(
        `${SUPABASE_URL}/rest/v1/products?select=id,title,category,barcode,colorVariants`,
        { headers: supabaseHeaders(), signal: AbortSignal.timeout(8000) }
      );
      if (!prodRes.ok) {
        const prodErrText = await prodRes.text().catch(() => '');
        return res.status(500).json({ success: false, error: `Failed to query Supabase products: ${prodErrText.slice(0, 200)}` });
      }
      const prodRows = await prodRes.json();
      if (Array.isArray(prodRows)) workingProducts = prodRows;
    }

    let restoredOrdersCount = 0;
    let updatedStatusOnlyCount = 0;
    const restoredOrderIds = [];

    for (const entry of matchesToProcess) {
      const { dbOrder, cpOrder, confSlug, followSlug, nextDbStatus, shouldRestoreStock } = entry;

      let restoredUnits = 0;
      if (shouldRestoreStock && workingProducts.length > 0) {
        restoredUnits = await restoreStockForOrder(dbOrder, workingProducts);
        if (restoredUnits > 0) {
          restoredOrdersCount++;
          restoredOrderIds.push(dbOrder.id);
        }
      } else {
        updatedStatusOnlyCount++;
      }

      const nextItems = mergeCodPilotMetaIntoItems(dbOrder, {
        codpilotId: cpOrder.id,
        codpilotTracking: cpOrder.tracking || null,
        sent: true,
        cpConfSlug: confSlug,
        cpFollowSlug: followSlug,
        stockRestored: !shouldRestoreStock || restoredUnits > 0,
        ...(restoredUnits > 0 ? { restoredAt: new Date().toISOString() } : {})
      });

      const orderPatch = {
        items: nextItems,
        ...(dbOrder.status !== 'abandonnee' ? { status: nextDbStatus } : {}),
        ...(cpOrder.tracking && !dbOrder.trackingNumber ? { trackingNumber: String(cpOrder.tracking) } : {})
      };

      await fetch(`${SUPABASE_URL}/rest/v1/orders?id=eq.${encodeURIComponent(dbOrder.id)}`, {
        method: 'PATCH',
        headers: supabaseHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(orderPatch),
        signal: AbortSignal.timeout(5000)
      });
    }

    return res.status(200).json({
      success: true,
      checkedCodPilot: allCpOrders.length,
      cancelledOrReturnedInCodPilot: targetCpOrders.length,
      restoredOrdersCount,
      updatedStatusOnlyCount,
      restoredOrderIds
    });
  } catch (err) {
    console.error('[CodPilot Sync Error]', err);
    return res.status(500).json({ success: false, error: err?.message || 'Internal Server Error' });
  }
}
