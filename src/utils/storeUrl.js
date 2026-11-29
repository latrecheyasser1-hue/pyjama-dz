const RESERVED_ROOT_SEGMENTS = new Set([
  'admin',
  'gros',
  'pos',
  'cashier',
  'emballage',
  'embalage',
  'ali',
  'api',
  'assets'
]);

const STATIC_PAGE_MAP = {
  privacy: 'privacy',
  terms: 'terms',
  conditions: 'terms',
  tariffs: 'tariffs',
  shipping: 'tariffs',
  about: 'about',
  shop: 'shop'
};

function safeDecodeSegment(seg) {
  try {
    return decodeURIComponent(seg);
  } catch {
    return seg;
  }
}

/**
 * Strip random base36 timestamp suffix appended when categories are created (e.g. "jbeb-qatifa-mv2fahl5" -> "jbeb-qatifa").
 */
export function stripCategoryTimestampSuffix(rawId) {
  if (!rawId || typeof rawId !== 'string') return '';
  return rawId.replace(/-[a-z0-9]{7,10}$/i, '');
}

/**
 * Convert a title or identifier into a clean, readable URL slug (supports Latin, French accents, Arabic, and digits).
 */
export function slugifySegment(value) {
  if (value === undefined || value === null) return '';
  const normalized = String(value)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();

  return normalized
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '');
}

function isProductHidden(product) {
  if (!product) return true;
  if (product.description && typeof product.description === 'string' && product.description.includes('|||')) {
    try {
      const meta = JSON.parse(product.description.split('|||')[1] || '{}');
      if (meta.isHidden === true || meta.hidden === true || meta.isActiveOnWebsite === false) return true;
      if (meta.isHidden === false || meta.hidden === false || meta.isActiveOnWebsite === true) return false;
    } catch {}
  }
  if (product.isHidden === true || product.is_hidden === true) return true;
  if (product.isActiveOnWebsite === false || product.is_active === false) return true;
  return false;
}

function getRetailProducts(allProducts = []) {
  if (!Array.isArray(allProducts)) return [];
  return allProducts.filter(p => p && (!p.category || !String(p.category).includes('__')) && !isProductHidden(p));
}

/**
 * Resolve a category object from categoriesList matching an id, title, prefix, or alias.
 */
export function resolveCategoryObject(catOrId, categoriesList = []) {
  if (!catOrId) return null;
  if (typeof catOrId === 'object') return catOrId;

  const raw = String(catOrId).toLowerCase().trim();
  if (!raw || raw === 'all') return null;

  const list = Array.isArray(categoriesList) ? categoriesList : [];
  const exact = list.find(c => c && (
    (c.id && String(c.id).toLowerCase().trim() === raw) ||
    (c.title && String(c.title).toLowerCase().trim() === raw) ||
    (c.name && String(c.name).toLowerCase().trim() === raw)
  ));
  if (exact) return exact;

  const strippedRaw = stripCategoryTimestampSuffix(raw);
  const byPrefix = list.find(c => {
    if (!c || !c.id) return false;
    const cId = String(c.id).toLowerCase().trim();
    const cStripped = stripCategoryTimestampSuffix(cId);
    return cStripped === strippedRaw || cId.startsWith(`${raw}-`) || raw.startsWith(`${cId.split('-')[0]}`);
  });
  if (byPrefix) return byPrefix;

  if (['satin', 'coton', 'pyjama', 'pyjamas', 'nuisette', 'sommeil', 'nuit'].some(k => raw.includes(k))) {
    const aliasMatch = list.find(c => c && c.id && String(c.id).toLowerCase().includes('pyjama'));
    if (aliasMatch) return aliasMatch;
  }

  return null;
}

/**
 * Compute clean canonical URL slug for a category.
 */
export function getCategorySlug(catOrId, categoriesList = []) {
  if (!catOrId) return '';
  const rawId = typeof catOrId === 'object' ? String(catOrId.id || '') : String(catOrId);
  const lowerId = rawId.toLowerCase().trim();

  if (!lowerId || lowerId === 'all') return '';
  if (lowerId === 'hot_sale' || lowerId === 'hot' || lowerId === 'hot-sale') return 'hot-sale';
  if (lowerId === 'promo' || lowerId === 'solde' || lowerId === 'soldes') return 'promo';

  const catObj = typeof catOrId === 'object' ? catOrId : resolveCategoryObject(rawId, categoriesList);
  if (catObj) {
    const cIdLower = String(catObj.id || '').toLowerCase().trim();
    if (cIdLower === 'hot_sale' || cIdLower === 'hot') return 'hot-sale';
    if (cIdLower === 'promo' || cIdLower === 'solde') return 'promo';

    const titleSlug = slugifySegment(catObj.title || catObj.name || '');
    if (titleSlug) return titleSlug;

    const idSlug = slugifySegment(stripCategoryTimestampSuffix(catObj.id));
    if (idSlug) return idSlug;
  }

  return slugifySegment(stripCategoryTimestampSuffix(rawId)) || 'collection';
}

/**
 * Compute unique, clean URL slug for a product.
 */
export function getProductSlug(product, allProducts = []) {
  if (!product) return '';
  const baseSlug =
    slugifySegment(product.title) ||
    slugifySegment(product.barcode || product.sku) ||
    slugifySegment(String(product.id || '').slice(0, 8)) ||
    'produit';

  const retail = getRetailProducts(allProducts);
  const hasDuplicateTitle = retail.some(other =>
    other.id !== product.id &&
    (slugifySegment(other.title) || slugifySegment(other.barcode || other.sku)) === baseSlug
  );

  if (hasDuplicateTitle && product.id !== undefined && product.id !== null) {
    const shortId = slugifySegment(String(product.id).slice(0, 6));
    if (shortId) return `${baseSlug}-${shortId}`;
  }

  return baseSlug;
}

