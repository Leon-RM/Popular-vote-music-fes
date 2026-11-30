import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

/**
 * Dev API middleware: handles /api/* routes locally in Vite dev mode
 * so you can run `npm run dev` without needing `vercel dev`.
 */
function devApiPlugin(): Plugin {
  return {
    name: 'dev-api-middleware',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (!req.url?.startsWith('/api/')) {
          return next();
        }

        try {
          const parsedUrl = new URL(req.url, 'http://localhost');
          const pathname = parsedUrl.pathname.replace(/\/$/, '');
          const filePath = `.${pathname}.ts`;

          const query: Record<string, string> = {};
          parsedUrl.searchParams.forEach((val, key) => {
            query[key] = val;
          });

          let body: unknown = undefined;
          if (['POST', 'PATCH', 'PUT', 'DELETE'].includes(req.method || '')) {
            const chunks: Uint8Array[] = [];
            for await (const chunk of req) {
              chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
            }
            const rawBody = Buffer.concat(chunks).toString('utf8');
            if (rawBody) {
              try {
                body = JSON.parse(rawBody);
              } catch {
                body = rawBody;
              }
            }
          }

          // Vercel helper shims
          const vReq = req as unknown as Record<string, unknown>;
          vReq.query = query;
          vReq.body = body;

          const vRes = res as unknown as Record<string, unknown>;
          vRes.status = function (code: number) {
            res.statusCode = code;
            return res;
          };
          vRes.json = function (data: unknown) {
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(JSON.stringify(data));
            return res;
          };
          vRes.send = function (data: unknown) {
            if (typeof data === 'object' && !Buffer.isBuffer(data)) {
              res.setHeader('Content-Type', 'application/json; charset=utf-8');
              res.end(JSON.stringify(data));
            } else {
              res.end(data);
            }
            return res;
          };

          const mod = await server.ssrLoadModule(filePath);
          if (typeof mod.default === 'function') {
            await mod.default(req, res);
          } else {
            res.statusCode = 404;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(JSON.stringify({ error: `Not found: ${filePath}` }));
          }
        } catch (err: unknown) {
          const errorMsg =
            err instanceof Error ? err.message : 'Internal Server Error';
          console.error(`[Dev API Error] ${req.url}:`, err);
          if (!res.headersSent) {
            res.statusCode = 500;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(JSON.stringify({ error: errorMsg }));
          }
        }
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  // Load .env file into process.env so API functions in dev mode can read them
  const env = loadEnv(mode, process.cwd(), '');
  for (const [k, v] of Object.entries(env)) {
    if (process.env[k] === undefined) {
      process.env[k] = v;
    }
  }

  return {
    plugins: [tailwindcss(), react(), devApiPlugin()],
    build: {
      target: 'es2020',
      rollupOptions: {
        output: {
          manualChunks: {
            vendor: ['react', 'react-dom', 'react-router-dom'],
          },
        },
      },
    },
  };
});
