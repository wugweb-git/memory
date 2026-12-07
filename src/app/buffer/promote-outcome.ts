export type PromoteOutcome = {
  /** True when the item left the raw state (promoted, already in memory, or rejected). */
  closed: boolean;
  tone: 'success' | 'warning';
  message: string;
};

/** Plain-language reasons for the ingest pipeline's codes. Unknown codes are shown as given. */
const REASON_TEXT: Record<string, string> = {
  EMPTY_OR_LOW_CONTENT_FILTERED: 'no readable text',
  LOW_SIGNAL_COMMIT_FILTERED: 'low-signal commit',
  DUPLICATE_HASH: 'already in memory',
  LOW_TRUST_SOURCE_PENDING_REVIEW: 'the source needs review first',
  STORAGE_CRITICAL_FULL: 'memory storage is full',
  RECURSIVE_LOOP_DETECTED: 'it came from its own output',
};

/**
 * Turns a Promote_To_Memory response body into an honest message. Only a packet that was actually
 * added reads as "Promoted". A duplicate reads as already in memory; a filtered item says why.
 * HOLD keeps the item in the buffer.
 */
export function describePromoteOutcome(body: unknown): PromoteOutcome {
  const b = (body && typeof body === 'object' ? body : {}) as { ingest_status?: string; reason?: string | null };
  const status = String(b.ingest_status ?? '').toUpperCase();
  const reasonCode = b.reason ? String(b.reason) : '';
  const reason = REASON_TEXT[reasonCode] ?? reasonCode;

  if (status === 'HOLD') {
    return { closed: false, tone: 'warning', message: `Held for review${reason ? `: ${reason}` : '. It stays in the buffer.'}` };
  }
  if (status === 'ACCEPTED') {
    return { closed: true, tone: 'success', message: 'Promoted to memory.' };
  }
  if (status === 'IGNORE' && reasonCode === 'DUPLICATE_HASH') {
    return { closed: true, tone: 'success', message: 'Already in memory. Nothing new was added.' };
  }
  if (status === 'IGNORE' || status === '') {
    // Unknown IGNORE without a duplicate code: do not claim a promotion we cannot confirm.
    return { closed: true, tone: 'warning', message: reason ? `Not added to memory: ${reason}.` : 'Not added to memory.' };
  }
  return { closed: true, tone: 'warning', message: reason ? `Filtered out: ${reason}` : 'Filtered out. It was not added to memory.' };
}
