// Shared CodPilot REST API v1 helpers and stock-restoration utilities
import { findMatchingCodPilotVariantSku } from '../src/utils/codpilotSku.js';

export { findMatchingCodPilotVariantSku };

export const SUPABASE_URL = process.env.VITE_SUPABASE_URL || 'https://qnbwyblbxtwubmuejwtp.supabase.co';
export const SUPABASE_KEY = process.env.VITE_SUPABASE_ANON_KEY || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InFuYnd5YmxieHR3dWJtdWVqd3RwIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODMxMDEwMDUsImV4cCI6MjA5ODY3NzAwNX0.CyhfuvI0IW1hxwDEkcih54uIH6T2kSU1pH_OPOz7Eoo';

const ADMIN_PARCEL_SECRET = process.env.ADMIN_PARCEL_SECRET || process.env.VITE_ADMIN_PARCEL_SECRET || 'pyjama_dz_sec_99a8b7c6d5e4f3';
const CRON_SECRET = process.env.CRON_SECRET || 'pyjama_dz_cron_sec_88f9e0a1b2c3';

export function supabaseHeaders(extra = {}) {
  return {
    'apikey': SUPABASE_KEY,
    'Authorization': `Bearer ${SUPABASE_KEY}`,
    ...extra
  };
}

export function applyCorsHeaders(req, res) {
  const origin = req.headers.origin || '*';
  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization,x-admin-token,x-internal-secret');
}

export function isAuthorizedAdminOrCron(req) {
  if (req.headers['x-vercel-cron'] === '1') return true;

  const authHeader = req.headers['authorization'] || '';
  if (authHeader.startsWith('Bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (bearer && (bearer === CRON_SECRET || bearer === ADMIN_PARCEL_SECRET)) return true;
  }

  const headerToken = req.headers['x-admin-token'] || req.headers['x-internal-secret'] || '';
  if (headerToken && (headerToken === CRON_SECRET || headerToken === ADMIN_PARCEL_SECRET)) return true;

  const query = req.query || {};
  const queryToken = query.cron_secret || query.secret || query.token || '';
  if (queryToken && (queryToken === CRON_SECRET || queryToken === ADMIN_PARCEL_SECRET)) return true;

  return false;
}

/**
 * Load CodPilot credentials from env vars first, then override/fill from Supabase settings.
 */
export async function getCodPilotConfig() {
  const cfg = {
    subdomain: (process.env.CODPILOT_SUBDOMAIN || 'pyjama-dz').trim(),
    apiToken: (process.env.CODPILOT_API_TOKEN || '').trim(),
    apiId: (process.env.CODPILOT_API_ID || '').trim()
  };

  try {
    const res = await fetch(
      `${SUPABASE_URL}/rest/v1/settings?key=in.(codpilot_subdomain,codpilot_api_token,codpilot_api_id)&select=key,value`,
      { headers: supabaseHeaders(), signal: AbortSignal.timeout(4000) }
    );
    if (res.ok) {
      const rows = await res.json();
      if (Array.isArray(rows)) {
        rows.forEach(r => {
          const val = String(r?.value || '').trim();
          if (!val) return;
          if (r.key === 'codpilot_subdomain') cfg.subdomain = val;
          if (r.key === 'codpilot_api_token') cfg.apiToken = val;
          if (r.key === 'codpilot_api_id') cfg.apiId = val;
        });
      }
    }
  } catch (err) {
    console.warn('[CodPilot] Could not read settings overrides:', err?.message || err);
  }

  cfg.baseUrl = `https://${cfg.subdomain}.codpilot.net/api/v1`;
  return cfg;
}

/**
 * Fetch active CodPilot catalog products (including variants[]) for SKU resolution.
 * Gracefully returns [] if network or rate limit prevents lookup so order creation still succeeds.
 */
export async function fetchCodPilotProductsCatalog(cfg, maxPages = 5) {
  if (!cfg?.apiToken || !cfg?.baseUrl) return [];
  const catalog = [];

  try {
    for (let page = 1; page <= maxPages; page++) {
      const res = await fetch(`${cfg.baseUrl}/products?page=${page}&size=100`, {
        headers: {
          'Authorization': `Bearer ${cfg.apiToken}`,
          'Accept': 'application/json'
        },
        signal: AbortSignal.timeout(4500)
      });
      if (!res.ok) break;
      const json = await res.json().catch(() => null);
      const rows = Array.isArray(json?.data) ? json.data : [];
      catalog.push(...rows);

      const lastPage = Number(json?.meta?.last_page || 1);
      if (page >= lastPage || rows.length === 0) break;
    }
  } catch (err) {
    console.warn('[CodPilot] Product catalog lookup fallback:', err?.message || err);
  }

  return catalog;
}

export function normalizePhone10(rawPhone) {
  let digits = String(rawPhone || '').replace(/\D/g, '');
  if (digits.startsWith('213') && digits.length >= 12) {
    digits = '0' + digits.slice(3);
  } else if (digits.length === 9 && /^[567]/.test(digits)) {
    digits = '0' + digits;
  }
  return digits.slice(0, 10);
}

export function extractWilayaName(rawWilaya) {
  const s = String(rawWilaya || '').trim();
  if (!s) return '';
  return s
    .replace(/^\d{1,2}\s*[-–]\s*/, '')
    .replace(/\([^)]*\)/g, '')
    .trim();
}

