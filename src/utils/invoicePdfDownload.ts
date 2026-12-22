import { getAdminHeaders } from './adminAuth';

export interface DownloadInvoicePdfOptions {
  bookingCode: string;
  /** Optional custom endpoint path. Defaults to `/api/private-tour/invoice-pdf/${encodeURIComponent(code)}` */
  endpoint?: string;
  /** Optional fallback download filename. */
  filename?: string;
  /** Send Admin Bearer token header (used by FinanceView / Admin dashboard). */
  includeAdminAuth?: boolean;
}

export interface DownloadInvoicePdfResult {
  ok: boolean;
  status: number;
  filename?: string;
  error?: string;
  code?: string;
  stage?: string;
  requestId?: string;
  details?: string;
  contentType?: string;
  bytes?: number;
}

function sanitizeFilename(raw: string): string {
  const cleaned = raw.trim().replace(/[^A-Za-z0-9._-]/g, '-');
  return cleaned || 'SmartJourney-Invoice.pdf';
}

function parseFilenameFromContentDisposition(headerValue: string | null): string | null {
  if (!headerValue) return null;
  const match = headerValue.match(/filename\*?=(?:UTF-8'')?"?([^";\r\n]+)"?/i);
  if (!match || !match[1]) return null;
  try {
    return sanitizeFilename(decodeURIComponent(match[1].trim()));
  } catch {
    return sanitizeFilename(match[1].trim());
  }
}

function hasPdfSignature(buffer: ArrayBuffer): boolean {
  if (!buffer || buffer.byteLength < 8) return false;
  const head = new Uint8Array(buffer, 0, 5);
  // ASCII bytes for "%PDF-"
  return (
    head[0] === 0x25 &&
    head[1] === 0x50 &&
    head[2] === 0x44 &&
    head[3] === 0x46 &&
    head[4] === 0x2d
  );
}

function extractStructuredError(
  rawText: string,
  status: number,
  fallbackMessage?: string
): { error: string; code?: string; stage?: string; requestId?: string; details?: string } {
  let error = fallbackMessage || `Gagal mengunduh invoice PDF (HTTP ${status}).`;
  let code: string | undefined;
  let stage: string | undefined;
  let requestId: string | undefined;
  let details: string | undefined;

  if (rawText) {
    try {
      const parsed = JSON.parse(rawText);
      if (parsed && typeof parsed === 'object') {
        if (typeof parsed.error === 'string' && parsed.error.trim()) {
          error = parsed.error.trim();
        } else if (typeof parsed.message === 'string' && parsed.message.trim()) {
          error = parsed.message.trim();
        }
        if (typeof parsed.code === 'string' && parsed.code.trim()) {
          code = parsed.code.trim();
        }
        if (typeof parsed.stage === 'string' && parsed.stage.trim()) {
          stage = parsed.stage.trim();
        }
        if (typeof parsed.requestId === 'string' && parsed.requestId.trim()) {
          requestId = parsed.requestId.trim();
        }
        if (typeof parsed.details === 'string' && parsed.details.trim()) {
          details = parsed.details.trim();
        }
      }
    } catch {
      const snippet = rawText.trim().slice(0, 140);
      if (snippet && !snippet.startsWith('<')) {
        details = snippet;
      }
    }
  }

  return { error, code, stage, requestId, details };
}

function formatReadableErrorMessage(parsed: {
  error: string;
  stage?: string;
  details?: string;
  requestId?: string;
}): string {
  const parts = [parsed.error];
  if (parsed.details && parsed.details !== parsed.error) {
    parts.push(`Penyebab: ${parsed.details}`);
  }
  if (parsed.stage) {
    parts.push(`Tahap: ${parsed.stage}`);
  }
  if (parsed.requestId) {
    parts.push(`ID: ${parsed.requestId}`);
  }
  return parts.join(' | ');
}

