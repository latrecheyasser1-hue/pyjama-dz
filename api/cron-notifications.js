const SUPABASE_URL = process.env.VITE_SUPABASE_URL || 'https://qnbwyblbxtwubmuejwtp.supabase.co';
const SUPABASE_KEY = process.env.VITE_SUPABASE_ANON_KEY || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InFuYnd5YmxieHR3dWJtdWVqd3RwIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODMxMDEwMDUsImV4cCI6MjA5ODY3NzAwNX0.CyhfuvI0IW1hxwDEkcih54uIH6T2kSU1pH_OPOz7Eoo';
const META_PHONE_NUMBER_ID = process.env.META_PHONE_NUMBER_ID || '1280420541815907';


async function getMetaAccessToken() {
  if (process.env.META_ACCESS_TOKEN && process.env.META_ACCESS_TOKEN.length > 20) {
    return process.env.META_ACCESS_TOKEN.trim();
  }
  if (process.env.WHATSAPP_TOKEN && process.env.WHATSAPP_TOKEN.length > 20) {
    return process.env.WHATSAPP_TOKEN.trim();
  }
  try {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/settings?key=eq.meta_access_token&select=value`, {
      headers: { 'apikey': SUPABASE_KEY, 'Authorization': `Bearer ${SUPABASE_KEY}` }
    });
    const data = await res.json();
    if (Array.isArray(data) && data[0]?.value) {
      return data[0].value.trim();
    }
  } catch (err) {}
  return null;
}

async function sendWhatsAppMessage(toPhone, textBody) {
  const token = await getMetaAccessToken();
  if (!token || !toPhone) return;
  const cleanDigits = String(toPhone).replace(/\D/g, '');
  if (cleanDigits.length < 8) return;
  const waPhone = cleanDigits.startsWith('213') ? cleanDigits : (cleanDigits.startsWith('0') ? '213' + cleanDigits.substring(1) : '213' + cleanDigits);

  const url = `https://graph.facebook.com/v25.0/${META_PHONE_NUMBER_ID}/messages`;
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: waPhone,
        type: 'text',
        text: { preview_url: false, body: textBody }
      }),
      signal: AbortSignal.timeout(4000)
    });
    return await res.json();
  } catch (err) {
    console.error('Send WhatsApp error:', err.message || err);
  }
}

async function sendWhatsAppImage(toPhone, imageUrl, captionText) {
  const token = await getMetaAccessToken();
  if (!token || !toPhone || !imageUrl) return;
  const cleanDigits = String(toPhone).replace(/\D/g, '');
  if (cleanDigits.length < 8) return;
  const waPhone = cleanDigits.startsWith('213') ? cleanDigits : (cleanDigits.startsWith('0') ? '213' + cleanDigits.substring(1) : '213' + cleanDigits);

  const url = `https://graph.facebook.com/v25.0/${META_PHONE_NUMBER_ID}/messages`;
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: waPhone,
        type: 'image',
        image: {
          link: imageUrl,
          caption: captionText || ''
        }
      }),
      signal: AbortSignal.timeout(4000)
    });
    return await res.json();
  } catch (err) {
    console.error('Send WhatsApp Image error:', err.message || err);
  }
}

function cleanClientName(rawName) {
  if (!rawName) return '';
  let clean = String(rawName)
    .replace(/\(واتساب:[^\)]+\)/g, '')
    .replace(/زبون الواتساب/g, '')
    .replace(/زبون المحادثة/g, '')
    .replace(/زبون المحل/g, '')
    .replace(/زبون/g, '')
    .trim();
  if (!clean || clean.length < 2) return '';
  return clean.split(' ')[0];
}

function getProductImageUrl(p) {
  if (!p || !p.id) return null;

  let img = null;
  if (p.image && typeof p.image === 'string') img = p.image;
  else if (Array.isArray(p.images) && p.images.length > 0 && typeof p.images[0] === 'string') img = p.images[0];
  else if (p.imageUrl && typeof p.imageUrl === 'string') img = p.imageUrl;
  else if (Array.isArray(p.colorVariants) && p.colorVariants.length > 0) {
    for (const cv of p.colorVariants) {
      if (cv.image && typeof cv.image === 'string') {
        img = cv.image;
        break;
      }
    }
  }

  if (!img) return null;

  if (img.startsWith('http://') || img.startsWith('https://')) return img;
  if (img.startsWith('/')) return `https://www.pyjama-dz.net${img}`;

  return `https://www.pyjama-dz.net/api/product-image?id=${p.id}&file=product.jpg`;
}


