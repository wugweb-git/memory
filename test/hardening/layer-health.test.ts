import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  semanticFallbackRule,
  isSelfTestSource,
  layerHealth,
  FALLBACK_MIN_SAMPLE,
  type LayerHealthInput,
} from '../../src/lib/health/layers';

const NOW = new Date('2026-12-07T12:00:00Z');
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000);
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000);

function input(overrides: Partial<LayerHealthInput> = {}): LayerHealthInput {
  return {
    now: NOW,
    bufferUsagePercent: 20,
    lastSourceSync: hoursAgo(2),
    memory: { total: 100, embedded: 100, not_embeddable: 0, backlog: 0, failed: 0 },
    l2: { stuck: 0, failed: 0 },
    ...overrides,
  };
}

// ── Fallback share over the last 7 days ─────────────────────────────
test('fallback rule: no semantic objects in the window is not degraded', () => {
  const r = semanticFallbackRule(0, 0);
  assert.equal(r.degraded, false);
  assert.equal(r.share, 0);
});

test('fallback rule: a huge all-time count with a clean 7-day window is not degraded', () => {
  // The live bug: 698 all-time fallbacks made the status DEGRADED forever.
  // Only the 7-day window matters, so 0 of 40 recent objects is healthy.
  const r = semanticFallbackRule(0, 40);
  assert.equal(r.degraded, false);
  assert.equal(r.share, 0);
});

test('fallback rule: below the minimum sample is never degraded', () => {
  const r = semanticFallbackRule(FALLBACK_MIN_SAMPLE - 1, FALLBACK_MIN_SAMPLE - 1);
  assert.equal(r.degraded, false);
});

test('fallback rule: a 10% share stays healthy', () => {
  const r = semanticFallbackRule(5, 50);
  assert.equal(r.degraded, false);
  assert.equal(r.share, 0.1);
});

test('fallback rule: a 30% share over 7 days is degraded', () => {
  const r = semanticFallbackRule(15, 50);
  assert.equal(r.degraded, true);
  assert.equal(r.share, 0.3);
});

// ── Self-test connectors are not integrations ───────────────────────
test('self-test sources are recognised', () => {
  for (const name of ['test_runner', 'race_test', 'crypto_test', 'rag_race', 'update_sync', 'delete_sync', 'dedupe_test', 'immutable_test', 'loop_test']) {
    assert.equal(isSelfTestSource(name), true, name);
  }
});

test('real connectors are kept', () => {
  for (const name of ['github', 'linkedin', 'my_notes', 'youtube', 'feeds_test_site_archive']) {
    assert.equal(isSelfTestSource(name), false, name);
  }
});

// ── Per-layer statuses and reasons ──────────────────────────────────
test('L0 is LOCKED with a sync time and buffer reason when healthy', () => {
  const l0 = layerHealth(input()).L0;
  assert.equal(l0.status, 'LOCKED');
  assert.match(l0.reason, /2h ago/);
  assert.match(l0.reason, /20%/);
});

test('L0 is BROKEN when the buffer is at the hard limit', () => {
  const l0 = layerHealth(input({ bufferUsagePercent: 96 })).L0;
  assert.equal(l0.status, 'BROKEN');
  assert.match(l0.reason, /full/i);
});

test('L0 is DEGRADED when the buffer is nearly full', () => {
  assert.equal(layerHealth(input({ bufferUsagePercent: 88 })).L0.status, 'DEGRADED');
});

test('L0 is DEGRADED when no source has ever synced', () => {
  const l0 = layerHealth(input({ lastSourceSync: null })).L0;
  assert.equal(l0.status, 'DEGRADED');
  assert.match(l0.reason, /no source/i);
});

test('L0 is DEGRADED when the last sync is older than 7 days', () => {
  const l0 = layerHealth(input({ lastSourceSync: daysAgo(12) })).L0;
  assert.equal(l0.status, 'DEGRADED');
  assert.match(l0.reason, /12d ago/);
});

test('L1 is DEGRADED with the live shape: 29 of 41 embeddable packets searchable', () => {
  // Live 2026-12-07: 713 packets, 672 not embeddable (the empty-description bug).
  const l1 = layerHealth(input({ memory: { total: 713, embedded: 29, not_embeddable: 672, backlog: 12, failed: 0 } })).L1;
  assert.equal(l1.status, 'DEGRADED');
  assert.match(l1.reason, /29 of 41/);
  assert.match(l1.reason, /71%/);
});

test('L1 is LOCKED when every embeddable packet is searchable', () => {
  assert.equal(layerHealth(input()).L1.status, 'LOCKED');
});

test('L1 is BROKEN when more than 10% of embeddable packets failed', () => {
  const l1 = layerHealth(input({ memory: { total: 100, embedded: 60, not_embeddable: 0, backlog: 0, failed: 30 } })).L1;
  assert.equal(l1.status, 'BROKEN');
  assert.match(l1.reason, /30 failed/);
});

test('L1 is DEGRADED when a few packets failed', () => {
  assert.equal(layerHealth(input({ memory: { total: 100, embedded: 99, not_embeddable: 0, backlog: 0, failed: 1 } })).L1.status, 'DEGRADED');
});

test('L2 is LOCKED with no stuck or failed rows', () => {
  const l2 = layerHealth(input()).L2;
  assert.equal(l2.status, 'LOCKED');
  assert.match(l2.reason, /no stuck or failed/i);
});

test('L2 is DEGRADED with stuck or failed rows', () => {
  const l2 = layerHealth(input({ l2: { stuck: 3, failed: 0 } })).L2;
  assert.equal(l2.status, 'DEGRADED');
  assert.match(l2.reason, /3 stuck/);
});

test('L2 is BROKEN when 10 or more rows are stuck', () => {
  assert.equal(layerHealth(input({ l2: { stuck: 12, failed: 0 } })).L2.status, 'BROKEN');
});

test('each layer carries its own status: L0 can be BROKEN while L2 is LOCKED', () => {
  const r = layerHealth(input({ bufferUsagePercent: 99 }));
  assert.equal(r.L0.status, 'BROKEN');
  assert.equal(r.L2.status, 'LOCKED');
});

test('L0 is DEGRADED when the buffer usage cannot be read', () => {
  const l0 = layerHealth(input({ bufferUsagePercent: null })).L0;
  assert.equal(l0.status, 'DEGRADED');
  assert.match(l0.reason, /could not be read/);
});

test('L3 is judged by the last Decide run (M5 R13)', async () => {
  const { l3FromLastDecide } = await import('../../src/lib/health/layers');
  const now = new Date('2026-12-07T12:00:00Z');
  const none = l3FromLastDecide(null, now);
  assert.equal(none.status, 'DEGRADED');
  assert.match(none.reason, /No Decide run yet/);
  const recent = l3FromLastDecide(new Date('2026-12-07T09:00:00Z'), now);
  assert.equal(recent.status, 'LOCKED');
  assert.equal(recent.reason, 'Last Decide run 3h ago.');
  assert.equal(l3FromLastDecide(new Date('2026-12-07T11:59:00Z'), now).reason, 'Last Decide run just now.');
  const stale = l3FromLastDecide(new Date('2026-11-28T12:00:00Z'), now);
  assert.equal(stale.status, 'DEGRADED');
  assert.equal(stale.reason, 'Last Decide run 9d ago.');
});
