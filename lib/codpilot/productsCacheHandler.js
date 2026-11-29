const SUPABASE_URL = process.env.VITE_SUPABASE_URL || 'https://qnbwyblbxtwubmuejwtp.supabase.co';
const SUPABASE_KEY = process.env.VITE_SUPABASE_ANON_KEY || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InFuYnd5YmxieHR3dWJtdWVqd3RwIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODMxMDEwMDUsImV4cCI6MjA5ODY3NzAwNX0.CyhfuvI0IW1hxwDEkcih54uIH6T2kSU1pH_OPOz7Eoo';

const PRODUCTS_PUBLIC_COLUMNS = 'id,title,category,price,oldPrice,images,barcode,description,colorVariants,created_at';

const PUBLIC_SETTINGS_KEYS = [
  'storeName',
  'categories',
  'whatsapp',
  'phoneOrders',
  'instagramUrl',
  'facebookUrl',
  'tiktokUrl',
  'address',
  'googleMapsUrl',
  'googleMaps',
  'facebook',
  'tiktok',
  'hot_sale_products',
  'free_shipping_threshold',
  'announcement_bar',
  'banner_text',
  'banner_active',
  'shipping_rates',
  'product_reviews'
];

function isInlineBase64(val) {
  return typeof val === 'string' && val.trim().startsWith('data:image/');
}

function isLegacyDefaultCategoryImage(val) {
  if (typeof val !== 'string') return false;
  const trimmed = val.trim();
  return trimmed.includes('images.unsplash.com') || trimmed.startsWith('/categories/');
}

function sanitizePublicProduct(p) {
  if (!p || typeof p !== 'object') return p;
  const cleanImages = Array.isArray(p.images)
    ? p.images.filter(img => typeof img === 'string' && !isInlineBase64(img))
    : p.images;

  let cvs = p.colorVariants;
  if (typeof cvs === 'string') {
    try {
      cvs = JSON.parse(cvs);
    } catch {
      cvs = [];
    }
  }
  const cleanVariants = Array.isArray(cvs)
    ? cvs.map(cv => (cv && typeof cv === 'object' && isInlineBase64(cv.image)) ? { ...cv, image: '' } : cv)
    : [];

  return {
    ...p,
    ...(Array.isArray(cleanImages) ? { images: cleanImages } : {}),
    colorVariants: cleanVariants
  };
}

function parsePublicSettings(rows) {
  const settings = {};
  let reviews = null;

  if (!Array.isArray(rows)) return { settings, reviews };

  for (const item of rows) {
    if (!item || !item.key || !PUBLIC_SETTINGS_KEYS.includes(item.key)) continue;

    let parsed = item.value;
    if (typeof parsed === 'string' && (parsed.trim().startsWith('[') || parsed.trim().startsWith('{'))) {
      try {
        parsed = JSON.parse(parsed);
      } catch {
        parsed = item.value;
      }
    }

    if (item.key === 'product_reviews') {
      if (Array.isArray(parsed)) {
        reviews = parsed;
      }
      continue;
    }

    if (item.key === 'categories' && Array.isArray(parsed)) {
      parsed = parsed.map(cat => {
        if (!cat || typeof cat !== 'object') return cat;
        if (isInlineBase64(cat.image) || isLegacyDefaultCategoryImage(cat.image)) {
          return { ...cat, image: '' };
        }
        return cat;
      });
    }

    settings[item.key] = parsed;
  }

  return { settings, reviews };
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=300, stale-while-revalidate=900');
  res.setHeader('CDN-Cache-Control', 'public, s-maxage=300, stale-while-revalidate=900');

  const reqHeaders = {
    apikey: SUPABASE_KEY,
    Authorization: `Bearer ${SUPABASE_KEY}`,
    'Accept-Encoding': 'gzip, deflate, br'
  };

  const wantBundle = req.query?.bundle === '1' || req.query?.bundle === 'true';

  try {
    if (wantBundle) {
      const encodedKeys = PUBLIC_SETTINGS_KEYS.join(',');
      const [prodRes, settingsRes] = await Promise.all([
        fetch(`${SUPABASE_URL}/rest/v1/products?select=${PRODUCTS_PUBLIC_COLUMNS}&order=created_at.desc`, {
          headers: reqHeaders
        }),
        fetch(`${SUPABASE_URL}/rest/v1/settings?select=key,value&key=in.(${encodedKeys})&limit=50`, {
          headers: reqHeaders
        })
      ]);

      if (!prodRes.ok) {
        return res.status(prodRes.status).json({ error: 'Supabase products fetch failed' });
      }

      const rawProducts = await prodRes.json();
      const products = Array.isArray(rawProducts) ? rawProducts.map(sanitizePublicProduct) : [];

      let settings = {};
      let reviews = null;
      if (settingsRes.ok) {
        const rawSettings = await settingsRes.json();
        const parsed = parsePublicSettings(rawSettings);
        settings = parsed.settings;
        reviews = parsed.reviews;
      }

      return res.status(200).json({ products, settings, reviews });
    }

    const response = await fetch(
      `${SUPABASE_URL}/rest/v1/products?select=${PRODUCTS_PUBLIC_COLUMNS}&order=created_at.desc`,
      { headers: reqHeaders }
    );

    if (!response.ok) {
      return res.status(response.status).json({ error: 'Supabase fetch failed' });
    }

    const data = await response.json();
    const sanitized = Array.isArray(data) ? data.map(sanitizePublicProduct) : data;
    return res.status(200).json(sanitized);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}