export function buildCategoryPath(catOrId, categoriesList = []) {
  const slug = getCategorySlug(catOrId, categoriesList);
  if (!slug) return '/';
  return `/${encodeURIComponent(slug)}`;
}

export function buildProductPath(product, categoriesList = [], allProducts = [], preferredCategoryId = null) {
  if (!product) return '/';
  const categorySource = (preferredCategoryId && preferredCategoryId !== 'all')
    ? preferredCategoryId
    : (product.category || 'collection');
  const catSlug = getCategorySlug(categorySource, categoriesList) || 'collection';
  const prodSlug = getProductSlug(product, allProducts);
  return `/${encodeURIComponent(catSlug)}/${encodeURIComponent(prodSlug)}`;
}

export function findCategoryIdBySlug(rawSlug, categoriesList = [], allProducts = []) {
  const slug = slugifySegment(safeDecodeSegment(rawSlug));
  if (!slug || slug === 'all') return 'all';

  if (slug === 'hot-sale' || slug === 'hot-sales' || slug === 'hotsale' || slug === 'hot') {
    const hotCat = (categoriesList || []).find(c => c && (c.id === 'hot_sale' || c.id === 'hot'));
    return hotCat ? hotCat.id : 'hot_sale';
  }
  if (slug === 'promo' || slug === 'soldes' || slug === 'solde') {
    const promoCat = (categoriesList || []).find(c => c && (c.id === 'promo' || c.id === 'solde'));
    return promoCat ? promoCat.id : 'promo';
  }

  for (const cat of (categoriesList || [])) {
    if (!cat || !cat.id || cat.id === 'all') continue;
    const candidates = [
      getCategorySlug(cat, categoriesList),
      slugifySegment(cat.id),
      slugifySegment(stripCategoryTimestampSuffix(cat.id)),
      slugifySegment(cat.title),
      slugifySegment(cat.name)
    ].filter(Boolean);

    if (candidates.includes(slug)) {
      return cat.id;
    }
  }

  // Also check if slug matches a raw product.category value (e.g. "satin")
  const retail = getRetailProducts(allProducts);
  const matchingProd = retail.find(p => {
    const pCat = String(p.category || '');
    return slugifySegment(pCat) === slug || slugifySegment(stripCategoryTimestampSuffix(pCat)) === slug;
  });

  if (matchingProd) {
    const mappedCat = resolveCategoryObject(matchingProd.category, categoriesList);
    return mappedCat ? mappedCat.id : matchingProd.category;
  }

  return null;
}

export function findProductBySlug(rawSlug, allProducts = []) {
  const decoded = safeDecodeSegment(rawSlug).trim();
  const slug = slugifySegment(decoded);
  if (!slug && !decoded) return null;

  const retail = getRetailProducts(allProducts);

  // 1. Exact canonical slug match
  const exactCanonical = retail.find(p => getProductSlug(p, retail) === slug);
  if (exactCanonical) return exactCanonical;

  // 2. Exact title slug match
  const exactTitle = retail.find(p => slugifySegment(p.title) === slug);
  if (exactTitle) return exactTitle;

  // 3. Exact ID or SKU/barcode match
  const lowerDecoded = decoded.toLowerCase();
  const exactIdOrSku = retail.find(p =>
    String(p.id || '').toLowerCase() === lowerDecoded ||
    slugifySegment(p.barcode || p.sku) === slug
  );
  if (exactIdOrSku) return exactIdOrSku;

  // 4. Short-ID suffix match (e.g. "robe-satin-d8dd8b")
  const bySuffixId = retail.find(p => {
    const shortId = slugifySegment(String(p.id || '').slice(0, 6));
    return shortId && shortId.length >= 4 && slug.endsWith(`-${shortId}`);
  });
  if (bySuffixId) return bySuffixId;

  return null;
}

/**
 * Parse a browser pathname into a typed Storefront route descriptor.
 */
export function parseStorefrontUrl(pathname, categoriesList = [], allProducts = []) {
  const rawSegments = String(pathname || '/')
    .split('/')
    .filter(Boolean)
    .map(safeDecodeSegment);

  if (rawSegments.length === 0) {
    return { type: 'home' };
  }

  const firstLower = rawSegments[0].toLowerCase().trim();

  if (RESERVED_ROOT_SEGMENTS.has(firstLower)) {
    return { type: 'reserved' };
  }

  if (rawSegments.length === 1 && STATIC_PAGE_MAP[firstLower]) {
    return { type: 'static_page', page: STATIC_PAGE_MAP[firstLower] };
  }

  if (rawSegments.length === 1) {
    const categoryId = findCategoryIdBySlug(rawSegments[0], categoriesList, allProducts);
    if (categoryId && categoryId !== 'all') {
      return { type: 'category', categoryId };
    }
    const directProduct = findProductBySlug(rawSegments[0], allProducts);
    if (directProduct) {
      const prodCat = resolveCategoryObject(directProduct.category, categoriesList);
      return {
        type: 'product',
        product: directProduct,
        categoryId: prodCat ? prodCat.id : 'all'
      };
    }
    return { type: 'not_found' };
  }

  if (rawSegments.length === 2) {
    const product = findProductBySlug(rawSegments[1], allProducts);
    if (product) {
      const catFromUrl = findCategoryIdBySlug(rawSegments[0], categoriesList, allProducts);
      const fallbackCat = resolveCategoryObject(product.category, categoriesList);
      return {
        type: 'product',
        product,
        categoryId: catFromUrl || (fallbackCat ? fallbackCat.id : 'all')
      };
    }
    return { type: 'not_found' };
  }

  return { type: 'not_found' };
}
