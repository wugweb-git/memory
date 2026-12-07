/**
 * Pure health rules: fallback share, self-test connectors and per-layer status.
 * No database access, so each rule can be tested directly.
 * `buildSystemHealth` loads the counts and passes them in.
 */
import { STALE_LOCK_MS } from '@/lib/memory/stage-retry';

export type LayerStatusCode = 'LOCKED' | 'DEGRADED' | 'BROKEN';
export interface LayerHealth {
  status: LayerStatusCode;
  /** One line, plain words. */
  reason: string;
}

/** The fallback rule looks only at this window. The old rule counted all time and never went down. */
export const FALLBACK_WINDOW_DAYS = 7;
/** Degraded when more than this share of the window's semantic objects fell back. */
export const FALLBACK_SHARE_DEGRADED_ABOVE = 0.2;
/** Below this many semantic objects in the window, the share is too noisy to judge. */
export const FALLBACK_MIN_SAMPLE = 10;

/** Fallback share over the last FALLBACK_WINDOW_DAYS, with the degraded decision. */
export function semanticFallbackRule(fallback7d: number, total7d: number): { share: number; sample: number; degraded: boolean } {
  const share = total7d > 0 ? fallback7d / total7d : 0;
  return {
    share: Number(share.toFixed(4)),
    sample: total7d,
    degraded: total7d >= FALLBACK_MIN_SAMPLE && share > FALLBACK_SHARE_DEGRADED_ABOVE,
  };
}

/** Sources the L1 self-test writes. Exported so the suite can remove its own packets. */
export const SELF_TEST_SOURCES = new Set([
  'test_runner',
  'race_test',
  'crypto_test',
  'rag_race',
  'update_sync',
  'delete_sync',
  'dedupe_test',
  'immutable_test',
  'loop_test',
]);

/** Connectors created by the self-test packets. They are not real sources, so they are hidden from integrations. */
export function isSelfTestSource(name: string): boolean {
  const key = name.toLowerCase().replace(/\s+/g, '_');
  return SELF_TEST_SOURCES.has(key) || /^test_/.test(key) || /_test$/.test(key) || /^race_/.test(key);
}

export interface LayerHealthInput {
  now: Date;
  /** Blob buffer usage, 0–100+, or null when the buffer could not be read. */
  bufferUsagePercent: number | null;
  /** Most recent last_sync across the real (non-self-test) sources, or null. */
  lastSourceSync: Date | null;
  memory: {
    total: number;
    embedded: number;
    not_embeddable: number;
    backlog: number;
    /** embedding_status = failed. */
    failed: number;
  };
  l2: {
    /** processing_status = processing and locked longer than STALE_LOCK_MS. */
    stuck: number;
    /** processing_status = failed. */
    failed: number;
  };
}

const pct = (n: number) => `${Math.round(n * 100)}%`;

function l0(i: LayerHealthInput): LayerHealth {
  if (i.bufferUsagePercent === null) {
    return { status: 'DEGRADED', reason: 'Buffer usage could not be read.' };
  }
  if (i.bufferUsagePercent >= 95) {
    return { status: 'BROKEN', reason: `Buffer is ${Math.round(i.bufferUsagePercent)}% full. New intake is blocked.` };
  }
  if (i.bufferUsagePercent >= 85) {
    return { status: 'DEGRADED', reason: `Buffer is ${Math.round(i.bufferUsagePercent)}% full.` };
  }
  if (!i.lastSourceSync) {
    return { status: 'DEGRADED', reason: 'No source has synced yet.' };
  }
  const days = Math.floor((i.now.getTime() - i.lastSourceSync.getTime()) / 86_400_000);
  if (days >= 7) {
    return { status: 'DEGRADED', reason: `Last source sync was ${days}d ago.` };
  }
  const hours = Math.floor((i.now.getTime() - i.lastSourceSync.getTime()) / 3_600_000);
  const sync = hours < 1 ? 'Last source sync just now' : hours < 24 ? `Last source sync ${hours}h ago` : `Last source sync ${days}d ago`;
  return { status: 'LOCKED', reason: `${sync}. Buffer ${Math.round(i.bufferUsagePercent)}% full.` };
}

function l1(i: LayerHealthInput): LayerHealth {
  const m = i.memory;
  // Packets the embedder can never handle are not a backlog, so they are left out of the denominator.
  const embeddable = Math.max(0, m.total - m.not_embeddable);
  const searchable = embeddable > 0 ? m.embedded / embeddable : 1;
  const failedShare = embeddable > 0 ? m.failed / embeddable : 0;
  const detail = `${m.embedded} of ${embeddable} embeddable packets searchable (${pct(searchable)}), ${m.backlog} waiting, ${m.failed} failed.`;
  if (failedShare > 0.1) {
    return { status: 'BROKEN', reason: `${m.failed} failed. ${detail}` };
  }
  if (m.failed > 0 || searchable < 0.9) {
    return { status: 'DEGRADED', reason: detail };
  }
  return { status: 'LOCKED', reason: detail };
}

function l2(i: LayerHealthInput): LayerHealth {
  const { stuck, failed } = i.l2;
  if (stuck >= 10) {
    return { status: 'BROKEN', reason: `${stuck} stuck for over ${STALE_LOCK_MS / 60_000} minutes, ${failed} failed.` };
  }
  if (stuck > 0 || failed > 0) {
    return { status: 'DEGRADED', reason: `${stuck} stuck for over ${STALE_LOCK_MS / 60_000} minutes, ${failed} failed.` };
  }
  return { status: 'LOCKED', reason: 'No stuck or failed rows.' };
}

/** L3 is judged by how recently a Decide run was logged; the console nudges after the same 7 days. */
export const L3_STALE_AFTER_DAYS = 7;

/**
 * L3 health from the last Decide run (M5 R13). Decision logs are written only by Decide, so the newest
 * row is the last run. The brain runs on demand, so no run is "Degraded" with a reason, not "Broken".
 */
export function l3FromLastDecide(lastDecideAt: Date | null, now: Date): LayerHealth {
  if (!lastDecideAt) return { status: 'DEGRADED', reason: 'No Decide run yet. Run one on the Decision engine page.' };
  const ms = Math.max(0, now.getTime() - lastDecideAt.getTime());
  const days = Math.floor(ms / 86_400_000);
  const hours = Math.floor(ms / 3_600_000);
  const when = hours < 1 ? 'just now' : hours < 24 ? `${hours}h ago` : `${days}d ago`;
  if (days >= L3_STALE_AFTER_DAYS) return { status: 'DEGRADED', reason: `Last Decide run ${when}.` };
  return { status: 'LOCKED', reason: `Last Decide run ${when}.` };
}

/** Each layer's own status and reason. A layer's status does not depend on the others. */
export function layerHealth(i: LayerHealthInput): { L0: LayerHealth; L1: LayerHealth; L2: LayerHealth } {
  return { L0: l0(i), L1: l1(i), L2: l2(i) };
}
