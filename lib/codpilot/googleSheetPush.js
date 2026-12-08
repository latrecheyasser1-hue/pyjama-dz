import { sanitizeParentSku } from '../../src/utils/codpilotSku.js';
import {
  normalizePhone10,
  extractWilayaName,
  cleanCommuneOrAddress,
  checkIsStopdesk
} from './helpers.js';

const DEFAULT_SHEET_WEBHOOK_URL =
  'https://script.google.com/macros/s/AKfycbyJRvITcgxsLA1vBnm8ypsPWBJ9maeNpDcXA2YOdEvjkuGdOt-hx9jCY2-dCrzRerkQ/exec';
const DEFAULT_SHEET_WEBHOOK_SECRET = 'pyjama_dz_sheet_2026_sec';

function formatAlgeriaDateTime(rawDate) {
  try {
    const d = rawDate ? new Date(rawDate) : new Date();
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Africa/Algiers',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    }).formatToParts(isNaN(d.getTime()) ? new Date() : d);

    const get = (t) => parts.find(p => p.type === t)?.value || '';
    return `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')}`;
  } catch {
    return new Date().toISOString().slice(0, 16).replace('T', ' ');
  }
}

function formatDeliveryCompany(raw) {
  const s = String(raw || '').trim();
  if (!s || s === 'غير محدد') return '';
  const low = s.toLowerCase();
  if (low.includes('yalidine')) return 'Yalidine';
  if (low.includes('zr')) return 'ZR Express';
  return s;
}

/**
 * Build exact 13-column rows (A..M) for Google Sheet "PYJAMA DZ / OCTOMATIC" (Sheet1):
 * A: NAME | B: PHONE NUMBER | C: WILAYA | D: BALADIYA | E: PRODUCT NAME | F: SKU |
 * G: COULOUR | H: TAILLE | I: DATE | J: DELIVERY COMPANY | K: STOPDESK/HOME |
 * L: PRODUCT PRICE | M: QUANTITY
 */
export function buildGoogleSheetRowsForOrder({ order, rawItems, skuMap, isAbandoned = false }) {
  const baseName = String(order?.clientName || '').trim() || (isAbandoned ? 'زبون محتمل' : 'Client');
  const name = isAbandoned && !baseName.includes('غير مكتملة')
    ? `[غير مكتملة] ${baseName}`
    : baseName;
  const phone = normalizePhone10(order?.phone);
  const wilaya = extractWilayaName(order?.wilaya);
  const baladiya = cleanCommuneOrAddress(order?.commune);
  const dateStr = formatAlgeriaDateTime(order?.created_at || order?.date);
  const deliveryCompany = formatDeliveryCompany(order?.deliveryCompany);
  const stopdeskHome = checkIsStopdesk(order) ? 'Stopdesk' : 'Home';

  const filteredRaw = Array.isArray(rawItems)
    ? rawItems.filter(it => it && !it.isDiscount && !it.isExchangeMeta)
    : [];

  const itemsList = filteredRaw.length > 0
    ? filteredRaw
    : [{
        product: order?.product || 'Produit',
        color: order?.color || order?.colorVariant || '',
        size: order?.size || '',
        qty: order?.quantity || 1,
        price: order?.price || 0,
        sku: order?.sku || order?.barcode || ''
      }];

  const isMulti = itemsList.length > 1;
  const productNames = [];
  const skus = [];
  const colours = [];
  const tailles = [];
  const tailleColours = [];
  let totalQty = 0;
  let computedSum = 0;

  for (const it of itemsList) {
    const rawTitle = String(it?.product || it?.title || order?.product || '').trim();
    const cleanTitle = rawTitle.replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim() || rawTitle;
    const rawColour = String(it?.color || order?.color || order?.colorVariant || '').trim();
    const colour = (rawColour === 'غير محدد' || rawColour === 'Standard' || rawColour === 'Couleur Standard') ? '' : rawColour;
    const rawTaille = String(it?.size || order?.size || '').trim();
    const taille = (rawTaille === 'غير محدد' || rawTaille === 'Standard') ? '' : rawTaille;
    const qty = Math.max(1, parseInt(it?.qty || it?.quantity, 10) || 1);
    const parentSku = sanitizeParentSku(
      it?.sku ||
      it?.barcode ||
      (it?.productId && skuMap ? skuMap.get(String(it.productId)) : '') ||
      ''
    );
    const unitPrice = Math.max(0, Math.round(Number(it?.price ?? 0)));

    const variantParts = [colour, taille].filter(Boolean);
    const titleWithVariant = variantParts.length > 0
      ? `${cleanTitle} - ${variantParts.join(' - ')}`
      : cleanTitle;

    const tcParts = [taille, colour].filter(Boolean);

    productNames.push((isMulti || qty > 1) ? `${titleWithVariant} (x${qty})` : titleWithVariant);
    if (parentSku) skus.push(parentSku);
    colours.push(colour || '-');
    tailles.push(taille || '-');
    tailleColours.push(tcParts.length > 0 ? tcParts.join(' - ') : '-');
    totalQty += qty;
    computedSum += unitPrice * qty;
  }

  const orderTotal = Math.max(0, Math.round(Number(order?.price || 0))) || computedSum;
  const uniqueSkus = Array.from(new Set(skus));

  return [{
    name,
    phone,
    wilaya,
    baladiya,
    productName: productNames.join(' | '),
    sku: (isMulti ? skus : uniqueSkus).join(' | '),
    colour: colours.every(c => c === '-') ? '' : colours.join(' | '),
    taille: tailles.every(t => t === '-') ? '' : tailles.join(' | '),
    date: dateStr,
    deliveryCompany,
    stopdeskHome,
    productPrice: orderTotal,
    quantity: totalQty || 1,
    tailleColour: tailleColours.every(x => x === '-') ? '' : tailleColours.join(' | ')
  }];
}

export async function pushOrderToGoogleSheet({ order, rawItems, skuMap, isAbandoned = false }) {
  const webhookUrl = (process.env.GOOGLE_SHEET_WEBHOOK_URL || DEFAULT_SHEET_WEBHOOK_URL).trim();
  const secret = (process.env.GOOGLE_SHEET_WEBHOOK_SECRET || DEFAULT_SHEET_WEBHOOK_SECRET).trim();
  if (!webhookUrl) return { ok: false, skipped: true };

  const rows = buildGoogleSheetRowsForOrder({ order, rawItems, skuMap, isAbandoned });
  if (rows.length === 0) return { ok: false, skipped: true };

  try {
    const res = await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      redirect: 'follow',
      body: JSON.stringify({
        secret,
        sheetName: 'Sheet1',
        rows
      }),
      signal: AbortSignal.timeout(8000)
    });
    const text = await res.text();
    let json = {};
    try { json = text ? JSON.parse(text) : {}; } catch { json = { raw: text }; }
    return { ok: Boolean(res.ok && json?.ok), added: json?.added || 0, error: json?.error || null };
  } catch (err) {
    console.warn('[GoogleSheet] Push notice:', err?.message || err);
    return { ok: false, error: err?.message || 'Sheet push failed' };
  }
}