export async function downloadInvoicePdf(
  options: DownloadInvoicePdfOptions
): Promise<DownloadInvoicePdfResult> {
  const code = String(options.bookingCode || '').trim();
  if (!code) {
    return {
      ok: false,
      status: 400,
      error: 'Kode booking tidak valid untuk mengunduh PDF.',
    };
  }

  const encodedCode = encodeURIComponent(code);
  const url = options.endpoint
    ? options.endpoint
    : `/api/private-tour/invoice-pdf/${encodedCode}`;
  const fallbackFilename = sanitizeFilename(
    options.filename || `SmartJourney-Final-Booking-${code}.pdf`
  );

  const headers: Record<string, string> = {
    Accept: 'application/pdf',
  };

  if (options.includeAdminAuth) {
    const adminHeaders = getAdminHeaders();
    for (const [key, value] of Object.entries(adminHeaders)) {
      if (key.toLowerCase() !== 'content-type') {
        headers[key] = value;
      }
    }
  }

  try {
    const response = await fetch(url, {
      method: 'GET',
      credentials: 'same-origin',
      headers,
      cache: 'no-store',
    });

    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    const headerRequestId = response.headers.get('x-pdf-request-id') || undefined;

    if (!response.ok) {
      const rawText = await response.text().catch(() => '');
      const parsed = extractStructuredError(rawText, response.status);
      const requestId = parsed.requestId || headerRequestId;
      const result: DownloadInvoicePdfResult = {
        ok: false,
        status: response.status,
        error: formatReadableErrorMessage({ ...parsed, requestId }),
        code: parsed.code,
        stage: parsed.stage,
        requestId,
        details: parsed.details,
        contentType,
      };
      console.error('[Invoice PDF Download Error]', {
        url,
        status: result.status,
        contentType: result.contentType,
        code: result.code,
        stage: result.stage,
        requestId: result.requestId,
      });
      return result;
    }

    if (!contentType.includes('application/pdf')) {
      const rawText = await response.text().catch(() => '');
      const fallback = contentType.includes('text/html')
        ? 'Endpoint PDF mengembalikan halaman HTML, bukan file PDF (periksa routing API deployment).'
        : 'Respons server bukan dokumen PDF yang valid.';
      const parsed = extractStructuredError(rawText, response.status, fallback);
      const requestId = parsed.requestId || headerRequestId;
      const result: DownloadInvoicePdfResult = {
        ok: false,
        status: response.status,
        error: formatReadableErrorMessage({ ...parsed, requestId }),
        code: parsed.code || 'INVALID_PDF_CONTENT_TYPE',
        stage: parsed.stage,
        requestId,
        details: parsed.details,
        contentType,
      };
      console.error('[Invoice PDF Download Error]', {
        url,
        status: result.status,
        contentType: result.contentType,
        code: result.code,
        requestId: result.requestId,
      });
      return result;
    }

    const arrayBuffer = await response.arrayBuffer();
    if (!arrayBuffer || arrayBuffer.byteLength === 0) {
      return {
        ok: false,
        status: response.status,
        error: 'File PDF yang diterima dari server kosong (0 byte).',
        code: 'EMPTY_PDF_BODY',
        requestId: headerRequestId,
        contentType,
      };
    }

    if (!hasPdfSignature(arrayBuffer)) {
      let decoded = '';
      try {
        decoded = new TextDecoder('utf-8').decode(arrayBuffer.slice(0, 512));
      } catch {
        decoded = '';
      }
      const parsed = extractStructuredError(
        decoded,
        response.status,
        'Data biner yang diterima tidak diawali signature %PDF-.'
      );
      const requestId = parsed.requestId || headerRequestId;
      return {
        ok: false,
        status: response.status,
        error: formatReadableErrorMessage({ ...parsed, requestId }),
        code: parsed.code || 'INVALID_PDF_SIGNATURE',
        stage: parsed.stage,
        requestId,
        details: parsed.details,
        contentType,
      };
    }

    const resolvedFilename =
      parseFilenameFromContentDisposition(response.headers.get('content-disposition')) ||
      fallbackFilename;

    const blob = new Blob([arrayBuffer], { type: 'application/pdf' });
    const blobUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = blobUrl;
    link.setAttribute('download', resolvedFilename);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);

    return {
      ok: true,
      status: response.status,
      filename: resolvedFilename,
      contentType,
      bytes: arrayBuffer.byteLength,
      requestId: headerRequestId,
    };
  } catch (err: any) {
    return {
      ok: false,
      status: 0,
      error: err?.message
        ? `Gagal menghubungi server untuk mengunduh PDF: ${err.message}`
        : 'Gagal menghubungi server untuk mengunduh PDF.',
      code: 'PDF_NETWORK_ERROR',
    };
  }
}