export function cleanCommuneOrAddress(rawCommune) {
  return String(rawCommune || '')
    .replace(/^\[BUREAU\]\s*/i, '')
    .trim();
}

export function checkIsStopdesk(order) {
  const mode = String(order?.deliveryMode || '').toLowerCase();
  const comm = String(order?.commune || '').toLowerCase();
  return mode.includes('bureau') || mode.includes('مكتب') || comm.includes('[bureau]') || comm.includes('stopdesk');
}

export function extractCodPilotMeta(order) {
  if (!order) return {};
  if (Array.isArray(order.items) && order.items[0]?._cp && typeof order.items[0]._cp === 'object') {
    return order.items[0]._cp;
  }
  return {};
}

export function mergeCodPilotMetaIntoItems(order, cpPatch) {
  const existingItems = Array.isArray(order?.items) && order.items.length > 0
    ? order.items.map(it => ({ ...it }))
    : [{
        productId: order?.productId || '',
        product: order?.product || 'منتج',
        color: order?.color || 'Standard',
        size: order?.size || 'Standard',
        qty: Math.max(1, parseInt(order?.qty || order?.quantity, 10) || 1),
        price: Number(order?.price || 0),
        sku: order?.sku || order?.barcode || ''
      }];

  const prevCp = (existingItems[0]?._cp && typeof existingItems[0]._cp === 'object') ? existingItems[0]._cp : {};
  existingItems[0] = {
    ...existingItems[0],
    _cp: {
      ...prevCp,
      ...cpPatch
    }
  };
  return existingItems;
}

const VALID_PRODUCT_DB_COLUMNS = [
  'title', 'category', 'purchasePrice', 'price', 'oldPrice',
  'supplier', 'images', 'barcode', 'description', 'colorVariants', 'created_at'
];

function sanitizeProductForDb(prodObj) {
  const sanitized = {};
  VALID_PRODUCT_DB_COLUMNS.forEach(col => {
    if (prodObj && prodObj[col] !== undefined) {
      sanitized[col] = prodObj[col];
    }
  });
  return sanitized;
}

/**
 * Restore product inventory cleanly for a cancelled or returned order.
 * Returns the number of product rows updated.
 */
