const BOOTSTRAP_TTL_MS = 60 * 1000;

let cachedBootstrap = null;
let cachedBootstrapAt = 0;
let inFlightBootstrapPromise = null;

export function isLocalDevHost() {
  if (typeof window === 'undefined') return false;
  return /^(localhost|127\.0\.0\.1)$/i.test(window.location.hostname);
}

export function isPublicStoreVisitor() {
  if (typeof window === 'undefined') return false;
  const host = window.location.hostname.toLowerCase();
  if (host.startsWith('admin.')) return false;
  if (host === 'pyjama-dz.net' || host === 'www.pyjama-dz.net') return true;
  const path = (window.location.pathname || '').toLowerCase();
  return !(
    path.startsWith('/admin') ||
    path.startsWith('/ali') ||
    path.startsWith('/pos') ||
    path.startsWith('/cashier') ||
    path.startsWith('/emballage')
  );
}

export async function fetchPublicStoreBootstrap({ force = false } = {}) {
  if (isLocalDevHost()) return null;

  const now = Date.now();
  if (!force && cachedBootstrap && (now - cachedBootstrapAt < BOOTSTRAP_TTL_MS)) {
    return cachedBootstrap;
  }

  if (!force && inFlightBootstrapPromise) {
    return inFlightBootstrapPromise;
  }

  inFlightBootstrapPromise = (async () => {
    try {
      const res = await fetch('/api/codpilot?action=products-cache&bundle=1', {
        cache: 'no-cache'
      });
      if (!res.ok) return null;
      const data = await res.json();
      if (data && Array.isArray(data.products)) {
        cachedBootstrap = {
          products: data.products,
          settings: (data.settings && typeof data.settings === 'object') ? data.settings : {},
          reviews: Array.isArray(data.reviews) ? data.reviews : null
        };
        cachedBootstrapAt = Date.now();
        return cachedBootstrap;
      }
      return null;
    } catch {
      return null;
    } finally {
      inFlightBootstrapPromise = null;
    }
  })();

  return inFlightBootstrapPromise;
}
