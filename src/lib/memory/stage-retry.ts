/**
 * Pure retry rules for the L1 / L2 / L2.5 pipeline stages. No database access here,
 * so the rules can be tested directly. The pipeline and the replay route build their
 * Prisma calls from these functions.
 *
 * Each stage has its own retry fields on memory_packets:
 *   L1   embedding_attempt_count  / embedding_next_retry_at
 *   L2   processing_attempt_count / processing_next_retry_at
 *   L2.5 semantic_attempt_count   / semantic_next_retry_at
 * The shared attempt_count is no longer read or written by the pipeline.
 */

/** A processing lock older than this is treated as a crashed or timed-out worker. */
export const STALE_LOCK_MS = 10 * 60_000;

/** Attempts before a stage row is parked as `failed`. L1 keeps its own limit (see embeddings.ts). */
export const STAGE_MAX_ATTEMPTS = { processing: 3, semantic: 3 } as const;

export type PipelineStage = 'embedding' | 'processing' | 'semantic';
export type ReplayStage = 'all' | PipelineStage;

export type ErrorKind = 'permanent' | 'retryable';
export interface ErrorClass {
  kind: ErrorKind;
  /** Stored in retry_classification. */
  classification: 'auth' | 'permanent' | 'deadline' | 'llm_unavailable' | 'transient' | 'unsuccessful';
}

function messageOf(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === 'string') return err;
  const m = (err as { message?: unknown } | null | undefined)?.message;
  return typeof m === 'string' ? m : '';
}

/**
 * Decides whether a failure can be retried.
 * A bad key or a 401 is permanent: retrying with the same key cannot succeed.
 * A deadline, a 429 or a quota error, and network or 5xx errors can be retried.
 * Anything unrecognised stays permanent, as it was before.
 */
export function classifyPipelineError(err: unknown): ErrorClass {
  const msg = messageOf(err);
  if (/\b401\b|unauthori[sz]ed|invalid[_ ]api[_ ]?key|api[_ ]?key\b.*\b(missing|invalid|revoked|not set)|authentication failed/i.test(msg)) {
    return { kind: 'permanent', classification: 'auth' };
  }
  if (/DEADLINE:/.test(msg)) return { kind: 'retryable', classification: 'deadline' };
  if (/\b429\b|quota|rate limit|resource_exhausted|llm_unavailable/i.test(msg)) {
    return { kind: 'retryable', classification: 'llm_unavailable' };
  }
  if (/network|timeout|timed out|socket|ECONN|fetch failed|\b5\d\d\b|upstream/i.test(msg)) {
    return { kind: 'retryable', classification: 'transient' };
  }
  return { kind: 'permanent', classification: 'permanent' };
}

/** Back-off before the next try: 1, 5, 30, then 120 minutes. `attemptsSoFar` is the count after this failure. */
export function stageNextRetryAt(attemptsSoFar: number, now: Date): Date {
  const delays = [1 * 60_000, 5 * 60_000, 30 * 60_000, 120 * 60_000];
  const delay = delays[Math.max(0, attemptsSoFar - 1)] ?? 120 * 60_000;
  return new Date(now.getTime() + delay);
}

type Fields = Record<string, unknown>;

/**
 * Plan for L2 (`processing`) or L2.5 (`semantic`) rows stuck in `processing` for longer
 * than STALE_LOCK_MS. Rows with attempts left go back to `pending` and are eligible at
 * once. Rows that have used their attempts become `failed`. Both record `stale_lock`.
 */
export function staleStagePlan(stage: 'processing' | 'semantic', now: Date, maxAttempts: number = STAGE_MAX_ATTEMPTS[stage]) {
  const lockedBefore = new Date(now.getTime() - STALE_LOCK_MS);
  const statusField = stage === 'processing' ? 'processing_status' : 'semantic_status';
  const countField = stage === 'processing' ? 'processing_attempt_count' : 'semantic_attempt_count';
  const nextField = stage === 'processing' ? 'processing_next_retry_at' : 'semantic_next_retry_at';
  const stale: Fields = { [statusField]: 'processing', locked_at: { lt: lockedBefore } };
  // The reset itself is one attempt. The last allowed attempt is maxAttempts - 1 before it.
  const lastBeforeReset = maxAttempts - 1;
  const recorded: Fields = {
    retry_classification: 'stale_lock',
    last_retried_at: now,
    locked_at: null,
  };
  return {
    lockedBefore,
    exhaust: {
      where: { ...stale, [countField]: { gte: lastBeforeReset } } as Fields,
      data: { ...recorded, [statusField]: 'failed', [countField]: { increment: 1 }, [nextField]: null } as Fields,
    },
    requeue: {
      where: { ...stale, [countField]: { lt: lastBeforeReset } } as Fields,
      data: { ...recorded, [statusField]: 'pending', [countField]: { increment: 1 }, [nextField]: now } as Fields,
    },
  };
}

/**
 * Prisma `data` for a replay. Replay resets the stage(s) it names: status back to
 * `pending`, that stage's counter and next-retry to zero or null, and the lock cleared
 * for the processing stage. `all` resets every stage and re-activates the packet.
 */
export function replayResetData(stage: ReplayStage, now: Date): Fields {
  const embedding: Fields = {
    embedding_status: 'pending',
    embedding_attempt_count: 0,
    embedding_next_retry_at: null,
    is_embeddable: true,
  };
  const processing: Fields = {
    processing_status: 'pending',
    processing_attempt_count: 0,
    processing_next_retry_at: null,
    processing_lock: false,
    locked_at: null,
  };
  const semantic: Fields = {
    semantic_status: 'pending',
    semantic_attempt_count: 0,
    semantic_next_retry_at: null,
  };
  if (stage === 'embedding') return { status: 'active', ...embedding };
  if (stage === 'processing') return { status: 'active', ...processing };
  if (stage === 'semantic') return { status: 'active', ...semantic };
  return {
    status: 'active',
    ...embedding,
    ...processing,
    ...semantic,
    attempt_count: 0,
    retry_classification: null,
    ingestion_time: now,
  };
}
