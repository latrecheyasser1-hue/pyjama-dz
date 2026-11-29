// Shared CodPilot variant SKU generation and matching helpers (safe for browser & Node ESM)

function stableShortHash(input) {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36).toUpperCase();
}

/**
 * Normalize a color or size value into a URL/SKU-safe deterministic token.
 * Non-ASCII inputs (e.g. Arabic color names) get a deterministic hash suffix so distinct variants never collide.
 */
export function normalizeSkuToken(raw, fallback = 'STD') {
  const s = String(raw ?? '').trim();
  if (!s) return fallback;

  // Strip Latin diacritics first so French words like "Rose foncé" become clean "ROSE-FONCE"
  const folded = s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const hasUnmappedNonAscii = /[^\u0020-\u007E]/.test(folded);
  const ascii = folded
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toUpperCase();

  if (hasUnmappedNonAscii) {
    const h = stableShortHash(s.toLowerCase());
    return ascii ? `${ascii}-${h}` : `V${h}`;
  }

  return ascii || fallback;
}

export function sanitizeParentSku(raw) {
  return String(raw ?? '').trim().replace(/\s+/g, '-');
}

/**
 * Build a deterministic CodPilot variant SKU from parent SKU + color + size.
 * Example: buildCodPilotVariantSku('Kt-261008M', 'ROUGE', 'M') -> 'Kt-261008M-ROUGE-M'
 */
export function buildCodPilotVariantSku(parentSku, color, size) {
  const base = sanitizeParentSku(parentSku);
  if (!base) return '';

  const colorToken = normalizeSkuToken(color, 'STD');
  const sizeToken = normalizeSkuToken(size, 'STD');
  const full = `${base}-${colorToken}-${sizeToken}`;
  if (full.length <= 96) return full;

  const tail = `-${stableShortHash(full)}`;
  return `${full.slice(0, 96 - tail.length)}${tail}`;
}

/**
 * Flatten a product's colorVariants JSON into exportable CodPilot Color/Size variant rows.
 * Skips boutique-only pseudo-colors when regular storefront colors exist.
 */
export function extractExportableColorVariants(product) {
  let rawVariants = product?.colorVariants;
  if (typeof rawVariants === 'string') {
    try {
      rawVariants = JSON.parse(rawVariants);
    } catch {
      rawVariants = [];
    }
  }
  if (!Array.isArray(rawVariants) || rawVariants.length === 0) return [];

  const isBoutiqueVariant = (v) => {
    const label = String(v?.color || v?.name || '').trim().toLowerCase();
    return label.includes('محل') || label.includes('boutique') || label.includes('حانيت');
  };

  const nonBoutique = rawVariants.filter(v => v && !isBoutiqueVariant(v));
  const selectedVariants = nonBoutique.length > 0 ? nonBoutique : rawVariants.filter(Boolean);

  const flattened = [];
  selectedVariants.forEach(cv => {
    const colorName = String(cv.color || cv.name || '').replace(/\r?\n/g, ' ').trim() || 'Standard';
    const stockEntries = (cv.stock && typeof cv.stock === 'object' && !Array.isArray(cv.stock))
      ? Object.entries(cv.stock)
      : [];

    if (stockEntries.length > 0) {
      stockEntries.forEach(([rawSize, rawQty]) => {
        const sizeName = String(rawSize || '').replace(/\r?\n/g, ' ').trim() || 'Standard';
        flattened.push({
          color: colorName,
          size: sizeName,
          qty: Math.max(0, Number(rawQty) || 0),
          variantName: `${colorName} / ${sizeName}`
        });
      });
    } else {
      flattened.push({
        color: colorName,
        size: 'Standard',
        qty: 0,
        variantName: `${colorName} / Standard`
      });
    }
  });

  return flattened;
}

