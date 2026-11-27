import orderHandler from '../lib/codpilot/orderHandler.js';
import syncHandler from '../lib/codpilot/syncHandler.js';
import productsCacheHandler from '../lib/codpilot/productsCacheHandler.js';
import { applyCorsHeaders, isAuthorizedAdminOrCron, getCodPilotConfig } from '../lib/codpilot/helpers.js';

export default async function handler(req, res) {
  const rawAction = String(req.query?.action || '').trim().toLowerCase();
  const action = rawAction || (req.method === 'POST' ? 'order' : 'sync');

  if (action === 'products-cache' || action === 'products_cache' || action === 'cache') {
    return productsCacheHandler(req, res);
  }

  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');

  if (action === 'status') {
    applyCorsHeaders(req, res);
    if (req.method === 'OPTIONS') return res.status(200).end();
    if (!isAuthorizedAdminOrCron(req)) {
      return res.status(401).json({ success: false, error: 'Unauthorized' });
    }
    const cfg = await getCodPilotConfig();
    return res.status(200).json({
      success: true,
      configured: Boolean(cfg.apiToken && cfg.apiId && cfg.subdomain),
      subdomain: cfg.subdomain
    });
  }

  if (action === 'order' || action === 'create-order') {
    return orderHandler(req, res);
  }

  if (action === 'sync' || action === 'sync-cancellations') {
    return syncHandler(req, res);
  }

  return res.status(400).json({ success: false, error: `Unknown codpilot action: ${action}` });
}
