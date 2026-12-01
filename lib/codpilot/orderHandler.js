import {
  SUPABASE_URL,
  supabaseHeaders,
  applyCorsHeaders,
  isAuthorizedAdminOrCron,
  normalizePhone10,
  extractCodPilotMeta,
  mergeCodPilotMetaIntoItems
} from './helpers.js';
import { pushOrderToGoogleSheet } from './googleSheetPush.js';

async function fetchOrderWithRetry(orderId) {
  const url = `${SUPABASE_URL}/rest/v1/orders?id=eq.${encodeURIComponent(orderId)}&select=*&limit=1`;
  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await fetch(url, { headers: supabaseHeaders(), signal: AbortSignal.timeout(5000) });
    if (res.ok) {
      const rows = await res.json();
      if (Array.isArray(rows) && rows[0]) return rows[0];
    }
    if (attempt === 0) {
      await new Promise(r => setTimeout(r, 650));
    }
  }
  return null;
}

async function resolveSkuMapForItems(orderItems) {
  const skuById = new Map();
  const productIds = Array.from(new Set(orderItems.map(i => i?.productId).filter(Boolean)));
  if (productIds.length > 0) {
    try {
      const inList = productIds.map(id => encodeURIComponent(id)).join(',');
      const res = await fetch(
        `${SUPABASE_URL}/rest/v1/products?id=in.(${inList})&select=id,barcode`,
        { headers: supabaseHeaders(), signal: AbortSignal.timeout(4000) }
      );
      if (res.ok) {
        const rows = await res.json();
        if (Array.isArray(rows)) {
          rows.forEach(p => {
            skuById.set(String(p.id), String(p.barcode || '').trim());
          });
        }
      }
    } catch (err) {
      console.warn('[GoogleSheet Order] Product SKU lookup notice:', err?.message || err);
    }
  }
  return skuById;
}

export default async function handler(req, res) {
  applyCorsHeaders(req, res);

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ success: false, error: 'Method Not Allowed' });
  }

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const { orderId, isAbandoned = false, forceResend = false } = body;
    const isAdminCaller = isAuthorizedAdminOrCron(req);

    if (forceResend && !isAdminCaller) {
      return res.status(401).json({ success: false, error: 'Unauthorized: admin token required for forceResend' });
    }

    if (!orderId) {
      return res.status(400).json({ success: false, error: 'orderId is required' });
    }

    const order = await fetchOrderWithRetry(orderId);
    if (!order) {
      return res.status(404).json({ success: false, error: 'Order not found in Supabase' });
    }

    // Do not push abandoned orders, internal accounts, reclamations, in-store POS tickets, or wholesale orders
    const isInternalOrExcluded = Boolean(
      isAbandoned ||
      order.status === 'abandonnee' ||
      order.status === 'account' ||
      order.deliveryMode === 'reclamation' ||
      order.deliveryCompany === 'RECLAMATION' ||
      order.orderType === 'reclamation' ||
      order.isPos === true ||
      order.orderType === 'hanoot' ||
      order.deliveryMode === 'محل البيع المباشر' ||
      order.deliveryMode === 'pos' ||
      order.commune === 'المتجر الحضوري' ||
      order.clientName === 'زبون المحل (بيع حضوري)' ||
      order.orderType === 'gros' ||
      order.orderType === 'super_gros' ||
      order.deliveryMode === 'gros'
    );
    if (isInternalOrExcluded) {
      return res.status(200).json({ success: true, skipped: true, reason: 'Excluded order channel' });
    }

    const effectiveAbandoned = false;
    const existingMeta = extractCodPilotMeta(order);

    if (!forceResend && existingMeta.sheetSent) {
      const isUpgradingAbandonedToReal = existingMeta.mode === 'abandoned' && !effectiveAbandoned;
      if (!isUpgradingAbandonedToReal) {
        return res.status(200).json({
          success: true,
          skipped: true,
          sheetSent: true
        });
      }
    }

    const cleanPhone = normalizePhone10(order.phone);
    if (!/^(05|06|07)\d{8}$/.test(cleanPhone)) {
      return res.status(400).json({ success: false, error: 'Invalid 10-digit Algerian phone number' });
    }

    const rawItems = Array.isArray(order.items) && order.items.length > 0
      ? order.items.filter(it => it && !it.isDiscount && !it.isExchangeMeta)
      : [{
          product: order.product || 'منتج',
          color: order.color || order.colorVariant || '',
          size: order.size || '',
          qty: order.quantity || 1,
          price: order.price || 0,
          sku: order.sku || order.barcode || ''
        }];

    const needsSkuLookup = rawItems.some(it => !it?.sku && !it?.barcode && it?.productId);
    const skuMap = needsSkuLookup ? await resolveSkuMapForItems(rawItems) : new Map();

    const sheetResult = await pushOrderToGoogleSheet({
      order,
      rawItems,
      skuMap,
      isAbandoned: effectiveAbandoned
    });

    if (!sheetResult?.ok) {
      const errMsg = sheetResult?.error || 'Google Sheet sync failed';
      const failedItems = mergeCodPilotMetaIntoItems(order, {
        sheetSent: Boolean(existingMeta.sheetSent),
        sheetError: String(errMsg).slice(0, 250),
        mode: effectiveAbandoned ? 'abandoned' : 'new',
        syncedAt: new Date().toISOString()
      });
      await fetch(`${SUPABASE_URL}/rest/v1/orders?id=eq.${encodeURIComponent(order.id)}`, {
        method: 'PATCH',
        headers: supabaseHeaders({ 'Content-Type': 'application/json', Prefer: 'return=minimal' }),
        body: JSON.stringify({ items: failedItems }),
        signal: AbortSignal.timeout(4000)
      }).catch(() => {});

      return res.status(502).json({
        success: false,
        error: isAdminCaller ? errMsg : 'Google Sheet order sync failed'
      });
    }

    const successItems = mergeCodPilotMetaIntoItems(order, {
      sheetSent: true,
      sheetError: null,
      mode: effectiveAbandoned ? 'abandoned' : 'new',
      syncedAt: new Date().toISOString()
    });

    await fetch(`${SUPABASE_URL}/rest/v1/orders?id=eq.${encodeURIComponent(order.id)}`, {
      method: 'PATCH',
      headers: supabaseHeaders({ 'Content-Type': 'application/json', Prefer: 'return=minimal' }),
      body: JSON.stringify({ items: successItems }),
      signal: AbortSignal.timeout(4000)
    }).catch(e => console.warn('[GoogleSheet] Could not persist sync metadata to Supabase:', e?.message || e));

    return res.status(200).json({
      success: true,
      sheetSent: true,
      mode: effectiveAbandoned ? 'abandoned' : 'new',
      ...(isAdminCaller ? { items: successItems } : {})
    });
  } catch (err) {
    console.error('[GoogleSheet Order Handler Error]', err);
    return res.status(500).json({ success: false, error: err?.message || 'Internal Server Error' });
  }
}
