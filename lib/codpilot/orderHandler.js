import {
  SUPABASE_URL,
  supabaseHeaders,
  applyCorsHeaders,
  isAuthorizedAdminOrCron,
  getCodPilotConfig,
  fetchCodPilotProductsCatalog,
  findMatchingCodPilotVariantSku,
  normalizePhone10,
  extractWilayaName,
  cleanCommuneOrAddress,
  checkIsStopdesk,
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
        `${SUPABASE_URL}/rest/v1/products?id=in.(${inList})&select=id,title,barcode`,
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
      console.warn('[CodPilot Order] Product SKU lookup notice:', err?.message || err);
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

    // Do not push internal accounts, reclamations, in-store POS tickets, or wholesale orders
    const isInternalOrExcluded = Boolean(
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

    const effectiveAbandoned = Boolean(isAbandoned || order.status === 'abandonnee');
    const existingCp = extractCodPilotMeta(order);

    if (!forceResend && existingCp.sent) {
      // Allow a previously pushed abandoned lead to be resent only if the shopper later finalized the order
      const isUpgradingAbandonedToReal = existingCp.mode === 'abandoned' && !effectiveAbandoned;
      if (!isUpgradingAbandonedToReal) {
        return res.status(200).json({
          success: true,
          skipped: true,
          codpilotId: existingCp.codpilotId || null,
          codpilotTracking: existingCp.codpilotTracking || null
        });
      }
    }

    const cleanPhone = normalizePhone10(order.phone);
    if (!/^(05|06|07)\d{8}$/.test(cleanPhone)) {
      return res.status(400).json({ success: false, error: 'Invalid 10-digit Algerian phone number' });
    }

    const cfg = await getCodPilotConfig();
    if (!cfg.apiToken || !cfg.apiId || !cfg.subdomain) {
      const missingErr = 'CodPilot API credentials are not configured';
      const errItems = mergeCodPilotMetaIntoItems(order, {
        sent: false,
        error: missingErr,
        mode: effectiveAbandoned ? 'abandoned' : 'new',
        syncedAt: new Date().toISOString()
      });
      await fetch(`${SUPABASE_URL}/rest/v1/orders?id=eq.${encodeURIComponent(order.id)}`, {
        method: 'PATCH',
        headers: supabaseHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ items: errItems }),
        signal: AbortSignal.timeout(4000)
      }).catch(() => { });
      return res.status(500).json({ success: false, error: missingErr });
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

    const [skuMap, codpilotCatalog] = await Promise.all([
      resolveSkuMapForItems(rawItems),
      fetchCodPilotProductsCatalog(cfg)
    ]);

    // Build CodPilot products[] grouped by resolved variant SKU (fallback to parent SKU if variants aren't imported in CodPilot yet)
    const skuTotals = new Map();
    const variantLines = [];
    let matchedVariantsCount = 0;

    rawItems.forEach(it => {
      const parentSku = String(
        it.sku ||
        it.barcode ||
        (it.productId ? skuMap.get(String(it.productId)) : '') ||
        ''
      ).trim();
      const rawColor = String(it.color || order.color || order.colorVariant || '').trim();
      const rawSize = String(it.size || order.size || '').trim();
      const qty = Math.max(1, parseInt(it.qty || it.quantity, 10) || 1);

      const resolvedCpSku = parentSku
        ? findMatchingCodPilotVariantSku({
          parentSku,
          color: rawColor,
          size: rawSize,
          catalog: codpilotCatalog
        })
        : '';

      if (resolvedCpSku && parentSku && resolvedCpSku.toLowerCase() !== parentSku.toLowerCase()) {
        matchedVariantsCount++;
      } else if (resolvedCpSku && codpilotCatalog.some(p => Array.isArray(p?.variants) && p.variants.some(v => String(v?.sku || '').trim().toLowerCase() === resolvedCpSku.toLowerCase()))) {
        matchedVariantsCount++;
      }

      const skuKey = resolvedCpSku || String(it.product || 'UNSET-SKU').replace(/\s*\([^)]*\)/g, '').trim().slice(0, 60);
      skuTotals.set(skuKey, (skuTotals.get(skuKey) || 0) + qty);

      const colorTxt = rawColor || 'غير محدد';
      const sizeTxt = rawSize || 'غير محدد';
      const baseTitle = String(it.product || skuKey).replace(/\s*\([^)]*\)/g, '').trim() || skuKey;
      variantLines.push(`${baseTitle} [${colorTxt} / ${sizeTxt}] x${qty}`);
    });

    const codpilotProducts = Array.from(skuTotals.entries()).map(([sku, quantity]) => ({
      sku,
      quantity
    }));

    const wilayaName = extractWilayaName(order.wilaya);
    const cleanCommune = cleanCommuneOrAddress(order.commune);
    const isStopdesk = checkIsStopdesk(order);
    const customerName = String(order.clientName || '').trim() || (effectiveAbandoned ? 'زبون محتمل (غير مكتمل)' : 'زبون');
    const customerAddress = (cleanCommune || wilayaName || 'غير محدد').slice(0, 255);

    const deliveryCompanyLabel = String(order.deliveryCompany || '').trim();
    const typeLabel = effectiveAbandoned ? '⚠️ طلبية غير مكتملة (متروكة)' : '✅ طلبية جديدة من الموقع';
    const noteParts = [
      typeLabel,
      variantLines.join(' + '),
      deliveryCompanyLabel && deliveryCompanyLabel !== 'غير محدد' ? `الشركة: ${deliveryCompanyLabel}` : ''
    ].filter(Boolean);

    const payload = {
      api_id: cfg.apiId,
      customer_name: customerName.slice(0, 255),
      customer_phone: cleanPhone,
      customer_address: customerAddress,
      is_stopdesk: isStopdesk,
      ...(wilayaName ? { wilaya_name: wilayaName } : {}),
      ...(cleanCommune && !isStopdesk ? { commune_name: cleanCommune } : {}),
      total: Math.max(0, Math.round(Number(order.price || 0))),
      delivery_note: noteParts.join(' | ').slice(0, 500),
      products: codpilotProducts,
      meta_data: {
        site_order_id: String(order.id).slice(0, 500),
        order_type: (effectiveAbandoned ? 'ABANDONED_CART - طلبية متروكة' : 'NEW_ORDER - طلبية جديدة').slice(0, 500),
        variants: variantLines.join(' ; ').slice(0, 500),
        delivery_company: (deliveryCompanyLabel || 'غير محدد').slice(0, 500),
        delivery_mode: (isStopdesk ? 'Stopdesk / مكتب' : 'Domicile / منزل').slice(0, 500)
      }
    };

    // Push orders (both finalized and abandoned) to Google Sheet (non-blocking, deduplicated via existingCp.sheetSent)
    const shouldPushSheet = !existingCp.sheetSent || (existingCp.mode === 'abandoned' && !effectiveAbandoned);
    const sheetPushPromise = shouldPushSheet
      ? pushOrderToGoogleSheet({ order, rawItems, skuMap, isAbandoned: effectiveAbandoned })
      : Promise.resolve({ ok: Boolean(existingCp.sheetSent), skipped: true });

    const [cpRes, sheetResult] = await Promise.all([
      fetch(`${cfg.baseUrl}/order/create`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${cfg.apiToken}`,
          'Content-Type': 'application/json',
          'Accept': 'application/json'
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(10000)
      }),
      sheetPushPromise
    ]);

    const cpRawText = await cpRes.text();
    let cpJson = {};
    try { cpJson = cpRawText ? JSON.parse(cpRawText) : {}; } catch { cpJson = { raw: cpRawText }; }

    if (!cpRes.ok) {
      const errMsg = cpJson?.message || cpJson?.error || `HTTP ${cpRes.status}`;
      const failedItems = mergeCodPilotMetaIntoItems(order, {
        sent: false,
        error: String(errMsg).slice(0, 250),
        mode: effectiveAbandoned ? 'abandoned' : 'new',
        sheetSent: Boolean(existingCp.sheetSent || sheetResult?.ok),
        syncedAt: new Date().toISOString()
      });
      await fetch(`${SUPABASE_URL}/rest/v1/orders?id=eq.${encodeURIComponent(order.id)}`, {
        method: 'PATCH',
        headers: supabaseHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ items: failedItems }),
        signal: AbortSignal.timeout(4000)
      }).catch(() => { });

      console.error('[CodPilot Create Order Error]', cpRes.status, cpJson);
      return res.status(cpRes.status >= 400 && cpRes.status < 600 ? cpRes.status : 502).json({
        success: false,
        error: isAdminCaller ? errMsg : 'CodPilot order sync failed',
        ...(isAdminCaller ? { details: cpJson } : {})
      });
    }

    const cpOrderObj = cpJson?.data || cpJson?.order || cpJson;
    const codpilotId = cpOrderObj?.id ?? null;
    const codpilotTracking = cpOrderObj?.tracking ?? null;

    const successItems = mergeCodPilotMetaIntoItems(order, {
      sent: true,
      error: null,
      codpilotId,
      codpilotTracking,
      mode: effectiveAbandoned ? 'abandoned' : 'new',
      stockDeducted: !effectiveAbandoned,
      stockRestored: false,
      sheetSent: Boolean(existingCp.sheetSent || sheetResult?.ok),
      syncedAt: new Date().toISOString()
    });

    const patchBody = { items: successItems };
    if (codpilotTracking && !order.trackingNumber) {
      patchBody.trackingNumber = String(codpilotTracking);
    }

    await fetch(`${SUPABASE_URL}/rest/v1/orders?id=eq.${encodeURIComponent(order.id)}`, {
      method: 'PATCH',
      headers: supabaseHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(patchBody),
      signal: AbortSignal.timeout(4000)
    }).catch(e => console.warn('[CodPilot] Could not persist sync metadata to Supabase:', e?.message || e));

    return res.status(200).json({
      success: true,
      codpilotId,
      codpilotTracking,
      variantMatched: matchedVariantsCount === rawItems.length,
      mode: effectiveAbandoned ? 'abandoned' : 'new',
      ...(isAdminCaller ? { items: successItems } : {})
    });
  } catch (err) {
    console.error('[CodPilot Order Handler Error]', err);
    return res.status(500).json({ success: false, error: err?.message || 'Internal Server Error' });
  }
}
