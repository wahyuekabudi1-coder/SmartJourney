// ==============================================================================
// SMART JOURNEY — VERCEL SERVERLESS FUNCTION ENTRY POINT (ESM)
// Thin ESM wrapper delegating to ./index.cjs (CommonJS adapter -> ./_server.cjs)
// so Vercel detects api/index.js under `"type": "module"` without directory
// imports (ERR_UNSUPPORTED_DIR_IMPORT) or duplicate Express handlers.
// ==============================================================================

import cjsModule from './index.cjs';

const handler = typeof cjsModule === 'function' ? cjsModule : cjsModule?.default;

if (typeof handler !== 'function') {
  throw new TypeError(
    '[Vercel ESM Adapter] Expected ./index.cjs to export a callable handler function.'
  );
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
