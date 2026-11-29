export const META_PIXEL_ID = '1003773158952572';
export const GA4_MEASUREMENT_ID = 'G-5NE585ZY50';
export const GOOGLE_TAG_CONTAINER_ID = 'GTM-M5HL3JPC';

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

function getGtag() {
  if (typeof window === 'undefined' || typeof window.gtag !== 'function') return null;
  return window.gtag;
}

function normalizePathKey(pathname) {
  try {
    return decodeURIComponent(pathname || '/').toLowerCase().replace(/\/+$/, '') || '/';
  } catch {
    return String(pathname || '/').toLowerCase().replace(/\/+$/, '') || '/';
  }
}

/**
 * Track SPA PageView transitions across Meta Pixel & Google Analytics 4 without double-firing on initial load or backoffice routes.
 */
export function trackMetaPageView(pathname) {
  if (typeof window === 'undefined') return;
  const targetPath = pathname || window.location.pathname || '/';
  if (isBackofficeContext(targetPath)) return;

  const nextKey = normalizePathKey(targetPath);
  const prevKey = window.__pyjamaLastTrackedPixelPath
    ? normalizePathKey(window.__pyjamaLastTrackedPixelPath)
    : null;

  if (prevKey === nextKey) return;
  window.__pyjamaLastTrackedPixelPath = targetPath;

  const fbq = getFbq();
  if (fbq) {
    fbq('track', 'PageView');
  }

  const gtag = getGtag();
  if (gtag) {
    gtag('event', 'page_view', {
      send_to: GA4_MEASUREMENT_ID,
      page_path: targetPath,
      page_location: window.location?.href || targetPath,
      page_title: typeof document !== 'undefined' ? document.title : 'Pyjama DZ'
    });
  }
}

/**
 * Track AddToCart across Meta Pixel & Google Analytics 4 with standard e-commerce parameters (DZD).
 */
export function trackMetaAddToCart({ product, quantity = 1, unitPrice = 0, variantColor = '', size = '' } = {}) {
  if (isBackofficeContext() || !product) return;

  const safeQty = Math.max(1, Number(quantity) || 1);
  const priceNum = Math.max(0, Number(unitPrice ?? product.price) || 0);
  const totalValue = Math.round(priceNum * safeQty * 100) / 100;
  const contentId = String(product.sku || product.barcode || product.id || product.title || 'item');
  const variantSuffix = [variantColor, size].filter(v => v && v !== 'Standard' && v !== 'Couleur Standard').join(' / ');
  const contentName = variantSuffix ? `${product.title || 'Produit'} (${variantSuffix})` : (product.title || 'Produit');
  const categoryName = String(product.category || 'pyjama');

  const fbq = getFbq();
  if (fbq) {
    fbq('track', 'AddToCart', {
      content_ids: [contentId],
      content_name: contentName,
      content_category: categoryName,
      content_type: 'product',
      contents: [
        {
          id: contentId,
          quantity: safeQty,
          item_price: priceNum
        }
      ],
      value: totalValue,
      currency: 'DZD',
      num_items: safeQty
    });
  }

  const gtag = getGtag();
  if (gtag) {
    gtag('event', 'add_to_cart', {
      currency: 'DZD',
      value: totalValue,
      items: [
        {
          item_id: contentId,
          item_name: product.title || 'Produit',
          item_category: categoryName,
          ...(variantSuffix ? { item_variant: variantSuffix } : {}),
          price: priceNum,
          quantity: safeQty
        }
      ]
    });
  }
}

/**
 * Track Purchase once per finalized customer order across Meta Pixel & Google Analytics 4.
 */
export function trackMetaPurchase({ orderId, items = [], value = 0 } = {}) {
  if (isBackofficeContext()) return;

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
  const finalValue = Math.round(Math.max(0, Number(value) || computedItemsSum || 0) * 100) / 100;
  const contentName = validItems.map(it => it.product || it.title || '').filter(Boolean).join(' + ') || 'Commande Pyjama DZ';

  const fbq = getFbq();
  if (fbq) {
    const payload = {
      content_ids: contentIds,
      content_name: contentName,
      content_type: 'product',
      contents,
      value: finalValue,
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

  const gtag = getGtag();
  if (gtag) {
    gtag('event', 'purchase', {
      transaction_id: dedupKey || `ord_${Date.now()}`,
      currency: 'DZD',
      value: finalValue,
      items: validItems.map((it, idx) => ({
        item_id: String(it.sku || it.barcode || it.productId || it.id || `item_${idx + 1}`),
        item_name: String(it.product || it.title || 'Produit'),
        ...(it.color || it.size ? { item_variant: [it.color, it.size].filter(Boolean).join(' / ') } : {}),
        price: Math.max(0, Number(it.price) || 0),
        quantity: Math.max(1, Number(it.qty || it.quantity) || 1)
      }))
    });
  }
}
