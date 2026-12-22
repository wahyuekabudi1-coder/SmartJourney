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

    if (!response.ok) {
      let message = `Gagal mengunduh invoice PDF (HTTP ${response.status}).`;
      const rawText = await response.text().catch(() => '');
      if (rawText) {
        try {
          const parsed = JSON.parse(rawText);
          if (parsed && typeof parsed.error === 'string' && parsed.error.trim()) {
            message = parsed.error.trim();
          } else if (parsed && typeof parsed.message === 'string' && parsed.message.trim()) {
            message = parsed.message.trim();
          }
        } catch {
          // Keep default message with HTTP status
        }
      }
      return { ok: false, status: response.status, error: message };
    }

    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    if (!contentType.includes('application/pdf')) {
      const rawText = await response.text().catch(() => '');
      let message = 'Respons server bukan dokumen PDF yang valid.';
      if (rawText) {
        try {
          const parsed = JSON.parse(rawText);
          if (parsed?.error) message = String(parsed.error);
        } catch {
          // Keep default error
        }
      }
      return { ok: false, status: response.status, error: message };
    }

    const blob = await response.blob();
    if (!blob || blob.size === 0) {
      return {
        ok: false,
        status: response.status,
        error: 'File PDF yang diterima kosong.',
      };
    }

    const resolvedFilename =
      parseFilenameFromContentDisposition(response.headers.get('content-disposition')) ||
      fallbackFilename;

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
    };
  } catch (err: any) {
    return {
      ok: false,
      status: 0,
      error: err?.message
        ? `Gagal menghubungi server untuk mengunduh PDF: ${err.message}`
        : 'Gagal menghubungi server untuk mengunduh PDF.',
    };
  }
}