export async function restoreStockForOrder(order, workingProducts) {
  if (!order || !Array.isArray(workingProducts) || workingProducts.length === 0) return 0;

  const isPosOrder = Boolean(
    order.isPos === true ||
    order.orderType === 'hanoot' ||
    order.deliveryMode === 'محل البيع المباشر' ||
    order.deliveryMode === 'pos'
  );
  const isGrosOrder = Boolean(
    order.orderType === 'gros' ||
    order.orderType === 'super_gros' ||
    order.deliveryMode === 'gros'
  );

  const orderItems = Array.isArray(order.items) && order.items.length > 0
    ? order.items
    : (order.productId || order.product
        ? [{
            productId: order.productId,
            product: order.product,
            color: order.color || order.colorVariant,
            size: order.size,
            qty: order.qty || order.quantity || 1,
            sku: order.sku || order.barcode
          }]
        : []);

  let restoredProductsCount = 0;

  for (const item of orderItems) {
    if (!item || item.isDiscount || item._incompleteVariant || item.isExchangeMeta) continue;

    let targetProducts = [];
    if (item.productId) {
      const exactProd = workingProducts.find(
        p => p && String(p.id).trim().toLowerCase() === String(item.productId).trim().toLowerCase()
      );
      if (exactProd) targetProducts = [exactProd];
    }

    const itemSkuOrBarcode = String(item.sku || item.barcode || '').trim();
    if (targetProducts.length === 0) {
      targetProducts = workingProducts.filter(p => {
        if (!p) return false;
        const cat = String(p.category || '').trim();
        const isBoutiqueProd = cat.startsWith('boutique__') || cat === '__boutique__';
        const isGrosProd = cat.startsWith('gros__') || cat.startsWith('super_gros__');
        if (isPosOrder && isGrosProd) return false;
        if (isGrosOrder && !isGrosProd) return false;
        if (isPosOrder && !isBoutiqueProd && workingProducts.some(other => other.title === p.title && String(other.category).startsWith('boutique__'))) {
          return false;
        }
        if (itemSkuOrBarcode && p.barcode) {
          const cleanBarcode = String(p.barcode).trim().toLowerCase();
          const cleanItemSku = itemSkuOrBarcode.toLowerCase();
          if (cleanBarcode === cleanItemSku || cleanItemSku.startsWith(`${cleanBarcode}-`)) return true;
        }
        if (p.title && item.product) {
          const cleanItemTitle = String(item.product).replace(/\s*\([^)]*\)/g, '').trim().toLowerCase();
          const cleanProdTitle = String(p.title).trim().toLowerCase();
          if (cleanProdTitle === cleanItemTitle) return true;
        }
        return false;
      });
    }

    if (targetProducts.length === 0 && item.product) {
      const cleanItemTitle = String(item.product).replace(/\s*\([^)]*\)/g, '').trim().toLowerCase();
      const fallbackProd = workingProducts.find(p => {
        if (!p || !p.title) return false;
        const cat = String(p.category || '').trim();
        const isGrosProd = cat.startsWith('gros__') || cat.startsWith('super_gros__');
        if (isPosOrder && isGrosProd) return false;
        if (isGrosOrder && !isGrosProd) return false;
        const cleanProdTitle = String(p.title).trim().toLowerCase();
        return cleanProdTitle.includes(cleanItemTitle) || cleanItemTitle.includes(cleanProdTitle);
      });
      if (fallbackProd) targetProducts.push(fallbackProd);
    }

    for (const product of targetProducts) {
      const updatedPayload = {};
      const restoreQty = Math.max(1, parseInt(item.qty || item.quantity, 10) || 1);

      let colorVariantsArr = product.colorVariants;
      if (typeof colorVariantsArr === 'string') {
        try { colorVariantsArr = JSON.parse(colorVariantsArr); } catch { colorVariantsArr = []; }
      }

      if (Array.isArray(colorVariantsArr) && colorVariantsArr.length > 0) {
        const targetColor = String(item.color || '').trim().toLowerCase();
        const targetSize = String(item.size || '').trim().toLowerCase();
        let targetVariantIdx = -1;

        if (targetColor && targetColor !== 'غير محدد') {
          targetVariantIdx = colorVariantsArr.findIndex(v => {
            if (!v) return false;
            const vColor = String(v.name || v.color || '').trim().toLowerCase();
            const isBoutique = vColor.includes('محل') || vColor.includes('boutique') || vColor.includes('حانيت');
            return !isBoutique && (vColor === targetColor || vColor.includes(targetColor) || targetColor.includes(vColor));
          });
          if (targetVariantIdx === -1) {
            targetVariantIdx = colorVariantsArr.findIndex(v => {
              if (!v) return false;
              const vColor = String(v.name || v.color || '').trim().toLowerCase();
              return vColor === targetColor || vColor.includes(targetColor) || targetColor.includes(vColor);
            });
          }
        }

        if (targetVariantIdx === -1 && targetSize) {
          targetVariantIdx = colorVariantsArr.findIndex(v => {
            if (!v || !v.stock) return false;
            return Object.keys(v.stock).some(k => String(k).trim().toLowerCase() === targetSize);
          });
        }
        if (targetVariantIdx === -1) targetVariantIdx = 0;

        updatedPayload.colorVariants = colorVariantsArr.map((v, idx) => {
          if (idx === targetVariantIdx && v && v.stock) {
            const sizeKey = Object.keys(v.stock).find(k => String(k).trim().toLowerCase() === targetSize) || item.size;
            if (!sizeKey || sizeKey === 'غير محدد') return v;
            const currentStock = parseInt(v.stock[sizeKey], 10) || 0;
            return { ...v, stock: { ...v.stock, [sizeKey]: currentStock + restoreQty } };
          }
          return v;
        });
      } else {
        const fallbackSize = (item.size && item.size !== 'غير محدد') ? item.size : 'Standard';
        updatedPayload.colorVariants = [{
          color: (item.color && item.color !== 'غير محدد') ? item.color : 'Standard',
          colorHex: '#CBD5E1',
          image: '',
          stock: { [fallbackSize]: restoreQty }
        }];
      }

      const safePayload = sanitizeProductForDb(updatedPayload);
      if (Object.keys(safePayload).length > 0) {
        const updRes = await fetch(`${SUPABASE_URL}/rest/v1/products?id=eq.${encodeURIComponent(product.id)}`, {
          method: 'PATCH',
          headers: supabaseHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify(safePayload),
          signal: AbortSignal.timeout(5000)
        });
        if (updRes.ok) {
          restoredProductsCount++;
          const updatedProdFull = { ...product, ...safePayload };
          const idx = workingProducts.findIndex(p => String(p.id) === String(product.id));
          if (idx !== -1) workingProducts[idx] = updatedProdFull;
        } else {
          const patchErr = await updRes.text().catch(() => '');
          console.error('[CodPilot Sync] Failed to update product stock:', updRes.status, patchErr);
        }
      }
    }
  }

  return restoredProductsCount;
}
