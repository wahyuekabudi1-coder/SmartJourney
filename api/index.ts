// ==============================================================================
// SMART JOURNEY — VERCEL SERVERLESS FUNCTION ADAPTER
// Routes /api/*, /artopay/*, /blog/*, and /download/* to Express app without app.listen()
// ==============================================================================

import type { IncomingMessage, ServerResponse } from 'http';
import app, { ensureAppReady } from '../server';

// Disable Vercel's default body parser so Express captures untouched rawBody
// (required for exact HMAC-SHA256 verification on ArtoPay webhooks)
export const config = {
  api: {
    bodyParser: false,
    externalResolver: true,
  },
};

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  try {
    await ensureAppReady();
  } catch (err: any) {
    console.error('[Vercel Adapter] Cold-start initialization failed:', err?.message || err);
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

  return app(req as any, res as any);
}
