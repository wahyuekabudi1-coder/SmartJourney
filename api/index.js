// ==============================================================================
// SMART JOURNEY — VERCEL SERVERLESS FUNCTION ENTRY POINT (ESM)
// Directly loads pre-bundled CommonJS ./_server.cjs built by `npm run build:vercel`
// via createRequire so Node 22 with `"type": "module"` never hits
// ERR_UNSUPPORTED_DIR_IMPORT or conflicting_file_path.
// ==============================================================================

import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

let cachedServerModule = null;
let loadError = null;

function getServerModule() {
  if (cachedServerModule) return cachedServerModule;
  if (loadError) throw loadError;
  try {
    cachedServerModule = require('./_server.cjs');
    return cachedServerModule;
  } catch (err) {
    loadError = err;
    throw err;
  }
}

async function handler(req, res) {
  let serverModule;
  try {
    serverModule = getServerModule();
  } catch (err) {
    console.error('[Vercel Adapter] Failed to load server bundle:', err && err.message ? err.message : err);
    if (!res.headersSent) {
      res.statusCode = 503;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(
        JSON.stringify({
          error: 'Service temporarily unavailable: server bundle failed to load.',
          code: 'SERVERLESS_BUNDLE_LOAD_FAILED',
        })
      );
    }
    return;
  }

  const app = serverModule.default || serverModule;
  const ensureAppReady = serverModule.ensureAppReady;

  try {
    if (typeof ensureAppReady === 'function') {
      await ensureAppReady();
    }
  } catch (err) {
    console.error('[Vercel Adapter] Cold-start initialization failed:', err && err.message ? err.message : err);
    if (!res.headersSent) {
      res.statusCode = 503;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(
        JSON.stringify({
          error: 'Service temporarily unavailable: database or runtime initialization failed.',
          code: 'SERVERLESS_INIT_FAILED',
        })
      );
    }
    return;
  }

  return app(req, res);
}

// Disable Vercel's default body parser so Express captures untouched rawBody
// (required for exact HMAC-SHA256 verification on ArtoPay webhooks)
export const config = {
  api: {
    bodyParser: false,
    externalResolver: true,
  },
};

export default handler;