export function normalizeVariantLabel(raw) {
  return String(raw ?? '')
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function cleanOrderDimension(raw) {
  const n = normalizeVariantLabel(raw);
  if (!n || n === 'غير محدد' || n === 'n/a') return '';
  return n;
}

function splitVariantSegments(raw) {
  return normalizeVariantLabel(raw).split(/\s*[/|,]\s*|\s+-\s+/).filter(Boolean);
}

/**
 * Resolve the exact CodPilot variant SKU from CodPilot's GET /products catalog when available.
 * Falls back safely to parentSku if the product in CodPilot has no variants imported yet.
 */
export function findMatchingCodPilotVariantSku({ parentSku, color, size, catalog }) {
  const rawBaseSku = String(parentSku ?? '').trim();
  const baseSku = sanitizeParentSku(rawBaseSku);
  if (!baseSku || !Array.isArray(catalog) || catalog.length === 0) return baseSku || rawBaseSku;

  const baseSkuLower = baseSku.toLowerCase();
  const rawBaseSkuLower = rawBaseSku.toLowerCase();

  // 1. If the caller already passed a known variant SKU directly, keep it
  for (const cpProd of catalog) {
    const variants = Array.isArray(cpProd?.variants) ? cpProd.variants : [];
    const directVariant = variants.find(v => {
      const vs = String(v?.sku || '').trim().toLowerCase();
      return vs === baseSkuLower || vs === rawBaseSkuLower;
    });
    if (directVariant?.sku) return String(directVariant.sku).trim();
  }

  // 2. Locate parent product in CodPilot catalog (matches with or without spaces)
  const cpProd = catalog.find(p => {
    const ps = String(p?.sku || '').trim().toLowerCase();
    const psSanitized = sanitizeParentSku(p?.sku).toLowerCase();
    return ps === baseSkuLower || ps === rawBaseSkuLower || psSanitized === baseSkuLower;
  });
  const variants = Array.isArray(cpProd?.variants) ? cpProd.variants : [];
  if (!cpProd || variants.length === 0) return baseSku;

  const wantColor = cleanOrderDimension(color);
  const wantSize = cleanOrderDimension(size);

  // 3. Exact match against our deterministic variant SKU format
  const deterministicSku = buildCodPilotVariantSku(cpProd.sku || baseSku, color || 'Standard', size || 'Standard');
  if (deterministicSku) {
    const detLower = deterministicSku.toLowerCase();
    const skuMatch = variants.find(v => String(v?.sku || '').trim().toLowerCase() === detLower);
    if (skuMatch?.sku) return String(skuMatch.sku).trim();
  }

  // 4. Match by CodPilot variant name (e.g. "ROUGE / M", "Rouge - M", "M / Rouge")
  if (wantColor && wantSize) {
    const exactFormats = new Set([
      `${wantColor} / ${wantSize}`,
      `${wantSize} / ${wantColor}`,
      `${wantColor} - ${wantSize}`,
      `${wantSize} - ${wantColor}`
    ]);
    const exactNameMatch = variants.find(v => exactFormats.has(normalizeVariantLabel(v?.name)));
    if (exactNameMatch?.sku) return String(exactNameMatch.sku).trim();

    const segmentMatch = variants.find(v => {
      const segs = splitVariantSegments(v?.name);
      return segs.includes(wantColor) && segs.includes(wantSize);
    });
    if (segmentMatch?.sku) return String(segmentMatch.sku).trim();
  }

  // 5. Fallback for single-dimension products (e.g. color + "Standard")
  if (wantColor) {
    const colorOnlyMatch = variants.find(v => {
      const segs = splitVariantSegments(v?.name);
      return segs.includes(wantColor) && (!wantSize || wantSize === 'standard' || segs.includes('standard'));
    });
    if (colorOnlyMatch?.sku) return String(colorOnlyMatch.sku).trim();
  }

  if (wantSize) {
    const sizeOnlyMatch = variants.find(v => {
      const segs = splitVariantSegments(v?.name);
      return segs.includes(wantSize) && (!wantColor || wantColor === 'standard' || segs.includes('standard'));
    });
    if (sizeOnlyMatch?.sku) return String(sizeOnlyMatch.sku).trim();
  }

  return baseSku;
}
