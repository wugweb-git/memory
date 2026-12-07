import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.brain_POSTGRES_PRISMA_URL ||= 'postgresql://u:p@127.0.0.1:1/none?connect_timeout=1';

import { sourceEventTime, intakeRawFor } from '../../src/lib/blobLayer';

const synced = new Date('2026-12-07T03:00:00Z');

test('a feed item keeps its published time, not the sync time', () => {
  assert.equal(sourceEventTime({ published_at: '2026-12-06T18:58:00Z' }, synced), '2026-12-06T18:58:00.000Z');
  const raw = intakeRawFor({
    id: 'b1', source: 'github', source_id: 'u', type: 'github', created_at: synced, hash: 'h',
    raw_payload: { title: 'pushed', url: 'u', summary: 's', published_at: '2026-12-06T18:58:00Z' }, trace_json: {},
  });
  assert.equal(raw.event_time, '2026-12-06T18:58:00.000Z');
});

test('no usable date, a bad date, or a future date falls back to the buffer time', () => {
  assert.equal(sourceEventTime({}, synced), synced.toISOString());
  assert.equal(sourceEventTime(null, synced), synced.toISOString());
  assert.equal(sourceEventTime({ published_at: 'not a date' }, synced), synced.toISOString());
  assert.equal(sourceEventTime({ published_at: '2030-01-01T00:00:00Z' }, synced), synced.toISOString());
  assert.equal(sourceEventTime({ published_at: null, timestamp: '2026-12-05T10:00:00Z' }, synced), '2026-12-05T10:00:00.000Z');
});
