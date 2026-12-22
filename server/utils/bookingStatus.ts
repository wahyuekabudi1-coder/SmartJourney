export type CanonicalPaymentStatus = 'Pending' | 'Paid' | 'Failed' | 'Expired';

export type CanonicalBookingStatus =
  | 'Pending Payment'
  | 'Pending Confirmation'
  | 'Confirmed'
  | 'Completed'
  | 'Cancelled'
  | 'Rejected';

function pickFirstNonEmptyString(values: unknown[]): string {
  for (const v of values) {
    if (typeof v === 'string' && v.trim().length > 0) {
      return v.trim();
    }
  }
  return '';
}

/**
 * Normalizes a raw payment status value to canonical casing.
 * Strictly requires an explicit "paid" value (case-insensitive, trimmed) to return "Paid".
 */
export function normalizePaymentStatusValue(raw: unknown): CanonicalPaymentStatus {
  const normalized = String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ');

  if (normalized === 'paid') return 'Paid';
  if (normalized === 'expired') return 'Expired';
  if (normalized === 'failed') return 'Failed';
  return 'Pending';
}

/**
 * Reads payment status from camelCase (`paymentStatus`) or snake_case (`payment_status`) fields.
 */
export function normalizePaymentStatus(record: Record<string, any> | null | undefined): CanonicalPaymentStatus {
  if (!record || typeof record !== 'object') return 'Pending';
  const raw = pickFirstNonEmptyString([record.paymentStatus, record.payment_status]);
  return normalizePaymentStatusValue(raw);
}

/**
 * Normalizes a raw booking status value to canonical casing.
 * Enforces PAID !== CONFIRMED: Paid without explicit Confirmed/Completed stays "Pending Confirmation".
 */
export function normalizeBookingStatusValue(
  raw: unknown,
  paymentStatus: CanonicalPaymentStatus
): CanonicalBookingStatus {
  const normalized = String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ');

  if (normalized === 'confirmed') return 'Confirmed';
  if (normalized === 'completed') return 'Completed';
  if (normalized === 'cancelled' || normalized === 'canceled') return 'Cancelled';
  if (normalized === 'rejected') return 'Rejected';

  if (
    normalized === 'pending confirmation' ||
    normalized === 'waiting confirmation' ||
    normalized === 'awaiting confirmation'
  ) {
    return 'Pending Confirmation';
  }

  if (normalized === 'pending') {
    return paymentStatus === 'Paid' ? 'Pending Confirmation' : 'Pending Payment';
  }

  if (normalized === 'pending payment') {
    return paymentStatus === 'Paid' ? 'Pending Confirmation' : 'Pending Payment';
  }

  return paymentStatus === 'Paid' ? 'Pending Confirmation' : 'Pending Payment';
}

/**
 * Reads booking status from `status`, camelCase `bookingStatus`, or snake_case `booking_status`.
 */
export function normalizeBookingStatus(
  record: Record<string, any> | null | undefined,
  normalizedPaymentStatus?: CanonicalPaymentStatus
): CanonicalBookingStatus {
  const paymentStatus = normalizedPaymentStatus ?? normalizePaymentStatus(record);
  if (!record || typeof record !== 'object') {
    return paymentStatus === 'Paid' ? 'Pending Confirmation' : 'Pending Payment';
  }
  const raw = pickFirstNonEmptyString([record.status, record.bookingStatus, record.booking_status]);
  return normalizeBookingStatusValue(raw, paymentStatus);
}

export interface InvoicePdfAccessEvaluation {
  allowed: boolean;
  bookingStatus: CanonicalBookingStatus;
  paymentStatus: CanonicalPaymentStatus;
  isPaid: boolean;
  isConfirmed: boolean;
}

/**
 * Evaluates whether the requester is authorized to download the final confirmation/invoice PDF.
 * Customers MUST satisfy Payment === "Paid" AND Booking === "Confirmed" | "Completed".
 * Authenticated Admins retain full access per policy.
 */
export function evaluateInvoicePdfAccess(
  record: Record<string, any> | null | undefined,
  isAdmin = false
): InvoicePdfAccessEvaluation {
  const paymentStatus = normalizePaymentStatus(record);
  const bookingStatus = normalizeBookingStatus(record, paymentStatus);
  const isPaid = paymentStatus === 'Paid';
  const isConfirmed = bookingStatus === 'Confirmed' || bookingStatus === 'Completed';
  const allowed = Boolean(isAdmin || (isPaid && isConfirmed));

  return {
    allowed,
    bookingStatus,
    paymentStatus,
    isPaid,
    isConfirmed,
  };
}

/**
 * Sanitizes a booking code for safe use in Content-Disposition filenames.
 */
export function sanitizePdfFilenameSegment(raw: unknown): string {
  const cleaned = String(raw ?? '')
    .trim()
    .replace(/[^A-Za-z0-9_-]/g, '-');
  return cleaned || 'booking';
}

/**
 * Verifies a generated buffer is a real PDF binary starting with "%PDF-".
 */
export function isValidPdfBuffer(buffer: unknown): buffer is Buffer {
  return (
    Buffer.isBuffer(buffer) &&
    buffer.length >= 8 &&
    buffer.subarray(0, 5).toString('ascii') === '%PDF-'
  );
}