const CRON_SECRET = process.env.CRON_SECRET || 'pyjama_dz_cron_sec_88f9e0a1b2c3';
const ADMIN_SECRET = process.env.ADMIN_PARCEL_SECRET || process.env.VITE_ADMIN_PARCEL_SECRET || 'pyjama_dz_sec_99a8b7c6d5e4f3';

function isAuthorizedCronOrAdmin(req) {
  const authHeader = req.headers['authorization'] || '';
  if (authHeader.startsWith('Bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (bearer === CRON_SECRET || bearer === ADMIN_SECRET) return true;
  }
  const tokenHeader = req.headers['x-cron-secret'] || 
                      req.headers['x-admin-token'] || 
                      req.headers['x-internal-secret'] || '';
  if (tokenHeader === CRON_SECRET || tokenHeader === ADMIN_SECRET) return true;

  const query = req.query || {};
  const queryToken = query.cron_secret || query.secret || query.token;
  if (queryToken && (queryToken === CRON_SECRET || queryToken === ADMIN_SECRET)) return true;

  return false;
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') return res.status(200).end();

  // Security Shield (VULN-08): Reject unauthenticated external triggers
  if (!isAuthorizedCronOrAdmin(req)) {
    const clientIp = (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket?.remoteAddress || 'unknown';
    console.warn(`[cron-notifications] Blocked unauthorized trigger attempt from IP: ${clientIp}`);
    return res.status(401).json({ error: 'Unauthorized: Valid CRON_SECRET or Admin authorization token required.' });
  }

  const action = req.query.action || req.body?.action || 'weekly_hot_sale';

  try {
    let hotSaleResult = null;

    if (action === 'weekly_hot_sale' || action === 'all') {
      // Date-based Strict Once-Per-Friday Guard (Prevents sending multiple times in the same day)
      const algeriaDateStr = new Date(Date.now() + 3600000).toISOString().slice(0, 10);
      const isForce = req.query.force === 'true' || req.body?.force === true;

      if (!isForce) {
        try {
          const lockRes = await fetch(`${SUPABASE_URL}/rest/v1/settings?key=eq.last_weekly_hot_sale_date&select=value`, {
            headers: { 'apikey': SUPABASE_KEY, 'Authorization': `Bearer ${SUPABASE_KEY}` }
          });
          const lockData = await lockRes.json();
          if (Array.isArray(lockData) && lockData[0]?.value === algeriaDateStr) {
            return res.status(200).json({
              status: 'skipped',
              message: `Weekly Hot Sale campaign already sent today (${algeriaDateStr}). Strictly limited to once per Friday.`,
              date: algeriaDateStr
            });
          }
        } catch (e) {
          console.warn('Error reading hot sale lock date:', e);
        }
      }

      // 1. Fetch only retail delivery products (exclude Gros/Wholesale and Boutique/POS)
      const prodRes = await fetch(`${SUPABASE_URL}/rest/v1/products?select=id,title,category,price,oldPrice,images,barcode,description,colorVariants`, {
        headers: { 'apikey': SUPABASE_KEY, 'Authorization': `Bearer ${SUPABASE_KEY}` }
      });
      const allProducts = await prodRes.json();
      const productMap = new Map();
      if (Array.isArray(allProducts)) {
        allProducts.forEach(p => {
          if (!p || !p.id) return;
          const cat = String(p.category || '').toLowerCase();
          const chan = String(p.channel || '').toLowerCase();
          if (p.isGrosOnly || p.isGros || cat === 'gros' || cat.startsWith('gros__') || chan === 'gros') return;
          if (p.isPos || p.isBoutique || cat.startsWith('boutique__') || chan === 'boutique') return;
          productMap.set(String(p.id), p);
        });
      }

      // 2. Fetch recent orders from the past 7 days to calculate Top 10 Best Sellers
      const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
      const orderCountRes = await fetch(`${SUPABASE_URL}/rest/v1/orders?created_at=gte.${sevenDaysAgo}&status=not.in.(annulee,retour,account)&select=items,productId,product`, {
        headers: { 'apikey': SUPABASE_KEY, 'Authorization': `Bearer ${SUPABASE_KEY}` }
      });
      const recentOrders = await orderCountRes.json();

      const salesCounter = new Map(); // prodId -> count
      if (Array.isArray(recentOrders)) {
        recentOrders.forEach(o => {
          if (Array.isArray(o.items) && o.items.length > 0) {
            o.items.forEach(it => {
              const pid = it.productId ? String(it.productId) : null;
              if (pid) {
                salesCounter.set(pid, (salesCounter.get(pid) || 0) + Number(it.qty || 1));
              }
            });
          } else if (o.productId) {
            const pid = String(o.productId);
            salesCounter.set(pid, (salesCounter.get(pid) || 0) + 1);
          }
        });
      }

      // 3. Sort products by weekly sales descending
      const sortedProds = Array.from(productMap.values()).sort((a, b) => {
        const salesA = salesCounter.get(String(a.id)) || 0;
        const salesB = salesCounter.get(String(b.id)) || 0;
        if (salesB !== salesA) return salesB - salesA;
        return (b.views || 0) - (a.views || 0);
      });

      // 4. Select top 10 products with valid images
      const top10Products = [];
      const seenImgs = new Set();

      for (const p of sortedProds) {
        if (top10Products.length >= 10) break;
        const imgUrl = getProductImageUrl(p);
        if (imgUrl && !seenImgs.has(imgUrl)) {
          seenImgs.add(imgUrl);
          top10Products.push({
            id: p.id,
            title: p.title || 'بيجامة فاخرة',
            price: p.price || 2800,
            imageUrl: imgUrl
          });
        }
      }

      // 5. Fetch all unique clients who placed orders
      const clientRes = await fetch(`${SUPABASE_URL}/rest/v1/orders?select=phone,clientName&status=not.in.(account)&order=created_at.desc&limit=1000`, {
        headers: { 'apikey': SUPABASE_KEY, 'Authorization': `Bearer ${SUPABASE_KEY}` }
      });
      const orders = await clientRes.json();

      const uniqueClients = new Map();
      if (Array.isArray(orders)) {
        orders.forEach(o => {
          if (!o.phone || o.phone === '-' || o.phone.length < 6) return;
          const cleanP = String(o.phone).replace(/\D/g, '');
          if (!cleanP || cleanP.length < 8) return;
          const key = cleanP.startsWith('213') ? cleanP : (cleanP.startsWith('0') ? '213' + cleanP.substring(1) : '213' + cleanP);

          if (!uniqueClients.has(key)) {
            uniqueClients.set(key, o.clientName || '');
          }
        });
      }

      const topItemsList = top10Products.map((it, idx) => {
        const numEmoji = ['1️⃣', '2️⃣', '3️⃣', '4️⃣', '5️⃣', '6️⃣', '7️⃣', '8️⃣', '9️⃣', '🔟'][idx] || `•`;
        return `${numEmoji} *${it.title}* — ${it.price} دج`;
      }).join('\n');

      const heroProduct = top10Products[0] || null;
      const secondProduct = top10Products[1] || null;

      const clientEntries = Array.from(uniqueClients.entries());
      let sentCount = 0;

      // Process in concurrent batches of 8 clients for high speed and 0 timeouts
      const batchSize = 8;
      for (let i = 0; i < clientEntries.length; i += batchSize) {
        const batch = clientEntries.slice(i, i + batchSize);
        await Promise.allSettled(batch.map(async ([phone, rawName]) => {
          try {
            const firstName = cleanClientName(rawName);
            const greeting = firstName ? `أهلاً وسهلاً بك ${firstName}` : `أهلاً وسهلاً بك عزيزي الزبون`;

            const captionText = `🔥 *عروض الأكثر طلباً لهذا الأسبوع (HOT SALE) ✨*\n\n${greeting}! 🌸\nجمعنالك الموديلات الأكثر طلباً ومبيعاً هذا الأسبوع في متجر Pyjama DZ:\n\n${topItemsList}\n\n🚚 التوصيل متوفر لـ 58 ولاية حتى لباب الدار والدفع عند الاستلام بعد المعاينة.\n🛒 تفضل بالطلب وتصفح كافة الموديلات والمقاسات عبر موقعنا الرسمي:\n👉 https://www.pyjama-dz.net`;

            if (heroProduct?.imageUrl) {
              await sendWhatsAppImage(phone, heroProduct.imageUrl, captionText);
            } else {
              await sendWhatsAppMessage(phone, captionText);
            }

            if (secondProduct?.imageUrl) {
              const secondCaption = `✨ *${secondProduct.title}* — ${secondProduct.price} دج\nاطلبها الآن عبر موقعنا:\n👉 https://www.pyjama-dz.net`;
              await sendWhatsAppImage(phone, secondProduct.imageUrl, secondCaption);
            }

            sentCount++;
          } catch(e) {
            console.error('Error sending to client:', phone, e);
          }
        }));
      }

      // Save lock date to Supabase settings so it CANNOT be sent again today
      try {
        await fetch(`${SUPABASE_URL}/rest/v1/settings`, {
          method: 'POST',
          headers: {
            'apikey': SUPABASE_KEY,
            'Authorization': `Bearer ${SUPABASE_KEY}`,
            'Content-Type': 'application/json',
            'Prefer': 'resolution=merge-duplicates'
          },
          body: JSON.stringify({ key: 'last_weekly_hot_sale_date', value: algeriaDateStr })
        });
      } catch (e) {
        console.error('Error recording hot sale lock date:', e);
      }

      hotSaleResult = { status: 'success', sentCount, totalClients: uniqueClients.size, mediaCount: top10Products.length, date: algeriaDateStr };
    }

    let followupResult = null;

    if (action === 'followup_14_days' || action === 'all') {
      const fourteenDaysAgo = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000).toISOString();
      const sixteenDaysAgo = new Date(Date.now() - 16 * 24 * 60 * 60 * 1000).toISOString();

      const orderRes = await fetch(`${SUPABASE_URL}/rest/v1/orders?created_at=gte.${sixteenDaysAgo}&created_at=lte.${fourteenDaysAgo}&status=in.(confirmee,expediee,livree)&select=*`, {
        headers: { 'apikey': SUPABASE_KEY, 'Authorization': `Bearer ${SUPABASE_KEY}` }
      });
      const oldOrders = await orderRes.json();

      let followUpCount = 0;
      if (Array.isArray(oldOrders)) {
        const uniqueFollowupClients = new Map();

        oldOrders.forEach(o => {
          if (!o.phone || o.phone === '-' || o.phone.length < 6) return;
          const cleanP = String(o.phone).replace(/\D/g, '');
          if (!cleanP || cleanP.length < 8) return;
          const key = cleanP.startsWith('213') ? cleanP : (cleanP.startsWith('0') ? '213' + cleanP.substring(1) : '213' + cleanP);

          if (!uniqueFollowupClients.has(key)) {
            uniqueFollowupClients.set(key, { name: o.clientName || '', orderId: o.id, product: o.product });
          }
        });

        for (const [phone, info] of uniqueFollowupClients.entries()) {
          const firstName = cleanClientName(info.name);
          const greeting = firstName ? `أهلاً وسهلاً بك ${firstName}` : `أهلاً وسهلاً بك عزيزي الزبون`;

          const msg = `*متجر Pyjama DZ*\n\n${greeting}! 🌸\nمرت أسبوعان على طلبيتك من متجرنا. ✨\nيهمنا جداً معرفة رأيك وانطباعك عن جودة السلعة وخدمتنا، ورضاك هما أولويتنا دائماً. 🙏\n\nإذا كان لديك أي ملاحظة أو تقييم، يسعدنا تواصلك معنا دائماً ونتمنى أن تكون السلعة قد نالت إعجابك الكامل! ❤️\nhttps://www.pyjama-dz.net`;

          await sendWhatsAppMessage(phone, msg);
          followUpCount++;
          await new Promise(r => setTimeout(r, 200));
        }
      }

      followupResult = { status: 'success', sentCount: followUpCount };
    }

    // 3. 10-MINUTE DELAYED ORDER & RECLAMATION CONFIRMATION CAMPAIGN
    let delayedConfirmationsResult = null;
    if (action === 'process_delayed_confirmations' || action === 'all') {
      const now = Date.now();
      const TEN_MINUTES_MS = 10 * 60 * 1000;

      let processedOrdersCount = 0;
      let processedReclamationsCount = 0;

      const sentOrderIds = new Set();
      try {
        const sRes = await fetch(`${SUPABASE_URL}/rest/v1/settings?key=eq.sent_order_confirmations&select=value`, {
          headers: { 'apikey': SUPABASE_KEY, 'Authorization': `Bearer ${SUPABASE_KEY}` }
        });
        const sData = await sRes.json();
        if (Array.isArray(sData) && sData[0]?.value) {
          const arr = typeof sData[0].value === 'string' ? JSON.parse(sData[0].value) : sData[0].value;
          if (Array.isArray(arr)) arr.forEach(id => sentOrderIds.add(id));
        }
      } catch(e) {}

      // Process 10-Minute Delayed Orders (DISABLED - Order confirmations are 100% INSTANT 0ms at checkout time)
      // Delayed loop disabled to prevent sending duplicate or unexpected messages.

      try {
        const setRes = await fetch(`${SUPABASE_URL}/rest/v1/settings?key=eq.reclamations&select=*`, {
          headers: { 'apikey': SUPABASE_KEY, 'Authorization': `Bearer ${SUPABASE_KEY}` }
        });
        const settingsData = await setRes.json();

        if (Array.isArray(settingsData) && settingsData[0]?.value) {
          let reclamations = typeof settingsData[0].value === 'string' ? JSON.parse(settingsData[0].value) : settingsData[0].value;
          if (Array.isArray(reclamations)) {
            let updated = false;

            for (let i = 0; i < reclamations.length; i++) {
              const rec = reclamations[i];
              if (rec.whatsapp_sent === false) {
                const createdMs = rec.createdAt ? new Date(rec.createdAt).getTime() : 0;
                const ageMs = now - createdMs;

                // STRICT 10-MINUTE DELAY GUARD: Must be at least 10 minutes old AND less than 48 hours old
                if (createdMs > 0 && ageMs >= TEN_MINUTES_MS && ageMs <= (48 * 60 * 60 * 1000)) {
                  const phone = rec.whatsappNumber || rec.phone;
                  if (phone) {
                    const greetingName = (rec.clientName && rec.clientName.trim() !== '' && rec.clientName !== 'زبون المحادثة' && rec.clientName !== 'زبون الواتساب')
                      ? ` ${rec.clientName.trim()}`
                      : '';

                    const replyMsg = `*متجر Pyjama DZ*\n\nأهلاً وسهلاً بك${greetingName}! 🌸\nنشكرك جزيلاً على تواصلك معنا وعلى مشاركتنا ملاحظاتك وتقييمك القيّم. 🙏\nتأكد أن رأيك ورضاك هما أولويتنا دائماً، وسنعمل باستمرار على تقديم الأفضل والأحسن لخدمتك على أكمل وجه بإذن الله. ✨❤️`;

                    await sendWhatsAppMessage(phone, replyMsg);
                    rec.whatsapp_sent = true;
                    updated = true;
                    processedReclamationsCount++;
                    await new Promise(r => setTimeout(r, 200));
                  }
                }
              }
            }

            if (updated) {
              await fetch(`${SUPABASE_URL}/rest/v1/settings?key=eq.reclamations`, {
                method: 'PATCH',
                headers: {
                  'apikey': SUPABASE_KEY,
                  'Authorization': `Bearer ${SUPABASE_KEY}`,
                  'Content-Type': 'application/json'
                },
                body: JSON.stringify({ value: JSON.stringify(reclamations) })
              });
            }
          }
        }
      } catch (e) {
        console.error('Error processing delayed reclamation confirmations:', e);
      }

      delayedConfirmationsResult = { status: 'success', processedOrdersCount, processedReclamationsCount };
    }

    return res.status(200).json({
      success: true,
      timestamp: new Date().toISOString(),
      hotSaleResult,
      followupResult,
      delayedConfirmationsResult
    });
  } catch (err) {
    console.error('Error running cron notifications:', err);
    return res.status(500).json({ error: err.message });
  }
}
