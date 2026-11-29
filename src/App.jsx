import React, { useState, useEffect, useMemo, useRef, lazy, Suspense } from 'react';
import Storefront from './components/Storefront';
import ToastContainer from './components/ToastContainer';
import { supabase, supabaseUrl, supabaseAnonKey } from './lib/supabaseClient';
import { showToast } from './utils/toast';
import { playNotificationSound } from './utils/audio';
import { INITIAL_PRODUCTS, DEFAULT_CATEGORIES, INITIAL_SETTINGS } from './data/mockData';
import { parseStorefrontUrl } from './utils/storeUrl';
import { trackMetaPageView } from './utils/metaPixel';
import { fetchPublicStoreBootstrap } from './utils/publicBootstrap';
import { seedReviewsCache } from './services/reviewService';

const isSubdomainAdmin = typeof window !== 'undefined' && window.location.hostname.toLowerCase().startsWith('admin.');
const isMainProductionDomain = typeof window !== 'undefined' && (window.location.hostname.toLowerCase() === 'pyjama-dz.net' || window.location.hostname.toLowerCase() === 'www.pyjama-dz.net');

const checkIsAdminPath = (path = (typeof window !== 'undefined' ? window.location.pathname : '')) => {
  if (isSubdomainAdmin) return true;
  if (isMainProductionDomain) return false;
  const p = (path || '').toLowerCase();
  return p.startsWith('/admin') || p.startsWith('/ali') || p.startsWith('/pos') || p.startsWith('/emballage');
};

import CashierPOS from './components/CashierPOS';
import NotFound from './components/NotFound';
const lazyWithRetry = (componentImport) =>
  lazy(async () => {
    const pageReloaded = sessionStorage.getItem('chunk_reload_flag');
    try {
      const component = await componentImport();
      sessionStorage.removeItem('chunk_reload_flag');
      return component;
    } catch (error) {
      if (!pageReloaded) {
        sessionStorage.setItem('chunk_reload_flag', 'true');
        window.location.reload();
        return new Promise(() => {});
      }
      throw error;
    }
  });

const AdminDashboard = lazyWithRetry(() => import('./components/AdminDashboard'));
const GrosStorefront = lazyWithRetry(() => import('./components/GrosStorefront'));
const EmballagePOS = lazyWithRetry(() => import('./components/EmballagePOS'));
const AliOwnerDashboard = lazyWithRetry(() => import('./components/AliOwnerDashboard'));

const isInlineDataImage = (val) => typeof val === 'string' && val.trim().startsWith('data:image/');

const sanitizeColorVariantsImages = (variants) => {
  if (!Array.isArray(variants)) return [];
  return variants.map(cv => {
    if (!cv || typeof cv !== 'object') return cv;
    if (isInlineDataImage(cv.image)) {
      return { ...cv, image: '' };
    }
    return cv;
  });
};

export const normalizeProduct = (p) => {
  if (!p) return p;
  let meta = {};
  if (p.description && typeof p.description === 'string' && p.description.includes('|||')) {
    try {
      meta = JSON.parse(p.description.split('|||')[1] || '{}');
    } catch (e) {}
  }

  const isHidden = (meta.isHidden !== undefined)
    ? Boolean(meta.isHidden)
    : ((meta.hidden !== undefined)
      ? Boolean(meta.hidden)
      : (meta.isActiveOnWebsite !== undefined ? !meta.isActiveOnWebsite : Boolean(p.isHidden || p.is_hidden)));
  const isActiveOnWebsite = !isHidden;

  let colorVariants = p.colorVariants;
  if (typeof colorVariants === 'string') {
    try { colorVariants = JSON.parse(colorVariants); } catch (e) { colorVariants = []; }
  }

  const cleanImages = Array.isArray(p.images)
    ? p.images.filter(img => typeof img === 'string' && !isInlineDataImage(img))
    : p.images;

  return {
    ...p,
    ...(Array.isArray(cleanImages) ? { images: cleanImages } : {}),
    ...(isInlineDataImage(p.image) ? { image: '' } : {}),
    sku: p.sku || p.barcode || '',
    colorVariants: sanitizeColorVariantsImages(Array.isArray(colorVariants) ? colorVariants : []),
    isHidden,
    is_hidden: isHidden,
    isActiveOnWebsite,
    is_active: isActiveOnWebsite
  };
};

