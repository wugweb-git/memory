import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyPipelineError,
  staleStagePlan,
  replayResetData,
  stageNextRetryAt,
  STALE_LOCK_MS,
} from '../../src/lib/memory/stage-retry';

const NOW = new Date('2026-12-07T12:00:00Z');

// ── Error classes ───────────────────────────────────────────────────
test('a 401 or a bad key is permanent', () => {
  assert.equal(classifyPipelineError(new Error('OpenRouter 401 Unauthorized')).kind, 'permanent');
  assert.equal(classifyPipelineError(new Error('Invalid API key provided')).kind, 'permanent');
  assert.equal(classifyPipelineError(new Error('api key missing for provider')).kind, 'permanent');
});

test('a deadline is retryable', () => {
  const r = classifyPipelineError(new Error('DEADLINE: semantic 123 exceeded the pipeline budget'));
  assert.equal(r.kind, 'retryable');
  assert.equal(r.classification, 'deadline');
});

test('a 429 or quota error is retryable as llm_unavailable', () => {
  const r = classifyPipelineError(new Error('429 Too Many Requests: quota exceeded'));
  assert.equal(r.kind, 'retryable');
  assert.equal(r.classification, 'llm_unavailable');
});

test('network, timeout and 5xx errors are retryable as transient', () => {
  for (const msg of ['socket hang up', 'request timed out', 'connect ECONNRESET', 'fetch failed', 'upstream 503']) {
    const r = classifyPipelineError(new Error(msg));
    assert.equal(r.kind, 'retryable', msg);
    assert.equal(r.classification, 'transient', msg);
  }
});

test('gated, low-signal and moderated packets are permanent', () => {
  for (const msg of ['GATED: ai_probability 0.9', 'LOW_SIGNAL: too short', 'CONTENT_MODERATED: flagged']) {
    assert.equal(classifyPipelineError(new Error(msg)).kind, 'permanent', msg);
  }
});

test('an unknown error stays permanent (existing default)', () => {
  assert.equal(classifyPipelineError(new Error('something odd')).kind, 'permanent');
  assert.equal(classifyPipelineError(undefined).kind, 'permanent');
});

test('a 401 wins over a deadline-looking message', () => {
  assert.equal(classifyPipelineError(new Error('401 Unauthorized after timeout')).kind, 'permanent');
});

// ── Backoff ─────────────────────────────────────────────────────────
test('backoff grows per attempt and caps at 2 hours', () => {
  const at = (n: number) => stageNextRetryAt(n, NOW).getTime() - NOW.getTime();
  assert.equal(at(1), 1 * 60_000);
  assert.equal(at(2), 5 * 60_000);
  assert.equal(at(3), 30 * 60_000);
  assert.equal(at(4), 120 * 60_000);
  assert.equal(at(9), 120 * 60_000);
});

// ── Stale-lock reset for L2 and L2.5 ────────────────────────────────
test('stale threshold is 10 minutes', () => {
  assert.equal(STALE_LOCK_MS, 10 * 60_000);
});

test('L2 stale plan looks only at processing rows locked before the threshold', () => {
  const plan = staleStagePlan('processing', NOW);
  assert.equal(plan.lockedBefore.getTime(), NOW.getTime() - 10 * 60_000);
  assert.equal((plan.requeue.where as any).processing_status, 'processing');
  assert.deepEqual((plan.requeue.where as any).locked_at, { lt: plan.lockedBefore });
});

test('L2 stale rows go back to pending and record stale_lock', () => {
  const data = staleStagePlan('processing', NOW).requeue.data as any;
  assert.equal(data.processing_status, 'pending');
  assert.equal(data.retry_classification, 'stale_lock');
  assert.deepEqual(data.processing_attempt_count, { increment: 1 });
  assert.equal(data.last_retried_at.getTime(), NOW.getTime());
});

test('L2.5 stale plan targets semantic_status and its own counter', () => {
  const plan = staleStagePlan('semantic', NOW);
  assert.equal((plan.requeue.where as any).semantic_status, 'processing');
  const data = plan.requeue.data as any;
  assert.equal(data.semantic_status, 'pending');
  assert.deepEqual(data.semantic_attempt_count, { increment: 1 });
  assert.equal(data.retry_classification, 'stale_lock');
});

test('stale rows that used up their attempts become failed, not pending', () => {
  const plan = staleStagePlan('processing', NOW, 3);
  assert.equal((plan.exhaust.data as any).processing_status, 'failed');
  assert.deepEqual((plan.exhaust.where as any).processing_attempt_count, { gte: 2 });
  assert.deepEqual((plan.requeue.where as any).processing_attempt_count, { lt: 2 });
});

// ── Replay resets the right stage ───────────────────────────────────
test('replay of one stage resets only that stage', () => {
  const data = replayResetData('semantic', NOW) as any;
  assert.equal(data.semantic_status, 'pending');
  assert.equal(data.semantic_attempt_count, 0);
  assert.equal(data.semantic_next_retry_at, null);
  assert.equal('embedding_status' in data, false);
  assert.equal('processing_status' in data, false);
});

test('replay of the embedding stage resets its own counter and keeps the packet active', () => {
  const data = replayResetData('embedding', NOW) as any;
  assert.equal(data.embedding_status, 'pending');
  assert.equal(data.embedding_attempt_count, 0);
  assert.equal(data.embedding_next_retry_at, null);
  assert.equal(data.is_embeddable, true);
  assert.equal(data.status, 'active');
  assert.equal('semantic_status' in data, false);
});

test('replay of all stages resets every stage counter', () => {
  const data = replayResetData('all', NOW) as any;
  assert.equal(data.embedding_attempt_count, 0);
  assert.equal(data.processing_attempt_count, 0);
  assert.equal(data.semantic_attempt_count, 0);
  assert.equal(data.processing_status, 'pending');
  assert.equal(data.processing_lock, false);
  assert.equal(data.locked_at, null);
});
