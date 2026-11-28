export const IMAGE_FILE_ACCEPT = 'image/*,.heic,.heif,image/heic,image/heif';

const HEIC_EXTENSION_REGEX = /\.(heic|heif|heics|heifs)$/i;
const HEIC_MIME_REGEX = /^image\/(heic|heif)(-sequence)?$/i;
const SUPPORTED_IMAGE_EXTENSION_REGEX = /\.(heic|heif|heics|heifs|jpg|jpeg|jfif|png|webp|gif|avif|bmp|svg)$/i;
const HEIC_BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx', 'mif1', 'msf1']);

/**
 * Inspect ISO BMFF ftyp header bytes to detect HEIC/HEIF even if renamed or lacking MIME type on Windows.
 */
export async function isHeicFile(file) {
  if (!file) return false;
  if (HEIC_MIME_REGEX.test(file.type || '') || HEIC_EXTENSION_REGEX.test(file.name || '')) {
    return true;
  }

  try {
    const headerBuffer = await file.slice(0, 32).arrayBuffer();
    if (headerBuffer.byteLength < 12) return false;

    const headerText = new TextDecoder('ascii').decode(headerBuffer).split('\0').join(' ');
    const boxType = headerText.slice(4, 8);
    const majorBrand = headerText.slice(8, 12).trim().toLowerCase();

    if (boxType !== 'ftyp') return false;
    if (majorBrand === 'mif1' && headerText.toLowerCase().includes('avif')) {
      return false;
    }
    return HEIC_BRANDS.has(majorBrand);
  } catch {
    return false;
  }
}

/**
 * Validate whether a picked File looks like a supported image (including Windows .heic with empty MIME type).
 */
export async function isSupportedImageFile(file) {
  if (!file) return false;
  if (file.type && file.type.startsWith('image/')) return true;
  if (SUPPORTED_IMAGE_EXTENSION_REGEX.test(file.name || '')) return true;
  return isHeicFile(file);
}

function loadImageFromBlob(blob) {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Image decoding failed in browser'));
    };
    img.src = objectUrl;
  });
}

/**
 * Decode an image Blob into an HTMLImageElement, falling back to lazy-loaded heic-to/csp for iPhone HEIC/HEIF.
 */
async function decodeImageWithHeicFallback(file, onHeicConverting) {
  try {
    const img = await loadImageFromBlob(file);
    return { img, wasHeicConverted: false };
  } catch (nativeErr) {
    const heic = await isHeicFile(file);
    if (!heic) {
      throw nativeErr;
    }

    onHeicConverting?.();
    const { heicTo } = await import('heic-to/csp');
    const convertedBlob = await heicTo({
      blob: file,
      type: 'image/jpeg',
      quality: 0.92
    });
    const img = await loadImageFromBlob(convertedBlob);
    return { img, wasHeicConverted: true };
  }
}

/**
 * Convert (HEIC/HEIF if needed), proportionally resize, and compress any uploaded image into a base64 Data URL.
 */
export async function prepareImageForUpload(file, options = {}) {
  const {
    maxSize = 1200,
    preferredMime = 'image/webp',
    quality = 0.85,
    onHeicConverting
  } = options;

  const { img, wasHeicConverted } = await decodeImageWithHeicFallback(file, onHeicConverting);

  let width = img.naturalWidth || img.width;
  let height = img.naturalHeight || img.height;

  if (maxSize > 0 && (width > maxSize || height > maxSize)) {
    if (width > height) {
      height = Math.round((height * maxSize) / width);
      width = maxSize;
    } else {
      width = Math.round((width * maxSize) / height);
      height = maxSize;
    }
  }

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));

  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

  let dataUrl = canvas.toDataURL(preferredMime, quality);
  if (preferredMime !== 'image/jpeg' && !dataUrl.startsWith(`data:${preferredMime}`)) {
    dataUrl = canvas.toDataURL('image/jpeg', quality);
  }

  return { dataUrl, wasHeicConverted };
}
