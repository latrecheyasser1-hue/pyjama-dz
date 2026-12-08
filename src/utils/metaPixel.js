export const META_PIXEL_ID = '1003773158952572';
export const TIKTOK_PIXEL_ID = 'DCBUA8BC77U4IHGGTJOG';
export const META_PIXEL_CURRENCY = 'USD';
export const DZD_TO_USD_RATE = 240;
export const GA4_MEASUREMENT_ID = 'G-5NE585ZY50';
export const GOOGLE_TAG_CONTAINER_ID = 'GTM-M5HL3JPC';

const BACKOFFICE_PATH_PREFIXES = ['/admin', '/pos', '/cashier', '/emballage', '/embalage', '/ali'];
const trackedPurchaseOrderIds = new Set();
const lastAddToCartByKey = new Map();
const PURCHASE_FP_COOLDOWN_MS = 60 * 1000;
const ADD_TO_CART_DEBOUNCE_MS = 1500;

function hasSessionTrackedOrder(dedupKey) {
  if (!dedupKey || typeof sessionStorage === 'undefined') return false;
  try {
    const raw = sessionStorage.getItem('pyjama_tracked_purchase_ids');
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) && arr.includes(dedupKey);
  } catch {
    return false;
  }
}

function markSessionTrackedOrder(dedupKey) {
  if (!dedupKey || typeof sessionStorage === 'undefined') return;
  try {
    const raw = sessionStorage.getItem('pyjama_tracked_purchase_ids');
    const arr = raw ? JSON.parse(raw) : [];
    const next = Array.isArray(arr) ? [...arr.filter(id => id !== dedupKey), dedupKey].slice(-30) : [dedupKey];
    sessionStorage.setItem('pyjama_tracked_purchase_ids', JSON.stringify(next));
  } catch {}
}

function isDuplicatePurchaseFingerprint(fp) {
  if (!fp || typeof sessionStorage === 'undefined') return false;
  try {
    const raw = sessionStorage.getItem('pyjama_last_purchase_fp');
    if (!raw) return false;
    const parsed = JSON.parse(raw);
    if (parsed && parsed.fp === fp && (Date.now() - Number(parsed.at || 0)) < PURCHASE_FP_COOLDOWN_MS) {
      return true;
    }
  } catch {}
  return false;
}

function markPurchaseFingerprint(fp) {
  if (!fp || typeof sessionStorage === 'undefined') return;
  try {
    sessionStorage.setItem('pyjama_last_purchase_fp', JSON.stringify({ fp, at: Date.now() }));
  } catch {}
}

function isBackofficeContext(pathname = '') {
  if (typeof window === 'undefined') return true;
  const host = (window.location?.hostname || '').toLowerCase();
  if (host.startsWith('admin.')) return true;
  const clean = String(pathname || window.location?.pathname || '/').toLowerCase();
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

function getTtq() {
  if (typeof window === 'undefined' || !window.ttq || typeof window.ttq.track !== 'function') return null;
  return window.ttq;
}

function normalizePathKey(pathname) {
  try {
    return decodeURIComponent(pathname || '/').toLowerCase().replace(/\/+$/, '') || '/';
  } catch {
    return String(pathname || '/').toLowerCase().replace(/\/+$/, '') || '/';
  }
}

export function convertDzdToUsd(amountDzd) {
  const numericDzd = Math.max(0, Number(amountDzd) || 0);
  if (numericDzd === 0) return 0.01;
  return Math.max(0.01, Math.round((numericDzd / DZD_TO_USD_RATE) * 100) / 100);
}

/**
 * Track SPA PageView transitions across Meta Pixel & Google Analytics 4 without double-firing on initial load or backoffice routes.
 */
export function trackMetaPageView(pathname) {
  try {
    if (typeof window === 'undefined') return;
    const targetPath = pathname || window.location?.pathname || '/';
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

    const ttq = getTtq();
    if (ttq && typeof ttq.page === 'function') {
      ttq.page();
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
  } catch (err) {
    console.warn('Pixel PageView note:', err);
  }
}

/**
 * Track AddToCart across Meta Pixel (USD) & Google Analytics 4 (USD).
 */
export function trackMetaAddToCart({ product, quantity = 1, unitPrice = 0, variantColor = '', size = '' } = {}) {
  try {
    if (isBackofficeContext() || !product) return;

    const safeQty = Math.max(1, Number(quantity) || 1);
    const unitDzd = Math.max(0, Number(unitPrice ?? product.price) || 0);
    const unitUsd = convertDzdToUsd(unitDzd);
    const totalUsd = convertDzdToUsd(unitDzd * safeQty);
    const contentId = String(product.sku || product.barcode || product.id || product.title || 'item');
    const nowTs = Date.now();
    const atcKey = `${contentId}|${variantColor}|${size}`;
    const prevAtcAt = lastAddToCartByKey.get(atcKey) || 0;
    if (nowTs - prevAtcAt < ADD_TO_CART_DEBOUNCE_MS) return;
    lastAddToCartByKey.set(atcKey, nowTs);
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
            item_price: unitUsd
          }
        ],
        value: totalUsd,
        currency: META_PIXEL_CURRENCY,
        num_items: safeQty
      });
    }

    const ttq = getTtq();
    if (ttq) {
      ttq.track('AddToCart', {
        contents: [
          {
            content_id: contentId,
            content_type: 'product',
            content_name: contentName,
            quantity: safeQty,
            price: unitUsd
          }
        ],
        value: totalUsd,
        currency: META_PIXEL_CURRENCY
      });
    }

    const gtag = getGtag();
    if (gtag) {
      gtag('event', 'add_to_cart', {
        currency: META_PIXEL_CURRENCY,
        value: totalUsd,
        items: [
          {
            item_id: contentId,
            item_name: product.title || 'Produit',
            item_category: categoryName,
            ...(variantSuffix ? { item_variant: variantSuffix } : {}),
            price: unitUsd,
            quantity: safeQty
          }
        ]
      });
    }
  } catch (err) {
    console.warn('Pixel AddToCart note:', err);
  }
}

