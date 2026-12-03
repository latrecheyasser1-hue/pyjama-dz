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

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const res = String(reader.result || '');
      const comma = res.indexOf(',');
      resolve(comma >= 0 ? res.slice(comma + 1) : res);
    };
    reader.onerror = () => reject(new Error('تعذر قراءة ملف الفيديو'));
    reader.readAsDataURL(blob);
  });
}

/**
 * Upload an Instagram Reel video (.mp4 / .mov / .webm) directly to Cloudflare R2
 * in safe 2.2MB chunks so both localhost and Vercel Hobby serverless limits work seamlessly.
 */
export const uploadReelVideoToR2 = async (file, onProgress) => {
  if (!file) throw new Error('يرجى اختيار ملف فيديو');
  const maxBytes = 35 * 1024 * 1024;
  if (file.size > maxBytes) {
    throw new Error('حجم الفيديو كبير جداً (الحد الأقصى 35MB). يرجى رفع فيديو أقصر أو مضغوط.');
  }

  const chunkSize = 2.2 * 1024 * 1024; // ~2.93MB base64 JSON (< 4.5MB Vercel limit)
  const totalChunks = Math.max(1, Math.ceil(file.size / chunkSize));
  const uploadId = `reel_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const extMatch = String(file.name || '').toLowerCase().match(/\.(mp4|webm|mov)$/);
  const ext = extMatch ? extMatch[1] : 'mp4';

  let finalUrl = '';
  for (let i = 0; i < totalChunks; i++) {
    const start = i * chunkSize;
    const end = Math.min(file.size, start + chunkSize);
    const slice = file.slice(start, end);
    const chunkBase64 = await blobToBase64(slice);

    const res = await fetch('/api/product-image', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-admin-token': ADMIN_TOKEN
      },
      body: JSON.stringify({
        action: 'upload-reel-video',
        uploadId,
        chunkIndex: i,
        totalChunks,
        chunkBase64,
        ext
      })
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.success) {
      throw new Error(data?.error || `فشل رفع الفيديو (HTTP ${res.status})`);
    }

    if (typeof onProgress === 'function') {
      onProgress(Math.round(((i + 1) / totalChunks) * 100));
    }

    if (data.done && data.url) {
      finalUrl = data.url;
    }
  }

  if (!finalUrl) {
    throw new Error('لم يتم استلام رابط الفيديو من Cloudflare R2');
  }

  return finalUrl;
};