export default function App() {
  const [currentPath, setCurrentPath] = useState(window.location.pathname);

  const [products, setProducts] = useState(() => {
    try {
      const cached = localStorage.getItem('pyjama_products_cache');
      if (cached) {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed.map(normalizeProduct);
      }
    } catch(e) {}
    return INITIAL_PRODUCTS.map(normalizeProduct);
  });
  const [orders, setOrders] = useState(() => {
    try {
      const isAdmin = checkIsAdminPath();
      if (!isAdmin) return [];
      const cached = localStorage.getItem('pyjama_orders_cache_v2');
      return cached ? JSON.parse(cached) : [];
    } catch(e) { return []; }
  });
  const [suppliers, setSuppliers] = useState([]);
  const [expenses, setExpenses] = useState([]);
  const [settings, setSettings] = useState(() => {
    try {
      const cached = localStorage.getItem('pyjama_settings_cache');
      if (cached) {
        const parsed = JSON.parse(cached);
        const isAdmin = checkIsAdminPath();
        if (!isAdmin && typeof parsed === 'object') {
          delete parsed.zr_express_api_key;
          delete parsed.zr_express_token;
          delete parsed.yalidine_api_token;
          delete parsed.yalidine_api_id;
          delete parsed.meta_access_token;
          delete parsed.groq_api_key;
          delete parsed.cashierPin;
          delete parsed.reclamations;
          delete parsed.employees;
          Object.keys(parsed).forEach(k => {
            if (k.startsWith('alert_') || k.startsWith('active_msgs_') || k.startsWith('notified_') || k.startsWith('lock_')) delete parsed[k];
          });
        }
        if (!parsed.categories || !Array.isArray(parsed.categories) || parsed.categories.length === 0) {
          parsed.categories = DEFAULT_CATEGORIES;
        }
        return parsed;
      }
    } catch(e) {}
    return { ...INITIAL_SETTINGS, categories: DEFAULT_CATEGORIES };
  });
  const [loading, setLoading] = useState(false);

  const pendingUpdatesRef = useRef({});
  const updateDebounceRef = useRef({});
  const lowStockDebounceRef = useRef({});
  const parcelCreationLockRef = useRef(new Set());
  const lastOrdersFetchAtRef = useRef(0);
  const adminBackofficeLoadedRef = useRef(false);

  const handleOrderRealtimePayload = (payload) => {
    if (payload.eventType === 'UPDATE' && payload.new) {
      setOrders(prev => prev.map(o => o.id === payload.new.id ? { ...o, ...payload.new } : o));
    } else if (payload.eventType === 'INSERT' && payload.new) {
      setOrders(prev => {
        if (prev.some(o => o.id === payload.new.id)) return prev;
        return [payload.new, ...prev];
      });
      const isRec = payload.new.deliveryMode === 'reclamation' ||
                    payload.new.deliveryCompany === 'RECLAMATION' ||
                    payload.new.orderType === 'reclamation';
      const isAbandoned = payload.new.status === 'abandonnee';
      if (!isRec && !isAbandoned) {
        playNotificationSound();
      }
    } else if (payload.eventType === 'DELETE' && payload.old?.id) {
      setOrders(prev => prev.filter(o => o.id !== payload.old.id));
    } else {
      fetchData('orders', setOrders);
    }
  };

  useEffect(() => {
    // On main store domain (pyjama-dz.net), /admin is completely hidden & disabled. Reset URL silently to /
    if (isMainProductionDomain && window.location.pathname.toLowerCase().startsWith('/admin')) {
      window.history.replaceState({}, '', '/');
      setCurrentPath('/');
    }

    const handlePopState = () => setCurrentPath(window.location.pathname);
    window.addEventListener('popstate', handlePopState);

    // Only preload heavy backoffice route bundles when on an admin/staff path
    const preloadTimer = setTimeout(() => {
      if (checkIsAdminPath()) {
        import('./components/AdminDashboard').catch(() => {});
        import('./components/EmballagePOS').catch(() => {});
        import('./components/AliOwnerDashboard').catch(() => {});
      } else if (window.location.pathname.toLowerCase().startsWith('/gros')) {
        import('./components/GrosStorefront').catch(() => {});
      }
    }, 500);

    const handleGlobalWheel = () => {
      if (document.activeElement && document.activeElement.type === 'number') {
        document.activeElement.blur();
      }
    };
    window.addEventListener('wheel', handleGlobalWheel, { passive: true });

    return () => {
      window.removeEventListener('popstate', handlePopState);
      window.removeEventListener('wheel', handleGlobalWheel);
      clearTimeout(preloadTimer);
    };
  }, []);

  useEffect(() => {
    fetchInitialData();
    
    // 1. Subscribe to real-time database changes with instant in-memory state updates (admin only)
    const isAdmin = checkIsAdminPath();
    const channelSuffix = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    let productsSub = null;
    let ordersSub = null;
    let suppliersSub = null;
    let expensesSub = null;
    let settingsSub = null;

    if (isAdmin) {
      productsSub = supabase.channel(`products_realtime_${channelSuffix}`)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'products' }, payload => {
          if (payload.eventType === 'UPDATE' && payload.new) {
            const pending = pendingUpdatesRef.current[payload.new.id];
            if (pending && (Date.now() - pending.timestamp < 6000)) {
              return;
            }
            const incoming = normalizeProduct(payload.new);
            setProducts(prev => {
              const nextList = prev.map(p => p.id === incoming.id ? { ...p, ...incoming } : p);
              try { localStorage.setItem('pyjama_products_cache', JSON.stringify(nextList)); } catch(e) {}
              return nextList;
            });
          } else if (payload.eventType === 'INSERT' && payload.new) {
            const incoming = normalizeProduct(payload.new);
            setProducts(prev => {
              if (prev.some(p => p.id === incoming.id)) {
                return prev.map(p => p.id === incoming.id ? { ...p, ...incoming } : p);
              }
              const nextList = [incoming, ...prev];
              try { localStorage.setItem('pyjama_products_cache', JSON.stringify(nextList)); } catch(e) {}
              return nextList;
            });
          } else if (payload.eventType === 'DELETE' && payload.old) {
            setProducts(prev => {
              const nextList = prev.filter(p => p.id !== payload.old.id);
              try { localStorage.setItem('pyjama_products_cache', JSON.stringify(nextList)); } catch(e) {}
              return nextList;
            });
          } else {
            fetchData('products', setProducts);
          }
        }).subscribe();

      ordersSub = supabase.channel(`orders_realtime_${channelSuffix}`)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'orders' }, handleOrderRealtimePayload)
        .subscribe();

      suppliersSub = supabase.channel(`suppliers_${channelSuffix}`)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'suppliers' }, () => {
          fetchData('suppliers', setSuppliers);
        }).subscribe();

      expensesSub = supabase.channel(`expenses_${channelSuffix}`)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'expenses' }, () => {
          fetchData('expenses', setExpenses);
        }).subscribe();

      settingsSub = supabase.channel(`settings_${channelSuffix}`)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'settings' }, () => {
          fetchSettings();
        }).subscribe();
    }

    const handleVisibilityChange = () => {
      // Throttled single orders refresh when returning to an admin tab (max once per 60s; Realtime channel already streams live updates)
      if (!document.hidden && checkIsAdminPath() && (Date.now() - lastOrdersFetchAtRef.current > 60000)) {
        fetchData('orders', setOrders);
      }
    };

    const handleBeforeUnload = () => {
      Object.keys(updateDebounceRef.current).forEach(id => {
        if (updateDebounceRef.current[id]) {
          clearTimeout(updateDebounceRef.current[id]);
          const info = pendingUpdatesRef.current[id];
          if (info?.product) {
            const sanitized = sanitizeProductForDb(info.product);
            supabase.from('products').update(sanitized).eq('id', id).then();
          }
        }
      });
    };

    const handleStorageSync = (e) => {
      if (e.key === 'pyjama_products_cache' && e.newValue) {
        try {
          const parsed = JSON.parse(e.newValue);
          if (Array.isArray(parsed) && parsed.length > 0) {
            setProducts(parsed.map(normalizeProduct));
          }
        } catch {}
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('beforeunload', handleBeforeUnload);
    window.addEventListener('storage', handleStorageSync);

    return () => {
      if (productsSub) supabase.removeChannel(productsSub);
      if (ordersSub) supabase.removeChannel(ordersSub);
      if (suppliersSub) supabase.removeChannel(suppliersSub);
      if (expensesSub) supabase.removeChannel(expensesSub);
      if (settingsSub) supabase.removeChannel(settingsSub);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('beforeunload', handleBeforeUnload);
      window.removeEventListener('storage', handleStorageSync);
    };
  }, []);

  const fetchPublicBootstrap = async () => {
    const isLocalHost = typeof window !== 'undefined' && /^(localhost|127\.0\.0\.1)$/i.test(window.location.hostname);
    let hasRecentLocalMutation = false;
    try {
      const mutAt = Number(localStorage.getItem('pyjama_products_local_mutation_at') || 0);
      hasRecentLocalMutation = Boolean(mutAt && (Date.now() - mutAt < 60000));
    } catch {}

    // Instant zero-network render if browser bootstrap cache is fresh (<90s)
    if (!isLocalHost && !hasRecentLocalMutation) {
      try {
        const bootTime = Number(localStorage.getItem('pyjama_bootstrap_cache_time') || 0);
        const cachedProds = localStorage.getItem('pyjama_products_cache');
        const cachedSettings = localStorage.getItem('pyjama_settings_cache');
        if (bootTime && (Date.now() - bootTime < 90000) && cachedProds && cachedSettings) {
          const parsedProds = JSON.parse(cachedProds);
          if (Array.isArray(parsedProds) && parsedProds.length > 0) {
            setProducts(parsedProds.map(normalizeProduct));
            return;
          }
        }
      } catch {}

      const edgeBundle = await fetchPublicStoreBootstrap();
      if (edgeBundle && Array.isArray(edgeBundle.products)) {
        const now = Date.now();
        const normalizedList = edgeBundle.products.map(normalizeProduct);
        setProducts(normalizedList);
        try {
          localStorage.setItem('pyjama_products_cache', JSON.stringify(normalizedList));
          localStorage.setItem('pyjama_products_cache_time', String(now));
          localStorage.setItem('pyjama_bootstrap_cache_time', String(now));
        } catch {}

        if (edgeBundle.settings && typeof edgeBundle.settings === 'object') {
          setSettings(prev => {
            const merged = { ...prev, ...edgeBundle.settings };
            if (!merged.categories || !Array.isArray(merged.categories) || merged.categories.length === 0) {
              merged.categories = DEFAULT_CATEGORIES;
            }
            try { localStorage.setItem('pyjama_settings_cache', JSON.stringify(merged)); } catch {}
            return merged;
          });
        }

        seedReviewsCache(edgeBundle.reviews);
        return;
      }
    }

    await Promise.all([
      fetchData('products', setProducts),
      fetchSettings()
    ]);
  };

  const fetchInitialData = async () => {
    setTimeout(() => setLoading(false), 100);

    const isAdmin = checkIsAdminPath();

    if (!isAdmin) {
      fetchPublicBootstrap().then(() => setLoading(false)).catch(err => {
        console.error('Public bootstrap error:', err);
      });
      return;
    }

    adminBackofficeLoadedRef.current = true;
    const initialFetches = [
      fetchData('products', setProducts),
      fetchSettings(),
      fetchData('orders', setOrders),
      fetchData('suppliers', setSuppliers),
      fetchData('expenses', setExpenses)
    ];

    Promise.all(initialFetches).then(() => setLoading(false)).catch(err => {
      console.error('Initial data fetch error:', err);
    });
  };

  // On-demand loader ONLY if navigating client-side from non-admin into an admin route later
  useEffect(() => {
    const isAdmin = checkIsAdminPath(currentPath);
    if (!isAdmin || adminBackofficeLoadedRef.current) return;

    adminBackofficeLoadedRef.current = true;
    fetchData('orders', setOrders);
    fetchData('suppliers', setSuppliers);
    fetchData('expenses', setExpenses);

    const ordersLiveChannel = supabase.channel(`orders_live_${Date.now()}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'orders' }, handleOrderRealtimePayload)
      .subscribe();

    return () => {
      supabase.removeChannel(ordersLiveChannel);
    };
  }, [currentPath]);



  const fetchData = async (table, setter) => {
    const isAdmin = checkIsAdminPath();

    // Security Barrier (VULN-07): Non-admin public visitors are strictly blocked from fetching private tables
    if (!isAdmin && table !== 'products') {
      console.warn(`[Security Barrier] Blocked unauthenticated data fetch for private table: ${table}`);
      return;
    }

    const isLocalHost = typeof window !== 'undefined' && /^(localhost|127\.0\.0\.1)$/i.test(window.location.hostname);
    let hasRecentLocalMutation = false;
    try {
      const mutAt = Number(localStorage.getItem('pyjama_products_local_mutation_at') || 0);
      hasRecentLocalMutation = Boolean(mutAt && (Date.now() - mutAt < 60000));
    } catch {}

    // Instant render from browser cache; skip redundant network hit if public cache is fresh (<45s)
    if (table === 'products' && !isAdmin) {
      try {
        const cached = localStorage.getItem('pyjama_products_cache');
        const cachedTime = Number(localStorage.getItem('pyjama_products_cache_time') || 0);
        if (cached) {
          const parsed = JSON.parse(cached);
          if (Array.isArray(parsed) && parsed.length > 0) {
            setter(parsed);
            if (!isLocalHost && !hasRecentLocalMutation && cachedTime && (Date.now() - cachedTime < 45000)) {
              return;
            }
          }
        }
      } catch(e) {}
    }

    let data = null;
    let error = null;

    if (table === 'products' && !isAdmin && !isLocalHost && !hasRecentLocalMutation) {
      try {
        const edgeRes = await fetch('/api/codpilot?action=products-cache');
        if (edgeRes.ok) {
          const edgeData = await edgeRes.json();
          if (Array.isArray(edgeData)) {
            data = edgeData;
          }
        }
      } catch (e) {}
    }

    if (!data) {
      if (table === 'orders') {
        lastOrdersFetchAtRef.current = Date.now();
        const res = await supabase.from('orders').select('*').order('created_at', { ascending: false }).limit(500);
        data = res.data;
        error = res.error;
      } else {
        const selectCols = (table === 'products' && !isAdmin)
          ? 'id,title,category,price,oldPrice,images,barcode,description,colorVariants,created_at'
          : '*';
        const res = await supabase.from(table).select(selectCols).order('created_at', { ascending: false });
        data = res.data;
        error = res.error;
      }
    }
    if (!error && data) {
      if (table === 'products') {
        const now = Date.now();
        const normalizedList = data.map(dbProd => {
          const pending = pendingUpdatesRef.current[dbProd.id];
          if (pending && (now - pending.timestamp < 6000)) {
            return normalizeProduct(pending.product);
          }
          return normalizeProduct(dbProd);
        });

        try { 
          localStorage.setItem('pyjama_products_cache', JSON.stringify(normalizedList)); 
          localStorage.setItem('pyjama_products_cache_time', String(Date.now()));
        } catch(e) {}

        setter(normalizedList);
      } else if (table === 'suppliers') {
        let extra = {};
        try { extra = JSON.parse(localStorage.getItem('pyjama_suppliers_extra') || '{}'); } catch(e) {}
        const mergedSuppliers = data.map(s => {
          const extraMeta = extra[s.id] || {};
          let defaultWilaya = 'Alger';
          if (s.name && s.name.includes('(') && s.name.includes(')')) {
            const match = s.name.match(/\(([^)]+)\)/);
            if (match && match[1]) defaultWilaya = match[1];
          }
          return {
            ...s,
            wilaya: extraMeta.wilaya || s.wilaya || defaultWilaya,
            category: extraMeta.category || s.category || 'Atelier Pyjama'
          };
        });
        setter(mergedSuppliers);
      } else {
        if (table === 'orders') {
          try { localStorage.setItem('pyjama_orders_cache_v2', JSON.stringify(data)); } catch(e) {}
        }
        setter(data);
      }
    }
  };

  const handleUpdateProduct = (updatedProd, changedVariant, options = {}) => {
    const { id } = updatedProd;
    if (!id) return;

    const normalized = normalizeProduct(updatedProd);

    // 1. Instant Optimistic Local Update (0ms lag!) + Immediate LocalStorage Sync (survives instant F5 refresh!)
    setProducts(prev => {
      const nextList = prev.map(p => {
        if (p.id !== id) return p;
        const existingVariants = Array.isArray(p.colorVariants) && p.colorVariants.length > 0 ? p.colorVariants : null;
        const incomingVariants = Array.isArray(normalized.colorVariants) && normalized.colorVariants.length > 0 ? normalized.colorVariants : null;
        return {
          ...p,
          ...normalized,
          colorVariants: incomingVariants || existingVariants || []
        };
      });
      try { localStorage.setItem('pyjama_products_cache', JSON.stringify(nextList)); } catch(e) {}
      return nextList;
    });

    // If skipDb is requested, only update in-memory and local cache, cancel any debounce and never write full row to DB!
    if (options && options.skipDb) {
      if (updateDebounceRef.current[id]) {
        clearTimeout(updateDebounceRef.current[id]);
        delete updateDebounceRef.current[id];
      }
      delete pendingUpdatesRef.current[id];
      return;
    }

    const now = Date.now();
    pendingUpdatesRef.current[id] = { product: normalized, changedVariant, timestamp: now };

    // Immediate mode: bypass debounce, persist to Supabase immediately and broadcast only after DB commit
    if (options && options.immediate) {
      if (updateDebounceRef.current[id]) {
        clearTimeout(updateDebounceRef.current[id]);
        delete updateDebounceRef.current[id];
      }
      (async () => {
        try {
          const sanitizedProd = sanitizeProductForDb(normalized);
          const dbPayload = changedVariant ? { colorVariants: sanitizedProd.colorVariants } : sanitizedProd;
          const { error } = await supabase.from('products').update(dbPayload).eq('id', id);
          if (!error) {
            const finalProduct = normalizeProduct(normalized);
            pendingUpdatesRef.current[id] = { product: finalProduct, changedVariant, timestamp: Date.now() };
            setProducts(prev => {
              const nextList = prev.map(p => p.id === id ? finalProduct : p);
              try {
                localStorage.setItem('pyjama_products_cache', JSON.stringify(nextList));
                localStorage.setItem('pyjama_products_local_mutation_at', String(Date.now()));
              } catch(e) {}
              return nextList;
            });
          }
        } catch (err) {
          console.error('Error in immediate product update:', err);
        }
      })();
      return;
    }

    // 2. Single debounced trigger for low stock alert if stock drops to <= 5 or 0 (350ms debounce prevents rapid click spam)
    if (changedVariant && typeof changedVariant.qty === 'number' && changedVariant.qty <= 5) {
      const alertKey = `${id}_${changedVariant.colorIdx}_${changedVariant.size}`;
      if (lowStockDebounceRef.current[alertKey]) {
        clearTimeout(lowStockDebounceRef.current[alertKey]);
      }
      lowStockDebounceRef.current[alertKey] = setTimeout(() => {
        delete lowStockDebounceRef.current[alertKey];
        fetch('/api/check-low-stock', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-admin-token': import.meta.env.VITE_ADMIN_PARCEL_SECRET || 'pyjama_dz_sec_99a8b7c6d5e4f3' },
          body: JSON.stringify({ product: updatedProd, changedVariant })
        }).catch(err => console.error('Low stock check error:', err));
      }, 350);
    }

    // 2b. Debounced trigger for customer restock waitlist notification if stock increases (> 0)
    if (changedVariant && typeof changedVariant.qty === 'number' && changedVariant.qty > 0) {
      const restockKey = `restock_${id}_${changedVariant.colorIdx}_${changedVariant.size}`;
      if (lowStockDebounceRef.current[restockKey]) {
        clearTimeout(lowStockDebounceRef.current[restockKey]);
      }
      lowStockDebounceRef.current[restockKey] = setTimeout(() => {
        delete lowStockDebounceRef.current[restockKey];
        const targetCv = (updatedProd.colorVariants || [])[changedVariant.colorIdx];
        fetch('/api/notify-restock', {
          method: 'POST',
          headers: { 
            'Content-Type': 'application/json',
            'x-admin-token': sessionStorage.getItem('admin_token') || import.meta.env.VITE_ADMIN_PARCEL_SECRET || 'pyjama_dz_sec_99a8b7c6d5e4f3'
          },
          body: JSON.stringify({
            productId: id,
            productTitle: updatedProd.title,
            size: changedVariant.size,
            color: targetCv?.color || targetCv?.name,
            newQty: changedVariant.qty
          })
        }).catch(err => console.error('Restock notify error:', err));
      }, 400);
    }

    // 3. Clear previous pending DB update for this product
    if (updateDebounceRef.current[id]) {
      clearTimeout(updateDebounceRef.current[id]);
    }

    // 4. Fast debounce background Supabase sync (120ms) to ensure rapid persistence (0-byte response, stock-only payload when adjusting qty)
    updateDebounceRef.current[id] = setTimeout(async () => {
      try {
        const latestInfo = pendingUpdatesRef.current[id];
        const latestProd = latestInfo?.product || updatedProd;
        const lastChangedVariant = latestInfo?.changedVariant || changedVariant;
        const sanitizedProd = sanitizeProductForDb(latestProd);
        const dbPayload = lastChangedVariant ? { colorVariants: sanitizedProd.colorVariants } : sanitizedProd;
        const { error } = await supabase.from('products').update(dbPayload).eq('id', id);
        if (error) {
          console.error('Error updating product:', error);
        } else {
          const currentPending = pendingUpdatesRef.current[id];
          // If user made a newer edit while this request was running, do not overwrite!
          if (currentPending && currentPending.timestamp > now) {
            return;
          }
          const finalProduct = normalizeProduct(latestProd);
          pendingUpdatesRef.current[id] = { product: finalProduct, changedVariant: lastChangedVariant, timestamp: Date.now() };
          setProducts(prev => {
            const nextList = prev.map(p => p.id === id ? finalProduct : p);
            try {
              localStorage.setItem('pyjama_products_cache', JSON.stringify(nextList));
              localStorage.setItem('pyjama_products_local_mutation_at', String(Date.now()));
            } catch(e) {}
            return nextList;
          });

          setTimeout(() => {
            if (pendingUpdatesRef.current[id] && (Date.now() - pendingUpdatesRef.current[id].timestamp >= 5000)) {
              delete pendingUpdatesRef.current[id];
            }
          }, 6000);
        }
      } catch (err) {
        console.error('Error in debounced product update:', err);
      }
    }, 120);
  };

  const fetchSettings = async () => {
    const isAdmin = checkIsAdminPath();

    // Whitelist of safe, non-sensitive configuration keys needed by the public storefront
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
      'shipping_rates'
    ];

    let settingsQuery = supabase.from('settings').select('key,value');

    if (!isAdmin) {
      // Security Shield: Public shoppers only query explicit public store parameters
      settingsQuery = settingsQuery.in('key', PUBLIC_SETTINGS_KEYS);
    } else {
      // In admin/staff mode, exclude backend internal message logs
      settingsQuery = settingsQuery
        .not('key', 'like', 'alert_%')
        .not('key', 'like', 'active_msgs_%')
        .not('key', 'like', 'notified_%')
        .not('key', 'like', 'lock_%')
        .not('key', 'like', 'meta_%')
        .not('key', 'like', 'groq_%')
        .not('key', 'like', 'codpilot_%');
    }

    const { data, error } = await settingsQuery.limit(100);
    const obj = {};
    if (!error && data) {
      data.forEach(item => {
        if (!item || !item.key) return;

        // Security shield: Strict verification against private keys in public state
        if (!isAdmin && !PUBLIC_SETTINGS_KEYS.includes(item.key)) {
          return;
        }

        if (typeof item.value === 'string' && (item.value.trim().startsWith('[') || item.value.trim().startsWith('{'))) {
          try {
            obj[item.key] = JSON.parse(item.value);
          } catch (e) {
            obj[item.key] = item.value;
          }
        } else {
          obj[item.key] = item.value;
        }
      });
      setSettings(prev => {
        const merged = { ...prev, ...obj };
        try { localStorage.setItem('pyjama_settings_cache', JSON.stringify(merged)); } catch(e) {}
        return merged;
      });
    }

    // Reclamations and order complaints are strictly private and accessible only on admin routes
    if (isAdmin) {
      try {
        const { data: recsDb } = await supabase.from('reclamations').select('*').neq('status', 'resolue').order('created_at', { ascending: false });
        let mapped = [];
        if (recsDb && recsDb.length > 0) {
          mapped = recsDb.map(r => ({
            id: r.id || 'REC-' + (r.created_at ? new Date(r.created_at).getTime() : Date.now()),
            clientName: r.clientName || r.client_name || 'زائر المتجر',
            whatsappNumber: r.whatsappNumber || r.whatsapp_number || r.phone || '',
            message: r.message || '',
            status: r.status || 'nouvelle',
            createdAt: r.created_at || r.createdAt || new Date().toISOString()
          }));
        }

        const { data: recsFromOrders } = await supabase.from('orders').select('*').or('deliveryMode.eq.reclamation,deliveryCompany.eq.RECLAMATION').neq('status', 'resolue').order('created_at', { ascending: false });
        let mappedOrderRecs = [];
        if (recsFromOrders && recsFromOrders.length > 0) {
          mappedOrderRecs = recsFromOrders.map(o => ({
            id: o.id || 'REC-' + (o.created_at ? new Date(o.created_at).getTime() : Date.now()),
            clientName: o.clientName || 'زائر المتجر',
            whatsappNumber: o.phone || '',
            message: o.product || o.commune || '',
            status: o.status || 'nouvelle',
            createdAt: o.created_at || o.date || new Date().toISOString()
          }));
        }

        const existingRecs = Array.isArray(obj.reclamations) ? obj.reclamations : [];
        const merged = [...mappedOrderRecs, ...mapped, ...existingRecs];
        const seen = new Set();
        const uniqueRecs = [];
        for (const item of merged) {
          const normPhone = String(item.whatsappNumber || item.phone || '').replace(/\D/g, '').slice(-9);
          const normMsg = String(item.message || '').trim().toLowerCase();
          const dedupKey = (normPhone && normMsg) ? `${normPhone}_${normMsg}` : String(item.id || item.createdAt);
          if (seen.has(dedupKey)) continue;
          seen.add(dedupKey);
          uniqueRecs.push(item);
        }
        obj.reclamations = uniqueRecs;

        setSettings(prev => {
          const newSettings = { ...prev, ...obj };
          try { localStorage.setItem('pyjama_settings_cache', JSON.stringify(newSettings)); } catch(e) {}
          const prevRecs = Array.isArray(prev?.reclamations) ? prev.reclamations : [];
          const newRecs = Array.isArray(obj?.reclamations) ? obj.reclamations : [];
          if (prevRecs.length > 0 && newRecs.length > prevRecs.length) {
            try { playNotificationSound(); } catch(e) {}
          }
          return newSettings;
        });
      } catch (e) {
        console.warn('Reclamations query notice:', e);
      }
    }
  };

  const sanitizeProductForDb = (prodObj) => {
    const validProductColumns = ['title', 'category', 'purchasePrice', 'price', 'oldPrice', 'supplier', 'images', 'barcode', 'description', 'colorVariants', 'created_at'];
    const sanitized = {};
    validProductColumns.forEach(col => {
      if (prodObj && prodObj[col] !== undefined) {
        sanitized[col] = prodObj[col];
      }
    });
    // Hard Egress Guard: Never allow inline data:image/* base64 strings to be written to Supabase products
    if (Array.isArray(sanitized.images)) {
      sanitized.images = sanitized.images.filter(img => typeof img === 'string' && !isInlineDataImage(img));
    }
    if (sanitized.colorVariants !== undefined) {
      let cvs = sanitized.colorVariants;
      if (typeof cvs === 'string') {
        try { cvs = JSON.parse(cvs); } catch (e) { cvs = []; }
      }
      sanitized.colorVariants = sanitizeColorVariantsImages(Array.isArray(cvs) ? cvs : []);
    }
    return sanitized;
  };

  const sanitizeOrderForDb = (orderObj) => {
    const validColumns = ['clientName', 'phone', 'wilaya', 'commune', 'deliveryMode', 'deliveryCompany', 'trackingNumber', 'shippingLabelUrl', 'product', 'price', 'quantity', 'status', 'archived', 'date', 'items'];
    const sanitized = {};
    validColumns.forEach(col => {
      if (orderObj && orderObj[col] !== undefined) {
        sanitized[col] = orderObj[col];
      }
    });
    if (Array.isArray(sanitized.items)) {
      sanitized.items = sanitized.items.map(it => {
        if (!it || typeof it !== 'object') return it;
        const cleaned = { ...it };
        if (isInlineDataImage(cleaned.image)) cleaned.image = '';
        if (isInlineDataImage(cleaned.productPhoto)) cleaned.productPhoto = '';
        return cleaned;
      });
    }
    return sanitized;
  };

  const triggerOrderWhatsAppConfirmation = (orderRow) => {
    try {
      const customerPhone = orderRow?.whatsapp || orderRow?.phone;
      if (customerPhone) {
        fetch('/api/send-order-whatsapp', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            phone: customerPhone,
            clientName: orderRow.clientName || orderRow.nom,
            nom: orderRow.clientName || orderRow.nom,
            id: orderRow.id,
            wilaya: orderRow.wilaya,
            product: orderRow.product
          })
        }).catch(e => console.error("WhatsApp trigger error:", e));
      }
    } catch (err) {
      console.error("WhatsApp notification error:", err);
    }
  };

  const triggerCodPilotOrderPush = async (orderId, { isAbandoned = false, forceResend = false, keepalive = false } = {}) => {
    if (!orderId) return null;
    try {
      const headers = { 'Content-Type': 'application/json' };
      if (forceResend || checkIsAdminPath()) {
        headers['x-admin-token'] = import.meta.env.VITE_ADMIN_PARCEL_SECRET || 'pyjama_dz_sec_99a8b7c6d5e4f3';
      }
      const res = await fetch('/api/codpilot?action=order', {
        method: 'POST',
        keepalive,
        headers,
        body: JSON.stringify({ orderId, isAbandoned, forceResend })
      });
      const data = await res.json().catch(() => ({}));
      if (data?.items) {
        setOrders(prev => prev.map(o => o.id === orderId ? {
          ...o,
          items: data.items,
          ...(data.codpilotTracking && !o.trackingNumber ? { trackingNumber: String(data.codpilotTracking) } : {})
        } : o));
      } else if (!res.ok && checkIsAdminPath()) {
        // Re-fetch or mark local sync error if API persisted it
        fetchData('orders', setOrders);
      }
      if (forceResend) {
        if (res.ok && data?.success) {
          showToast(isAbandoned ? '✅ تم إرسال الطلبية المتروكة إلى CodPilot بنجاح' : '✅ تم إرسال الطلبية إلى CodPilot بنجاح', 'success');
        } else {
          showToast(`⚠️ تعذر الإرسال إلى CodPilot: ${data?.error || 'يرجى التحقق من الـ SKU أو الإعدادات'}`, 'error');
        }
      }
      return data;
    } catch (err) {
      console.error('CodPilot push error:', err);
      if (forceResend) {
        showToast('⚠️ حدث خطأ في الاتصال مع خادم CodPilot', 'error');
      }
      return null;
    }
  };

  const handleSyncCodPilot = async ({ silent = false } = {}) => {
    try {
      const secretToken = import.meta.env.VITE_ADMIN_PARCEL_SECRET || 'pyjama_dz_sec_99a8b7c6d5e4f3';
      const res = await fetch('/api/codpilot?action=sync', {
        method: 'GET',
        headers: { 'x-admin-token': secretToken }
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        if (!silent) {
          showToast(`⚠️ تعذرت مزامنة CodPilot: ${data?.error || 'خطأ غير معروف'}`, 'error');
        }
        return null;
      }

      try {
        localStorage.setItem('codpilot_last_auto_sync', String(Date.now()));
      } catch (e) {}

      if (data.restoredOrdersCount > 0 || data.updatedStatusOnlyCount > 0) {
        if (data.restoredOrdersCount > 0) {
          pendingUpdatesRef.current = {};
          try { localStorage.setItem('pyjama_products_local_mutation_at', String(Date.now())); } catch {}
        }
        await Promise.all([fetchData('orders', setOrders), fetchData('products', setProducts)]);
      }

      if (!silent) {
        if (data.restoredOrdersCount > 0) {
          showToast(`✅ تمت المزامنة: تم استرجاع مخزون ${data.restoredOrdersCount} طلبية ملغاة / روتور بنجاح!`, 'success');
        } else {
          showToast(`✅ المخزون محدث (${data.checkedCodPilot || 0} طلبية مفحوصة في CodPilot — لا توجد ملغيات أو روتور جديدة)`, 'info');
        }
      }
      return data;
    } catch (err) {
      console.error('CodPilot sync error:', err);
      if (!silent) {
        showToast('⚠️ خطأ أثناء الاتصال بخادم المزامنة مع CodPilot', 'error');
      }
      return null;
    }
  };

  /**
   * Fetch authoritative live product rows directly from Supabase before any stock mutation
   * so stale React state or CDN caches never overwrite real database inventory.
   */
  const fetchLiveWorkingProducts = async (orderItems, fallbackProducts) => {
    const baseList = Array.isArray(fallbackProducts) ? [...fallbackProducts] : [];
    try {
      const ids = Array.from(new Set(
        (orderItems || []).map(i => i?.productId).filter(Boolean).map(id => String(id).trim())
      ));
      const allHaveProductId = Array.isArray(orderItems) && orderItems.length > 0 &&
        orderItems.every(i => !i || i.isDiscount || i._incompleteVariant || i.productId);
      let query = supabase.from('products').select('id,title,category,barcode,colorVariants');
      if (ids.length > 0 && allHaveProductId) {
        query = query.in('id', ids);
      }
      const { data: liveRows, error } = await query;
      if (!error && Array.isArray(liveRows) && liveRows.length > 0) {
        const byId = new Map(liveRows.map(r => [String(r.id).trim().toLowerCase(), normalizeProduct(r)]));
        const merged = baseList.map(p => byId.get(String(p?.id || '').trim().toLowerCase()) || p);
        liveRows.forEach(r => {
          const k = String(r.id).trim().toLowerCase();
          if (!merged.some(p => String(p?.id || '').trim().toLowerCase() === k)) {
            merged.push(normalizeProduct(r));
          }
        });
        return merged;
      }
    } catch (err) {
      console.warn('Live product stock fetch fallback:', err?.message || err);
    }
    return baseList;
  };

  const deductStockForOrder = async (newOrder) => {
    const orderItems = newOrder.items || (newOrder.productId || newOrder.product ? [{
      productId: newOrder.productId,
      product: newOrder.product,
      color: newOrder.color || newOrder.colorVariant,
      size: newOrder.size,
      qty: newOrder.qty || 1
    }] : []);

    const isPosOrder = Boolean(
      newOrder.isPos === true ||
      newOrder.orderType === 'hanoot' ||
      newOrder.deliveryMode === 'محل البيع المباشر' ||
      newOrder.deliveryMode === 'pos'
    );
    const isGrosOrder = Boolean(
      newOrder.orderType === 'gros' ||
      newOrder.orderType === 'super_gros' ||
      newOrder.deliveryMode === 'gros'
    );

    let workingProducts = await fetchLiveWorkingProducts(orderItems, products);
    const soldItemsCollected = [];

    for (const item of orderItems) {
      if (!item || item.isDiscount || item._incompleteVariant) continue;

      let targetProducts = [];

      if (item.productId) {
        const exactProd = workingProducts.find(p => String(p.id).trim().toLowerCase() === String(item.productId).trim().toLowerCase());
        if (exactProd) targetProducts = [exactProd];
      }

      if (targetProducts.length === 0) {
        targetProducts = workingProducts.filter(p => {
          if (!p) return false;
          const cat = String(p.category || '').trim();
          const isBoutiqueProd = cat.startsWith('boutique__') || cat === '__boutique__';
          const isGrosProd = cat.startsWith('gros__') || cat.startsWith('super_gros__');

          if (isPosOrder && isGrosProd) return false;
          if (isGrosOrder && !isGrosProd) return false;
          if (isPosOrder && !isBoutiqueProd && workingProducts.some(other => other.title === p.title && String(other.category).startsWith('boutique__'))) {
            return false;
          }

          if (item.barcode && p.barcode && String(p.barcode).trim() === String(item.barcode).trim()) return true;

          if (p.title && item.product) {
            const cleanItemTitle = String(item.product).replace(/\s*\([^)]*\)/g, '').trim().toLowerCase();
            const cleanProdTitle = String(p.title).trim().toLowerCase();
            if (cleanProdTitle === cleanItemTitle) return true;
          }
          return false;
        });
      }

      if (targetProducts.length === 0) {
        const fallbackProd = workingProducts.find(p => {
          if (!p || !p.title || !item.product) return false;
          const cat = String(p.category || '').trim();
          const isGrosProd = cat.startsWith('gros__') || cat.startsWith('super_gros__');
          if (isPosOrder && isGrosProd) return false;
          if (isGrosOrder && !isGrosProd) return false;
          const cleanItemTitle = String(item.product).replace(/\s*\([^)]*\)/g, '').trim().toLowerCase();
          const cleanProdTitle = String(p.title).trim().toLowerCase();
          return cleanProdTitle.includes(cleanItemTitle) || cleanItemTitle.includes(cleanProdTitle);
        });
        if (fallbackProd) targetProducts.push(fallbackProd);
      }

      let alreadyCapturedForThisItem = false;

      for (const product of targetProducts) {
        let updatedPayload = {};
        const itemQty = Math.max(1, parseInt(item.qty) || 1);

        let colorVariantsArr = product.colorVariants;
        if (typeof colorVariantsArr === 'string') {
          try { colorVariantsArr = JSON.parse(colorVariantsArr); } catch (e) { colorVariantsArr = []; }
        }

        if (Array.isArray(colorVariantsArr) && colorVariantsArr.length > 0) {
          const targetColor = (item.color || '').trim().toLowerCase();
          const targetSize = String(item.size || '').trim().toLowerCase();

          let targetVariantIdx = -1;

          if (isPosOrder) {
            if (targetColor) {
              targetVariantIdx = colorVariantsArr.findIndex(v => {
                if (!v) return false;
                const vColor = (v.name || v.color || '').trim().toLowerCase();
                const isBoutique = vColor.includes('محل') || vColor.includes('boutique') || vColor.includes('حانيت');
                return isBoutique && (vColor === targetColor || vColor.includes(targetColor) || targetColor.includes(vColor));
              });
            }
            if (targetVariantIdx === -1 && targetColor) {
              targetVariantIdx = colorVariantsArr.findIndex(v => {
                if (!v) return false;
                const vColor = (v.name || v.color || '').trim().toLowerCase();
                return vColor === targetColor || vColor.includes(targetColor) || targetColor.includes(vColor);
              });
            }
            if (targetVariantIdx === -1) {
              targetVariantIdx = colorVariantsArr.findIndex(v => {
                if (!v) return false;
                const vColor = (v.name || v.color || '').trim().toLowerCase();
                return vColor.includes('محل') || vColor.includes('boutique') || vColor.includes('حانيت');
              });
            }
          } else {
            if (targetColor && targetColor !== 'غير محدد') {
              targetVariantIdx = colorVariantsArr.findIndex(v => {
                if (!v) return false;
                const vColor = (v.name || v.color || '').trim().toLowerCase();
                const isBoutique = vColor.includes('محل') || vColor.includes('boutique') || vColor.includes('حانيت');
                return !isBoutique && (vColor === targetColor || vColor.includes(targetColor) || targetColor.includes(vColor));
              });
            }
            if (targetVariantIdx === -1 && targetColor && targetColor !== 'غير محدد') {
              targetVariantIdx = colorVariantsArr.findIndex(v => {
                if (!v) return false;
                const vColor = (v.name || v.color || '').trim().toLowerCase();
                return vColor === targetColor || vColor.includes(targetColor) || targetColor.includes(vColor);
              });
            }
          }

          if (targetVariantIdx === -1) {
            targetVariantIdx = colorVariantsArr.findIndex(v => {
              if (!v || !v.stock) return false;
              return Object.keys(v.stock).some(k => String(k).trim().toLowerCase() === targetSize);
            });
          }

          if (targetVariantIdx === -1) targetVariantIdx = 0;

          const updatedVariants = colorVariantsArr.map((v, idx) => {
            if (idx === targetVariantIdx && v && v.stock) {
              const sizeKey = Object.keys(v.stock).find(k => String(k).trim().toLowerCase() === targetSize);
              if (!sizeKey) return v;
              const currentStock = parseInt(v.stock[sizeKey]) || 0;
              const newQty = Math.max(0, currentStock - itemQty);
              return { ...v, stock: { ...v.stock, [sizeKey]: newQty } };
            }
            return v;
          });

          updatedPayload.colorVariants = updatedVariants;
        } else {
          updatedPayload.colorVariants = [{
            color: (item.color && item.color !== 'غير محدد') ? item.color : 'Standard',
            colorHex: '#CBD5E1',
            image: '',
            stock: { [(item.size && item.size !== 'غير محدد') ? item.size : 'Standard']: 0 }
          }];
        }

        const safePayload = sanitizeProductForDb(updatedPayload);
        if (Object.keys(safePayload).length > 0) {
          const { error: updErr } = await supabase
            .from('products')
            .update(safePayload)
            .eq('id', product.id);
          const committedProd = !updErr
            ? normalizeProduct({ ...product, ...safePayload })
            : product;
          pendingUpdatesRef.current[product.id] = { product: committedProd, timestamp: Date.now() };
          const targetIdStr = String(product.id).trim().toLowerCase();
          workingProducts = workingProducts.map(p => (String(p.id).trim().toLowerCase() === targetIdStr ? committedProd : p));

          if (!alreadyCapturedForThisItem && typeof targetVariantIdx === 'number' && targetVariantIdx >= 0) {
            soldItemsCollected.push({
              productId: product.id,
              colorIdx: targetVariantIdx,
              color: item.color,
              size: item.size,
              isPos: isPosOrder
            });
            alreadyCapturedForThisItem = true;
          }
        }
      }
    }

    setProducts([...workingProducts]);
    try {
      localStorage.setItem('pyjama_products_cache', JSON.stringify(workingProducts));
      localStorage.setItem('pyjama_products_local_mutation_at', String(Date.now()));
    } catch (e) {}

    const soldProductIds = orderItems.map(i => i.productId).filter(Boolean);
    fetch('/api/check-low-stock', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-admin-token': import.meta.env.VITE_ADMIN_PARCEL_SECRET || 'pyjama_dz_sec_99a8b7c6d5e4f3' },
      body: JSON.stringify({ isPos: isPosOrder, productIds: soldProductIds, soldItems: soldItemsCollected })
    }).catch(e => console.error("Low stock check error:", e));
  };

  const handleSaveAbandonedOrder = async (draftPayload, existingDraftId = null, options = false) => {
    try {
      const opts = typeof options === 'boolean'
        ? { keepalive: options, sendToCodPilot: options }
        : (options || {});
      const useKeepalive = Boolean(opts.keepalive);
      const sendToCodPilot = Boolean(opts.sendToCodPilot);
      const codpilotOnly = Boolean(opts.codpilotOnly);

      if (codpilotOnly && existingDraftId) {
        void triggerCodPilotOrderPush(existingDraftId, { isAbandoned: true, keepalive: useKeepalive });
        return { id: existingDraftId };
      }

      const cleanPhone = String(draftPayload?.phone || '').replace(/\D/g, '');
      if (cleanPhone.length < 9) return null;

      const sanitized = sanitizeOrderForDb({
        ...draftPayload,
        status: 'abandonnee',
        archived: false,
        date: new Date().toISOString()
      });

      if (useKeepalive) {
        const clientUuid = existingDraftId || (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : null);
        const targetUrl = existingDraftId
          ? `${supabaseUrl}/rest/v1/orders?id=eq.${encodeURIComponent(existingDraftId)}&status=eq.abandonnee`
          : `${supabaseUrl}/rest/v1/orders`;
        const keepaliveBody = existingDraftId
          ? sanitized
          : (clientUuid ? { ...sanitized, id: clientUuid } : sanitized);

        fetch(targetUrl, {
          method: existingDraftId ? 'PATCH' : 'POST',
          keepalive: true,
          headers: {
            'apikey': supabaseAnonKey,
            'Authorization': `Bearer ${supabaseAnonKey}`,
            'Content-Type': 'application/json',
            'Prefer': 'return=minimal'
          },
          body: JSON.stringify(keepaliveBody)
        }).catch(() => {});

        if (sendToCodPilot && clientUuid) {
          void triggerCodPilotOrderPush(clientUuid, { isAbandoned: true, keepalive: true });
        }
        return clientUuid ? { id: clientUuid } : null;
      }

      if (existingDraftId) {
        const { data: updated, error: updErr } = await supabase
          .from('orders')
          .update(sanitized)
          .eq('id', existingDraftId)
          .eq('status', 'abandonnee')
          .select()
          .maybeSingle();

        if (!updErr && updated) {
          setOrders(prev => prev.map(o => o.id === updated.id ? { ...o, ...updated } : o));
          if (sendToCodPilot) {
            void triggerCodPilotOrderPush(updated.id, { isAbandoned: true });
          }
          return updated;
        }
      }

      const { data: inserted, error: insErr } = await supabase
        .from('orders')
        .insert(sanitized)
        .select()
        .single();

      if (!insErr && inserted) {
        setOrders(prev => (prev.some(o => o.id === inserted.id) ? prev : [inserted, ...prev]));
        if (sendToCodPilot) {
          void triggerCodPilotOrderPush(inserted.id, { isAbandoned: true });
        }
        return inserted;
      }
      return null;
    } catch (err) {
      console.error('Abandoned draft save notice:', err);
      return null;
    }
  };

  const handleConvertAbandonedOrder = async (abandonedOrder, targetStatus = 'nouvelle', editedPatch = {}) => {
    if (!abandonedOrder?.id) return false;
    try {
      const mergedOrder = { ...abandonedOrder, ...editedPatch };
      const cleanItems = Array.isArray(mergedOrder.items)
        ? mergedOrder.items.map(it => ({ ...it, _incompleteVariant: false }))
        : [];
      const finalStatus = targetStatus === 'confirmee' ? 'confirmee' : 'nouvelle';

      const updateFields = sanitizeOrderForDb({
        ...mergedOrder,
        items: cleanItems.length > 0 ? cleanItems : mergedOrder.items,
        status: finalStatus,
        archived: false,
        date: new Date().toISOString()
      });

      // Transition to 'nouvelle' in DB first so handleUpdateOrderStatus can dispatch parcel cleanly if targetStatus === 'confirmee'
      const initialDbStatus = 'nouvelle';
      const { data: updatedRow, error } = await supabase
        .from('orders')
        .update({ ...updateFields, status: initialDbStatus })
        .eq('id', abandonedOrder.id)
        .select()
        .single();

      if (error || !updatedRow) {
        showToast('❌ تعذر تحويل الطلبية، يرجى المحاولة مرة أخرى.', 'error');
        return false;
      }

      setOrders(prev => prev.map(o => o.id === updatedRow.id ? { ...o, ...updatedRow } : o));

      await deductStockForOrder(updatedRow);
      triggerOrderWhatsAppConfirmation(updatedRow);

      if (finalStatus === 'confirmee') {
        await handleUpdateOrderStatus(updatedRow.id, 'confirmee');
      } else {
        showToast('✅ تم تحويل الطلبية إلى قسم الطلبيات الجديدة!', 'success');
      }
      return true;
    } catch (err) {
      console.error('Error converting abandoned order:', err);
      showToast('❌ حدث خطأ أثناء تحويل الطلبية.', 'error');
      return false;
    }
  };

  const handlePlaceOrder = async (newOrder) => {
    try {
      const { id, _abandonedDraftId, ...orderWithoutId } = newOrder;

      // Remove any matching abandoned draft cleanly before inserting finalized order
      if (_abandonedDraftId) {
        supabase
          .from('orders')
          .delete()
          .eq('id', _abandonedDraftId)
          .eq('status', 'abandonnee')
          .then(({ error: delErr }) => {
            if (!delErr) {
              setOrders(prev => prev.filter(o => o.id !== _abandonedDraftId));
            }
          });
      }

      const sanitizedOrder = sanitizeOrderForDb(orderWithoutId);
      const { data: insertedOrder, error } = await supabase.from('orders').insert(sanitizedOrder).select().single();

      if (error) {
        console.error("Supabase Order Insert Error:", error);
      }

      if (!error && insertedOrder) {
        setOrders(prev => [insertedOrder, ...prev.filter(o => o.id !== insertedOrder.id && o.id !== _abandonedDraftId)]);
        triggerOrderWhatsAppConfirmation(insertedOrder);
        void triggerCodPilotOrderPush(insertedOrder.id, { isAbandoned: false, keepalive: true });
        await deductStockForOrder(newOrder);
      }
      return insertedOrder;
    } catch (err) {
      console.error("Critical error in handlePlaceOrder:", err);
      return null;
    }
  };

  const handleUpdateOrderStatus = async (orderId, newStatus, archived) => {
    try {
      const updatePayload = { status: newStatus };
      if (archived !== undefined) updatePayload.archived = archived;
      
      const orderToUpdate = orders.find(o => String(o.id).trim() === String(orderId).trim());

      const wasAlreadyReturned = orderToUpdate?.status === 'annulee' || orderToUpdate?.status === 'retour';
      const isNowReturned = newStatus === 'annulee' || newStatus === 'retour';
      const shouldRestoreStock = isNowReturned && !wasAlreadyReturned;

      if (orderToUpdate && shouldRestoreStock) {
        const isPosOrder = Boolean(
          orderToUpdate.isPos === true || 
          orderToUpdate.orderType === 'hanoot' || 
          orderToUpdate.deliveryMode === 'محل البيع المباشر' || 
          orderToUpdate.deliveryMode === 'pos'
        );
        const isGrosOrder = Boolean(
          orderToUpdate.orderType === 'gros' || 
          orderToUpdate.orderType === 'super_gros' || 
          orderToUpdate.deliveryMode === 'gros'
        );

        const orderItems = orderToUpdate.items || (orderToUpdate.productId || orderToUpdate.product ? [{
          productId: orderToUpdate.productId,
          product: orderToUpdate.product,
          color: orderToUpdate.color || orderToUpdate.colorVariant,
          size: orderToUpdate.size,
          qty: orderToUpdate.qty || 1
        }] : []);

        let workingProducts = await fetchLiveWorkingProducts(orderItems, products);

        for (const item of orderItems) {
          if (item.isDiscount) continue;

          let targetProducts = [];

          if (item.productId) {
            const exactProd = workingProducts.find(p => String(p.id).trim().toLowerCase() === String(item.productId).trim().toLowerCase());
            if (exactProd) targetProducts = [exactProd];
          }

          if (targetProducts.length === 0) {
            targetProducts = workingProducts.filter(p => {
              if (!p) return false;

              const cat = String(p.category || '').trim();
              const isBoutiqueProd = cat.startsWith('boutique__') || cat === '__boutique__';
              const isGrosProd = cat.startsWith('gros__') || cat.startsWith('super_gros__');

              if (isPosOrder && isGrosProd) return false;
              if (isGrosOrder && !isGrosProd) return false;
              if (isPosOrder && !isBoutiqueProd && workingProducts.some(other => other.title === p.title && String(other.category).startsWith('boutique__'))) {
                return false;
              }

              if (item.barcode && p.barcode && String(p.barcode).trim() === String(item.barcode).trim()) return true;

              if (p.title && item.product) {
                const cleanItemTitle = String(item.product).replace(/\s*\([^)]*\)/g, '').trim().toLowerCase();
                const cleanProdTitle = String(p.title).trim().toLowerCase();
                if (cleanProdTitle === cleanItemTitle) return true;
              }
              return false;
            });
          }

          if (targetProducts.length === 0) {
            const fallbackProd = workingProducts.find(p => {
              if (!p || !p.title || !item.product) return false;
              const cat = String(p.category || '').trim();
              const isBoutiqueProd = cat.startsWith('boutique__') || cat === '__boutique__';
              const isGrosProd = cat.startsWith('gros__') || cat.startsWith('super_gros__');

              if (isPosOrder && isGrosProd) return false;
              if (isGrosOrder && !isGrosProd) return false;

              const cleanItemTitle = String(item.product).replace(/\s*\([^)]*\)/g, '').trim().toLowerCase();
              const cleanProdTitle = String(p.title).trim().toLowerCase();
              return cleanProdTitle.includes(cleanItemTitle) || cleanItemTitle.includes(cleanProdTitle);
            });
            if (fallbackProd) targetProducts.push(fallbackProd);
          }

          for (const product of targetProducts) {
            let updatedPayload = {};
            const restoreQty = Math.max(1, parseInt(item.qty) || 1);

            let colorVariantsArr = product.colorVariants;
            if (typeof colorVariantsArr === 'string') {
              try { colorVariantsArr = JSON.parse(colorVariantsArr); } catch (e) { colorVariantsArr = []; }
            }

            if (Array.isArray(colorVariantsArr) && colorVariantsArr.length > 0) {
              const targetColor = (item.color || '').trim().toLowerCase();
              const targetSize = String(item.size || '').trim().toLowerCase();

              let targetVariantIdx = -1;

              if (isPosOrder) {
                if (targetColor) {
                  targetVariantIdx = colorVariantsArr.findIndex(v => {
                    if (!v) return false;
                    const vColor = (v.name || v.color || '').trim().toLowerCase();
                    const isBoutique = vColor.includes('محل') || vColor.includes('boutique') || vColor.includes('حانيت');
                    return isBoutique && (vColor === targetColor || vColor.includes(targetColor) || targetColor.includes(vColor));
                  });
                }
                if (targetVariantIdx === -1 && targetColor) {
                  targetVariantIdx = colorVariantsArr.findIndex(v => {
                    if (!v) return false;
                    const vColor = (v.name || v.color || '').trim().toLowerCase();
                    return vColor === targetColor || vColor.includes(targetColor) || targetColor.includes(vColor);
                  });
                }
                if (targetVariantIdx === -1) {
                  targetVariantIdx = colorVariantsArr.findIndex(v => {
                    if (!v) return false;
                    const vColor = (v.name || v.color || '').trim().toLowerCase();
                    return vColor.includes('محل') || vColor.includes('boutique') || vColor.includes('حانيت');
                  });
                }
              } else {
                if (targetColor) {
                  targetVariantIdx = colorVariantsArr.findIndex(v => {
                    if (!v) return false;
                    const vColor = (v.name || v.color || '').trim().toLowerCase();
                    const isBoutique = vColor.includes('محل') || vColor.includes('boutique') || vColor.includes('حانيت');
                    return !isBoutique && (vColor === targetColor || vColor.includes(targetColor) || targetColor.includes(vColor));
                  });
                }
                if (targetVariantIdx === -1 && targetColor) {
                  targetVariantIdx = colorVariantsArr.findIndex(v => {
                    if (!v) return false;
                    const vColor = (v.name || v.color || '').trim().toLowerCase();
                    return vColor === targetColor || vColor.includes(targetColor) || targetColor.includes(vColor);
                  });
                }
              }

              if (targetVariantIdx === -1) {
                targetVariantIdx = colorVariantsArr.findIndex(v => {
                  if (!v || !v.stock) return false;
                  return Object.keys(v.stock).some(k => String(k).trim().toLowerCase() === targetSize);
                });
              }

              if (targetVariantIdx === -1) targetVariantIdx = 0;

              const updatedVariants = colorVariantsArr.map((v, idx) => {
                if (idx === targetVariantIdx && v && v.stock) {
                  const sizeKey = Object.keys(v.stock).find(k => String(k).trim().toLowerCase() === targetSize) || item.size;
                  const currentStock = parseInt(v.stock[sizeKey]) || 0;
                  const newQty = currentStock + restoreQty;
                  return { ...v, stock: { ...v.stock, [sizeKey]: newQty } };
                }
                return v;
              });

              updatedPayload.colorVariants = updatedVariants;
            } else {
              updatedPayload.colorVariants = [{
                color: (item.color && item.color !== 'غير محدد') ? item.color : 'Standard',
                colorHex: '#CBD5E1',
                image: '',
                stock: { [(item.size && item.size !== 'غير محدد') ? item.size : 'Standard']: restoreQty }
              }];
            }

            const safePayload = sanitizeProductForDb(updatedPayload);
            if (Object.keys(safePayload).length > 0) {
              const { error: updErr } = await supabase
                .from('products')
                .update(safePayload)
                .eq('id', product.id);
              const committedProd = !updErr
                ? normalizeProduct({ ...product, ...safePayload })
                : product;

              pendingUpdatesRef.current[product.id] = {
                product: committedProd,
                timestamp: Date.now()
              };

              const targetIdStr = String(product.id).trim().toLowerCase();
              workingProducts = workingProducts.map(p => {
                const pIdStr = String(p.id).trim().toLowerCase();
                return pIdStr === targetIdStr ? committedProd : p;
              });
            }
          }
        }

        setProducts([...workingProducts]);
        try {
          localStorage.setItem('pyjama_products_cache', JSON.stringify(workingProducts));
          localStorage.setItem('pyjama_products_local_mutation_at', String(Date.now()));
        } catch(e) {}
      }

      // Direct site parcel dispatch via Yalidine/ZR is disabled because confirmation & shipping are handled in CodPilot.

      const { error: finalOrderErr } = await supabase.from('orders').update(updatePayload).eq('id', orderId);
      if (!finalOrderErr) {
        setOrders(prev => prev.map(o => o.id === orderId ? { ...o, ...updatePayload } : o));
      } else {
        console.error("Supabase Order Update Error:", finalOrderErr);
      }
    } catch (err) {
      console.error("Critical error in handleUpdateOrderStatus:", err);
    }
  };

  const handleDeleteOrder = async (orderId) => {
    const { error } = await supabase.from('orders').delete().eq('id', orderId);
    if (!error) {
      setOrders(prev => prev.filter(o => String(o.id) !== String(orderId)));
    }
  };

  const handleAddProduct = async (newProd) => {
    try {
      const sanitizedProd = sanitizeProductForDb(newProd);
      const { data, error } = await supabase.from('products').insert(sanitizedProd).select();
      if (error) {
        console.error(error);
        showToast("⚠️ حدث خطأ أثناء إضافة المنتج: " + error.message, 'error');
      } else if (data && data.length > 0) {
        const fullProd = { ...newProd, ...data[0] };
        setProducts(prev => {
          const exists = prev.some(p => p.id === data[0].id || (newProd.id && p.id === newProd.id));
          let nextList;
          if (exists) {
            nextList = prev.map(p => (p.id === data[0].id || (newProd.id && p.id === newProd.id)) ? fullProd : p);
          } else {
            nextList = [fullProd, ...prev];
          }
          try { localStorage.setItem('pyjama_products_cache', JSON.stringify(nextList)); } catch(e) {}
          return nextList;
        });
        showToast("✅ تم إضافة المنتج بنجاح", 'success');
        try {
          supabase.from('settings').upsert({
            key: 'products_last_updated',
            value: String(Date.now())
          }).then();
        } catch(e) {}
      }
    } catch (err) {
      console.error(err);
      showToast("⚠️ تعذر إضافة المنتج", 'error');
    }
  };

  const handleDeleteProduct = async (prodId) => {
    try {
      const target = products.find(p => p.id === prodId || String(p.id) === String(prodId));
      const targetBarcode = target?.barcode ? String(target.barcode).trim() : null;

      // 1. Clear any pending debounces or active updates for this product or any associated clone
      if (updateDebounceRef.current[prodId]) {
        clearTimeout(updateDebounceRef.current[prodId]);
        delete updateDebounceRef.current[prodId];
      }
      if (pendingUpdatesRef.current[prodId]) {
        delete pendingUpdatesRef.current[prodId];
      }

      Object.keys(updateDebounceRef.current).forEach(id => {
        const info = pendingUpdatesRef.current[id];
        if (info && (info.product?.id === prodId || (targetBarcode && info.product?.barcode === targetBarcode))) {
          clearTimeout(updateDebounceRef.current[id]);
          delete updateDebounceRef.current[id];
          delete pendingUpdatesRef.current[id];
        }
      });

      // 2. Optimistically remove from React state AND sync localStorage immediately
      const idsToDelete = [prodId];
      setProducts(prev => {
        const nextList = prev.filter(p => {
          const isMatchId = p.id === prodId || String(p.id) === String(prodId);
          const isMatchBarcode = Boolean(targetBarcode && p.barcode && String(p.barcode).trim() === targetBarcode);
          if (isMatchId || isMatchBarcode) {
            if (!idsToDelete.includes(p.id)) idsToDelete.push(p.id);
            return false;
          }
          return true;
        });
        try {
          localStorage.setItem('pyjama_products_cache', JSON.stringify(nextList));
          localStorage.setItem('pyjama_products_cache_time', String(Date.now()));
        } catch(e) {}
        return nextList;
      });

      // 3. Delete from Supabase permanently: wipe by all matching IDs and by barcode
      await supabase.from('products').delete().in('id', idsToDelete);
      if (targetBarcode) {
        await supabase.from('products').delete().eq('barcode', targetBarcode);
      }

      // Broadcast instant cross-device sync
      try {
        supabase.from('settings').upsert({
          key: 'products_last_updated',
          value: String(Date.now())
        }).then();
      } catch(e) {}

      showToast("🗑️ تم حذف المنتج وجميع نسخه نهائياً", 'info');
    } catch (err) {
      console.error('Error deleting product:', err);
      showToast("⚠️ حدث خطأ أثناء حذف المنتج", 'error');
    }
  };

  const handleAddSupplier = async (newSup) => {
    try {
      const payload = {
        name: newSup.name?.trim(),
        phone: newSup.phone?.trim() || '',
        balance: Number(newSup.balance) || 0
      };
      const { data, error } = await supabase.from('suppliers').insert(payload).select();
      if (error) {
        console.error('Error inserting supplier:', error);
        showToast("⚠️ حدث خطأ أثناء حفظ المورد: " + error.message, 'error');
        return;
      }
      const created = (data && data[0]) ? data[0] : { id: (typeof crypto !== 'undefined' && crypto.randomUUID) ? crypto.randomUUID() : String(Date.now()), ...payload };
      const fullSup = {
        ...created,
        wilaya: newSup.wilaya || 'Alger',
        category: newSup.category || 'Atelier Pyjama'
      };
      setSuppliers(prev => [fullSup, ...prev.filter(s => s.id !== created.id)]);

      try {
        const extra = JSON.parse(localStorage.getItem('pyjama_suppliers_extra') || '{}');
        extra[created.id] = { wilaya: newSup.wilaya, category: newSup.category };
        localStorage.setItem('pyjama_suppliers_extra', JSON.stringify(extra));
      } catch (e) {}

      showToast("✅ تم حفظ المورد بنجاح", 'success');
    } catch (err) {
      console.error(err);
      showToast("⚠️ تعذر حفظ المورد", 'error');
    }
  };

  const handleUpdateSupplier = async (updatedSup) => {
    try {
      const { id } = updatedSup;
      const payload = {
        name: updatedSup.name?.trim(),
        phone: updatedSup.phone?.trim() || '',
        balance: Number(updatedSup.balance) || 0
      };
      const { error } = await supabase.from('suppliers').update(payload).eq('id', id);
      if (error) {
        console.error('Error updating supplier:', error);
        showToast("⚠️ حدث خطأ أثناء تعديل بيانات المورد", 'error');
        return;
      }
      setSuppliers(prev => prev.map(s => s.id === id ? { ...s, ...payload, wilaya: updatedSup.wilaya, category: updatedSup.category } : s));

      try {
        const extra = JSON.parse(localStorage.getItem('pyjama_suppliers_extra') || '{}');
        extra[id] = { wilaya: updatedSup.wilaya, category: updatedSup.category };
        localStorage.setItem('pyjama_suppliers_extra', JSON.stringify(extra));
      } catch (e) {}

      showToast("✅ تم تعديل بيانات المورد بنجاح", 'success');
    } catch (err) {
      console.error(err);
      showToast("⚠️ تعذر تعديل المورد", 'error');
    }
  };

  const handleDeleteSupplier = async (supId) => {
    try {
      const { error } = await supabase.from('suppliers').delete().eq('id', supId);
      if (!error) {
        setSuppliers(prev => prev.filter(s => s.id !== supId));
        try {
          const extra = JSON.parse(localStorage.getItem('pyjama_suppliers_extra') || '{}');
          delete extra[supId];
          localStorage.setItem('pyjama_suppliers_extra', JSON.stringify(extra));
        } catch (e) {}
        showToast("🗑️ تم حذف المورد", 'info');
      } else {
        console.error('Error deleting supplier:', error);
        showToast("⚠️ تعذر حذف المورد", 'error');
      }
    } catch (err) {
      console.error(err);
    }
  };

  const handleAddExpense = async (newExp) => {
    const { id, ...expWithoutId } = newExp;
    await supabase.from('expenses').insert(expWithoutId);
  };

  const handleDeleteExpense = async (expId) => {
    await supabase.from('expenses').delete().eq('id', expId);
  };

  const handleUpdateSettings = async (newSettings) => {
    if (newSettings.categories) {
      try {
        localStorage.setItem('pyjama_dz_categories_cache', JSON.stringify(newSettings.categories));
      } catch(e) {}
    }

    setSettings(prev => {
      const nextSettings = { ...prev, ...newSettings };
      try { localStorage.setItem('pyjama_settings_cache', JSON.stringify(nextSettings)); } catch(e) {}
      return nextSettings;
    });

    for (const [key, value] of Object.entries(newSettings)) {
      if (value === undefined || value === null) continue;
      let cleanVal = value;
      if (key === 'categories' && Array.isArray(value)) {
        cleanVal = value.map(cat => (cat && typeof cat === 'object' && isInlineDataImage(cat.image)) ? { ...cat, image: '' } : cat);
      }
      const valStr = (key === 'categories' || typeof cleanVal === 'object') ? JSON.stringify(cleanVal) : (Array.isArray(cleanVal) ? cleanVal.join(' - ') : String(cleanVal));
      try {
        const { error } = await supabase.from('settings').upsert({ key, value: valStr }, { onConflict: 'key' });
        if (error) {
          console.error(`Supabase settings upsert error for key ${key}:`, error);
        }
      } catch (err) {
        console.error(`Error updating settings key ${key}:`, err);
      }
    }
  };

  const navigateTo = (path) => {
    window.history.pushState({}, '', path);
    setCurrentPath(path);
  };

  useEffect(() => {
    trackMetaPageView(currentPath);
  }, [currentPath]);

  const cleanPath = (currentPath || '/').toLowerCase().replace(/\/+$/, '') || '/';
  const isAdminRoute = isSubdomainAdmin || (!isMainProductionDomain && cleanPath.startsWith('/admin'));
  const isGrosRoute = cleanPath.startsWith('/gros');
  const isCashierRoute = cleanPath.startsWith('/cashier') || cleanPath.startsWith('/pos');
  const isEmballageRoute = cleanPath.startsWith('/embalage') || cleanPath.startsWith('/emballage');
  const isAliRoute = cleanPath.startsWith('/ali');

  const [catalogHydrated, setCatalogHydrated] = useState(() => Array.isArray(products) && products.length > 0);
  useEffect(() => {
    if (Array.isArray(products) && products.length > 0) {
      setCatalogHydrated(true);
      return;
    }
    const timer = setTimeout(() => setCatalogHydrated(true), 2500);
    return () => clearTimeout(timer);
  }, [products]);

  const parsedStoreRoute = useMemo(
    () => parseStorefrontUrl(currentPath, settings?.categories || DEFAULT_CATEGORIES, products),
    [currentPath, settings?.categories, products]
  );
  const pathSegmentCount = cleanPath.split('/').filter(Boolean).length;
  const isPendingDeepLink = !catalogHydrated && pathSegmentCount <= 2 && parsedStoreRoute.type === 'not_found';
  const isStorefrontRoute =
    parsedStoreRoute.type === 'home' ||
    parsedStoreRoute.type === 'static_page' ||
    parsedStoreRoute.type === 'category' ||
    parsedStoreRoute.type === 'product' ||
    isPendingDeepLink;
  const isNotFoundRoute = !isAdminRoute && !isGrosRoute && !isCashierRoute && !isEmballageRoute && !isAliRoute && !isStorefrontRoute;

  const enrichedOrders = useMemo(() => {
    if (!orders || !Array.isArray(orders)) return [];
    const filteredRealOrders = orders.filter(o => {
      if (o.status === 'account') return false;
      if (o.status === 'abandonnee') return false;
      if (o.product === '_CUSTOMER_ACCOUNT_') return false;
      if (typeof o.product === 'object' && o.product?.type === '_CUSTOMER_ACCOUNT_') return false;
      return true;
    });

    const sorted = [...filteredRealOrders].sort((a, b) => {
      const dateA = new Date(a.created_at || a.date || 0).getTime();
      const dateB = new Date(b.created_at || b.date || 0).getTime();
      return dateA - dateB;
    });
    
    const idToTicket = {};
    sorted.forEach((order, index) => {
      const ticketNum = index + 1;
      idToTicket[order.id] = ticketNum < 10 ? `0${ticketNum}` : `${ticketNum}`;
    });

    return filteredRealOrders.map(order => ({
      ...order,
      ticketNumber: idToTicket[order.id] || '01'
    }));
  }, [orders]);

  const abandonedOrders = useMemo(() => {
    if (!orders || !Array.isArray(orders)) return [];

    // Latest completed/real order timestamp per phone to suppress superseded abandoned drafts
    const latestRealByPhone = {};
    enrichedOrders.forEach(o => {
      const clean9 = String(o.phone || '').replace(/\D/g, '').slice(-9);
      if (clean9.length >= 8) {
        const ms = new Date(o.created_at || o.date || 0).getTime();
        if (!latestRealByPhone[clean9] || ms > latestRealByPhone[clean9]) {
          latestRealByPhone[clean9] = ms;
        }
      }
    });

    const sortedAbandoned = orders
      .filter(o => o && o.status === 'abandonnee')
      .sort((a, b) => new Date(b.created_at || b.date || 0).getTime() - new Date(a.created_at || a.date || 0).getTime());

    const seenPhones = new Set();
    return sortedAbandoned.filter(o => {
      const clean9 = String(o.phone || '').replace(/\D/g, '').slice(-9);
      if (clean9.length < 8) return true;
      const draftMs = new Date(o.created_at || o.date || 0).getTime();
      if (latestRealByPhone[clean9] && latestRealByPhone[clean9] >= draftMs - 300000) {
        return false;
      }
      if (seenPhones.has(clean9)) return false;
      seenPhones.add(clean9);
      return true;
    });
  }, [orders, enrichedOrders]);

  if (loading) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#F4F1EA' }}>
        <h2 style={{ color: 'var(--burgundy)', fontWeight: 800 }}>جاري تحميل البيانات...</h2>
      </div>
    );
  }

  return (
    <div className="app-main">
      <Suspense fallback={
        <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center', alignItems: 'center', height: '100vh', fontFamily: 'Cairo, sans-serif', gap: '12px' }}>
          <div style={{ width: '40px', height: '40px', border: '4px solid #F1F5F9', borderTopColor: 'var(--burgundy, #6B1D2F)', borderRadius: '50%', animation: 'spin 0.8s linear infinite' }} />
          <span style={{ fontSize: '1.1rem', fontWeight: 800, color: 'var(--burgundy, #6B1D2F)' }}>⚡ جاري التحميل السريع...</span>
        </div>
      }>
        {isAdminRoute ? (
          <AdminDashboard 
            orders={enrichedOrders}
            abandonedOrders={abandonedOrders}
            onConvertAbandonedOrder={handleConvertAbandonedOrder}
            onPlaceOrder={handlePlaceOrder}
            onUpdateStatus={handleUpdateOrderStatus}
            onDeleteOrder={handleDeleteOrder}
            onSyncCodPilot={handleSyncCodPilot}
            onResendCodPilot={(orderId, isAbandoned = false) => triggerCodPilotOrderPush(orderId, { isAbandoned, forceResend: true })}
            products={products}
            onAddProduct={handleAddProduct}
            onUpdateProduct={handleUpdateProduct}
            onDeleteProduct={handleDeleteProduct}
            suppliers={suppliers}
            onAddSupplier={handleAddSupplier}
            onUpdateSupplier={handleUpdateSupplier}
            onDeleteSupplier={handleDeleteSupplier}
            expenses={expenses}
            onAddExpense={handleAddExpense}
            onDeleteExpense={handleDeleteExpense}
            settings={settings}
            onUpdateSettings={handleUpdateSettings}
            onRefreshOrders={() => fetchData('orders', setOrders)}
            onSwitchToClient={() => {
              if (isSubdomainAdmin) {
                window.location.href = 'https://www.pyjama-dz.net';
              } else {
                navigateTo('/');
              }
            }}
          />
        ) : isAliRoute ? (
          <AliOwnerDashboard
            orders={enrichedOrders}
            products={products}
            expenses={expenses}
            settings={settings}
            onGoToStore={() => {
              if (isSubdomainAdmin) {
                window.location.href = 'https://www.pyjama-dz.net';
              } else {
                navigateTo('/');
              }
            }}
          />
        ) : isCashierRoute ? (
          <CashierPOS 
            products={products}
            settings={settings}
            orders={enrichedOrders}
            onPlaceOrder={handlePlaceOrder}
            onGoBack={() => navigateTo('/')}
            onUpdateStatus={handleUpdateOrderStatus}
            onUpdateProduct={handleUpdateProduct}
          />
        ) : isEmballageRoute ? (
          <EmballagePOS 
            products={products}
            settings={settings}
            orders={enrichedOrders}
            onUpdateStatus={handleUpdateOrderStatus}
            onGoBack={() => navigateTo('/')}
          />
        ) : isGrosRoute ? (
          <GrosStorefront 
            products={products}
            settings={settings}
            onPlaceOrder={handlePlaceOrder}
            onGoToRetail={() => navigateTo('/')}
          />
        ) : isNotFoundRoute ? (
          <NotFound 
            onGoHome={() => navigateTo('/')}
            onGoGros={() => navigateTo('/gros')}
            whatsapp={settings?.whatsapp || '0554128933'}
          />
        ) : (
          <Storefront 
            products={products}
            orders={enrichedOrders}
            settings={settings}
            onPlaceOrder={handlePlaceOrder}
            onSaveAbandonedOrder={handleSaveAbandonedOrder}
            onUpdateSettings={handleUpdateSettings}
            onGoToGros={() => navigateTo('/gros')}
            onRouteChange={(nextPath) => setCurrentPath(nextPath)}
          />
        )}
      </Suspense>
      <ToastContainer />
    </div>
  );
}