/**
 * Track Purchase once per finalized customer order across Meta Pixel (USD, Meta-validated) & Google Analytics 4.
 */
export function trackMetaPurchase({ orderId, items = [], value = 0 } = {}) {
  try {
    if (isBackofficeContext()) return;

    const dedupKey = orderId ? String(orderId) : null;
    if (dedupKey && (trackedPurchaseOrderIds.has(dedupKey) || hasSessionTrackedOrder(dedupKey))) return;

    const validItems = Array.isArray(items) ? items : [];
    const contents = validItems.map((it, idx) => {
      const qty = Math.max(1, Number(it.qty || it.quantity) || 1);
      const itemDzd = Math.max(0, Number(it.price) || 0);
      const id = String(it.sku || it.barcode || it.productId || it.id || `item_${idx + 1}`);
      return { id, quantity: qty, item_price: convertDzdToUsd(itemDzd) };
    });

    const contentIds = contents.length > 0 ? contents.map(c => c.id) : ['order'];
    const totalQty = contents.reduce((sum, c) => sum + c.quantity, 0) || 1;
    const computedDzdSum = validItems.reduce(
      (sum, it) => sum + ((Math.max(0, Number(it.price) || 0)) * (Math.max(1, Number(it.qty || it.quantity) || 1))),
      0
    );
    const totalDzd = Math.max(0, Number(value) || computedDzdSum || 0);
    const finalUsdValue = convertDzdToUsd(totalDzd);
    const purchaseFp = `${contentIds.slice().sort().join(',')}|${totalQty}|${finalUsdValue}`;
    if (isDuplicatePurchaseFingerprint(purchaseFp)) return;

    if (dedupKey) {
      trackedPurchaseOrderIds.add(dedupKey);
      markSessionTrackedOrder(dedupKey);
    }
    markPurchaseFingerprint(purchaseFp);
    const contentName = validItems.map(it => it.product || it.title || '').filter(Boolean).join(' + ') || 'Commande Pyjama DZ';

    const fbq = getFbq();
    if (fbq) {
      const payload = {
        content_ids: contentIds,
        content_name: contentName,
        content_type: 'product',
        contents,
        value: finalUsdValue,
        currency: META_PIXEL_CURRENCY,
        num_items: totalQty
      };

      if (dedupKey) {
        fbq('track', 'Purchase', payload, { eventID: `purchase_${dedupKey}` });
      } else {
        fbq('track', 'Purchase', payload);
      }
    }

    const ttq = getTtq();
    if (ttq) {
      const ttContents = validItems.map((it, idx) => ({
        content_id: String(it.sku || it.barcode || it.productId || it.id || `item_${idx + 1}`),
        content_type: 'product',
        content_name: String(it.product || it.title || 'Produit'),
        quantity: Math.max(1, Number(it.qty || it.quantity) || 1),
        price: convertDzdToUsd(it.price)
      }));
      const ttPayload = {
        contents: ttContents.length > 0 ? ttContents : [{ content_id: 'order', content_type: 'product', content_name: contentName, quantity: totalQty, price: finalUsdValue }],
        value: finalUsdValue,
        currency: META_PIXEL_CURRENCY
      };
      if (dedupKey) {
        ttq.track('CompletePayment', ttPayload, { event_id: `purchase_${dedupKey}` });
      } else {
        ttq.track('CompletePayment', ttPayload);
      }
    }

    const gtag = getGtag();
    if (gtag) {
      gtag('event', 'purchase', {
        transaction_id: dedupKey || `ord_${Date.now()}`,
        currency: META_PIXEL_CURRENCY,
        value: finalUsdValue,
        items: validItems.map((it, idx) => ({
          item_id: String(it.sku || it.barcode || it.productId || it.id || `item_${idx + 1}`),
          item_name: String(it.product || it.title || 'Produit'),
          ...(it.color || it.size ? { item_variant: [it.color, it.size].filter(Boolean).join(' / ') } : {}),
          price: convertDzdToUsd(it.price),
          quantity: Math.max(1, Number(it.qty || it.quantity) || 1)
        }))
      });
    }
  } catch (err) {
    console.warn('Pixel Purchase note:', err);
  }
}
