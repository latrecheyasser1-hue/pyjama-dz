import path from 'node:path'
import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

function localCodPilotApiPlugin(env) {
  return {
    name: 'local-codpilot-api-middleware',
    configureServer(server) {
      Object.entries(env).forEach(([key, val]) => {
        if (val !== undefined && !process.env[key]) {
          process.env[key] = val;
        }
      });

      const localRoutes = {
        '/api/codpilot': 'api/codpilot.js',
        '/api/codpilot-order': 'lib/codpilot/orderHandler.js',
        '/api/codpilot-sync': 'lib/codpilot/syncHandler.js',
        '/api/products-cache': 'lib/codpilot/productsCacheHandler.js',
        '/api/product-image': 'api/product-image.js'
      };

      server.middlewares.use(async (req, res, next) => {
        const cleanUrl = (req.url || '').split('?')[0];
        const modulePath = localRoutes[cleanUrl];
        if (!modulePath) return next();

        try {
          const urlObj = new URL(req.url, 'http://localhost');
          req.query = Object.fromEntries(urlObj.searchParams.entries());

          if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS') {
            const chunks = [];
            for await (const chunk of req) chunks.push(chunk);
            const raw = Buffer.concat(chunks).toString('utf8');
            try {
              req.body = raw ? JSON.parse(raw) : {};
            } catch {
              req.body = raw;
            }
          }

          let statusCode = 200;
          const wrappedRes = {
            setHeader: (k, v) => res.setHeader(k, v),
            status: (code) => {
              statusCode = code;
              return wrappedRes;
            },
            json: (data) => {
              if (!res.headersSent) {
                res.statusCode = statusCode;
                res.setHeader('Content-Type', 'application/json');
              }
              res.end(JSON.stringify(data));
            },
            end: (data) => {
              if (!res.headersSent) res.statusCode = statusCode;
              res.end(data);
            },
            send: (data) => {
              if (!res.headersSent) res.statusCode = statusCode;
              res.end(data);
            },
            redirect: (code, location) => {
              if (!res.headersSent) {
                res.statusCode = code;
                res.setHeader('Location', location);
              }
              res.end();
            }
          };

          const absFilePath = path.resolve(process.cwd(), modulePath);
          const mod = await server.ssrLoadModule(absFilePath);
          await mod.default(req, wrappedRes);
        } catch (err) {
          console.error('[Local API Middleware Error]', err);
          if (!res.headersSent) {
            res.statusCode = 500;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ success: false, error: err.message || 'Local API error' }));
          }
        }
      });
    }
  };
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  return {
    server: {
      host: true,
      forwardConsole: false,
      proxy: {
        '/api': {
          target: 'https://www.pyjama-dz.net',
          changeOrigin: true,
          secure: true
        }
      }
    },
    plugins: [
      localCodPilotApiPlugin(env),
      react(),
      VitePWA({
        registerType: 'autoUpdate',
        selfDestroying: true,
        devOptions: {
          enabled: true
        },
        manifest: {
          name: 'PyjamaDZ Store',
          short_name: 'PyjamaDZ',
          description: 'متجر بيجامات الجزائر - ملابس نوم فاخرة',
          theme_color: '#8B1818',
          background_color: '#8B1818',
          display: 'standalone',
          icons: [
            {
              src: '/favicon.svg',
              sizes: '192x192',
              type: 'image/svg+xml'
            },
            {
              src: '/favicon.svg',
              sizes: '512x512',
              type: 'image/svg+xml'
            }
          ]
        }
      })
    ],
    build: {
      target: ['es2020', 'edge88', 'firefox78', 'chrome87', 'safari14'],
      cssTarget: ['safari14', 'chrome87', 'firefox78', 'edge88'],
      chunkSizeWarningLimit: 1000,
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.includes('node_modules/lucide-react')) {
              return 'lucide-icons';
            }
            if (id.includes('node_modules/xlsx') || id.includes('node_modules/canvas-confetti')) {
              return 'vendor-admin-utils';
            }
            if (id.includes('node_modules/react') || id.includes('node_modules/react-dom')) {
              return 'react-core';
            }
          }
        }
      }
    }
  };
})
