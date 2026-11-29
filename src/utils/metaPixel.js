export const META_PIXEL_ID = '1003773158952572';

const BACKOFFICE_PATH_PREFIXES = ['/admin', '/pos', '/cashier', '/emballage', '/embalage', '/ali'];
const trackedPurchaseOrderIds = new Set();

function isBackofficeContext(pathname = '') {
  if (typeof window === 'undefined') return true;
  const host = (window.location.hostname || '').toLowerCase();
  if (host.startsWith('admin.')) return true;
  const clean = String(pathname || window.location.pathname || '/').toLowerCase();
  return BACKOFFICE_PATH_PREFIXES.some(prefix => clean === prefix || clean.startsWith(`${prefix}/`));
}

function getFbq() {
  if (typeof window === 'undefined' || typeof window.fbq !== 'function') return null;
  return window.fbq;
}

function normalizePathKey(pathname) {
  try {
    return decodeURIComponent(pathname || '/').toLowerCase().replace(/\/+$/, '') || '/';
  } catch {
    return String(pathname || '/').toLowerCase().replace(/\/+$/, '') || '/';
  }
}

/**
 * Track SPA PageView transitions without double-firing on initial HTML load or backoffice routes.
 */
export function trackMetaPageView(pathname) {
  if (typeof window === 'undefined') return;
  const targetPath = pathname || window.location.pathname || '/';
  if (isBackofficeContext(targetPath)) return;

  const fbq = getFbq();
  if (!fbq) return;

  const nextKey = normalizePathKey(targetPath);
  const prevKey = window.__pyjamaLastTrackedPixelPath
    ? normalizePathKey(window.__pyjamaLastTrackedPixelPath)
    : null;

  if (prevKey === nextKey) return;

  window.__pyjamaLastTrackedPixelPath = targetPath;
  fbq('track', 'PageView');
}

/**
 * Track AddToCart event with standard Meta e-commerce parameters (DZD).
 */
export function trackMetaAddToCart({ product, quantity = 1, unitPrice = 0, variantColor = '', size = '' } = {}) {
  if (isBackofficeContext()) return;
  const fbq = getFbq();
  if (!fbq || !product) return;

  const safeQty = Math.max(1, Number(quantity) || 1);
  const priceNum = Math.max(0, Number(unitPrice ?? product.price) || 0);
  const contentId = String(product.sku || product.barcode || product.id || product.title || 'item');
  const variantSuffix = [variantColor, size].filter(v => v && v !== 'Standard' && v !== 'Couleur Standard').join(' / ');
  const contentName = variantSuffix ? `${product.title || 'Produit'} (${variantSuffix})` : (product.title || 'Produit');

  fbq('track', 'AddToCart', {
    content_ids: [contentId],
    content_name: contentName,
    content_category: String(product.category || 'pyjama'),
    content_type: 'product',
    contents: [
      {
        id: contentId,
        quantity: safeQty,
        item_price: priceNum
      }
    ],
    value: Math.round(priceNum * safeQty * 100) / 100,
    currency: 'DZD',
    num_items: safeQty
  });
}

/**
 * Track Purchase event once per finalized customer order with eventID deduplication.
 */
export function trackMetaPurchase({ orderId, items = [], value = 0 } = {}) {
  if (isBackofficeContext()) return;
  const fbq = getFbq();
  if (!fbq) return;

  const dedupKey = orderId ? String(orderId) : null;
  if (dedupKey && trackedPurchaseOrderIds.has(dedupKey)) return;
  if (dedupKey) trackedPurchaseOrderIds.add(dedupKey);

  const validItems = Array.isArray(items) ? items : [];
  const contents = validItems.map((it, idx) => {
    const qty = Math.max(1, Number(it.qty || it.quantity) || 1);
    const itemPrice = Math.max(0, Number(it.price) || 0);
    const id = String(it.sku || it.barcode || it.productId || it.id || `item_${idx + 1}`);
    return { id, quantity: qty, item_price: itemPrice };
  });

  const contentIds = contents.length > 0 ? contents.map(c => c.id) : ['order'];
  const totalQty = contents.reduce((sum, c) => sum + c.quantity, 0) || 1;
  const computedItemsSum = contents.reduce((sum, c) => sum + (c.item_price * c.quantity), 0);
  const finalValue = Math.max(0, Number(value) || computedItemsSum || 0);
  const contentName = validItems.map(it => it.product || it.title || '').filter(Boolean).join(' + ') || 'Commande Pyjama DZ';

  const payload = {
    content_ids: contentIds,
    content_name: contentName,
    content_type: 'product',
    contents,
    value: Math.round(finalValue * 100) / 100,
    currency: 'DZD',
    num_items: totalQty,
    ...(dedupKey ? { order_id: dedupKey } : {})
  };

  if (dedupKey) {
    fbq('track', 'Purchase', payload, { eventID: `purchase_${dedupKey}` });
  } else {
    fbq('track', 'Purchase', payload);
  }
}
