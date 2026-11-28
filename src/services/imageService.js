/**
 * Cloudflare R2 Image Upload Service
 * Automatically uploads client-compressed images directly to Cloudflare R2
 * Deduplicates concurrent/repeated uploads of the same base64 payload.
 */

const ADMIN_TOKEN = import.meta.env.VITE_ADMIN_PARCEL_SECRET || 'pyjama_dz_sec_99a8b7c6d5e4f3';
const uploadPromiseCache = new Map();

export const isHostedImageUrl = (val) =>
  typeof val === 'string' && (val.startsWith('http://') || val.startsWith('https://'));

export const uploadImageToR2 = async (base64Data, folder = 'products', { strict = false } = {}) => {
  if (!base64Data || typeof base64Data !== 'string') return base64Data;

  if (isHostedImageUrl(base64Data)) {
    return base64Data;
  }

  const cacheKey = `${folder}:${base64Data.length}:${base64Data.slice(0, 64)}:${base64Data.slice(-64)}`;
  if (uploadPromiseCache.has(cacheKey)) {
    return uploadPromiseCache.get(cacheKey);
  }

  const task = (async () => {
    try {
      const res = await fetch('/api/product-image', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-admin-token': ADMIN_TOKEN
        },
        body: JSON.stringify({ image: base64Data, folder })
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success || !data?.url) {
        throw new Error(data?.error || `Upload failed with status ${res.status}`);
      }

      return data.url;
    } catch (err) {
      uploadPromiseCache.delete(cacheKey);
      console.warn('Cloudflare R2 upload error:', err.message);
      if (strict) {
        throw err;
      }
      return base64Data;
    }
  })();

  uploadPromiseCache.set(cacheKey, task);
  return task;
};
