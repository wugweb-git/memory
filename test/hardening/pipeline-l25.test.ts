import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runL25Processing } from '../../src/jobs/memory-pipeline';
import { createFakeDb } from './fixtures/semantic-fake-db';

const SETTINGS = { semantic_enabled: true };

/** A packet that has finished L2 and waits for L2.5. */
async function packet(db: any, id: string, extra: Record<string, unknown> = {}) {
  return db.memoryPacket.create({
    data: {
      id,
      content: 'Acme renewal',
      processing_status: 'complete',
      semantic_status: 'pending',
      semantic_attempt_count: 0,
      semantic_next_retry_at: null,
      retry_classification: null,
      priority: 0,
      ingestion_time: new Date('2026-12-07T10:00:00Z'),
      status: 'active',
      test_run_id: 'PROD',
      ...extra,
    },
  });
}

/** An engine stub: returns the scripted result for each packet, and records every call. */
function engine(script: Record<string, any>) {
  const calls: Array<{ id: string; opts: any }> = [];
  const processSemantic = async (id: string, opts: any) => {
    calls.push({ id, opts });
    const r = script[id];
    if (r instanceof Error) throw r;
    return r;
  };
  return { processSemantic: processSemantic as any, calls };
}

const row = (db: any, id: string) => db.memoryPacket.findFirst({ where: { id } });

test('a complete L2.5 pass marks the packet complete', async () => {
  const db = createFakeDb();
  await packet(db, 'p1');
  const e = engine({ p1: { success: true, entityCount: 2, fallback: false, upgraded: true } });
  const out = await runL25Processing(20, Infinity, { db, settings: SETTINGS, processSemantic: e.processSemantic });
  assert.equal((await row(db, 'p1')).semantic_status, 'complete');
  assert.equal(out.completed, 1);
});

test('an empty packet is recorded as skipped and not retried', async () => {
  const db = createFakeDb();
  await packet(db, 'p2');
  const e = engine({ p2: { success: true, entityCount: 0, fallback: false, skipped: true, reason: 'empty_packet' } });
  await runL25Processing(20, Infinity, { db, settings: SETTINGS, processSemantic: e.processSemantic });
  const r = await row(db, 'p2');
  assert.equal(r.semantic_status, 'skipped');
  assert.equal(r.retry_classification, 'empty_packet');
});

test('a fallback pass is partial and records why it fell back', async () => {
  const db = createFakeDb();
  await packet(db, 'p3');
  const e = engine({ p3: { success: true, entityCount: 1, fallback: true, reason: 'llm_unavailable' } });
  await runL25Processing(20, Infinity, { db, settings: SETTINGS, processSemantic: e.processSemantic });
  const r = await row(db, 'p3');
  assert.equal(r.semantic_status, 'partial');
  assert.equal(r.retry_classification, 'llm_unavailable');
});

test('an unsuccessful pass (N13) stays pending and counts an attempt', async () => {
  const db = createFakeDb();
  await packet(db, 'p4');
  const e = engine({ p4: { success: false, entityCount: 0, fallback: false } });
  const out = await runL25Processing(20, Infinity, { db, settings: SETTINGS, processSemantic: e.processSemantic });
  const r = await row(db, 'p4');
  assert.equal(r.semantic_status, 'pending');
  assert.equal(r.semantic_attempt_count, 1);
  assert.equal(r.retry_classification, 'unsuccessful');
  assert.equal(out.failed, 1);
});

test('the upgrade pass replaces a partial packet when the model answers', async () => {
  const db = createFakeDb();
  await packet(db, 'u1', { semantic_status: 'partial', retry_classification: 'llm_error' });
  const e = engine({ u1: { success: true, entityCount: 2, fallback: false, reason: undefined, upgraded: true } });
  const out = await runL25Processing(20, Infinity, { db, settings: SETTINGS, processSemantic: e.processSemantic });
  assert.equal((await row(db, 'u1')).semantic_status, 'complete');
  assert.equal(out.upgraded, 1);
  assert.equal(e.calls[0].opts.allowFallback, false);
});

test('a budget skip during upgrade keeps the packet partial and stops the pass', async () => {
  const db = createFakeDb();
  await packet(db, 'u2', { semantic_status: 'partial', ingestion_time: new Date('2026-12-07T10:00:00Z') });
  await packet(db, 'u3', { semantic_status: 'partial', ingestion_time: new Date('2026-12-07T09:00:00Z') });
  const e = engine({
    u2: { success: true, entityCount: 0, fallback: true, reason: 'llm_unavailable', upgraded: false },
    u3: { success: true, entityCount: 0, fallback: true, reason: 'llm_unavailable', upgraded: false },
  });
  const out = await runL25Processing(20, Infinity, { db, settings: SETTINGS, processSemantic: e.processSemantic });
  const r = await row(db, 'u2');
  assert.equal(r.semantic_status, 'partial');
  assert.equal(r.retry_classification, 'llm_unavailable');
  assert.equal(out.upgraded, 0);
  assert.equal(e.calls.length, 1, 'the pass stops after the first budget skip');
});

test('semantic disabled runs nothing', async () => {
  const db = createFakeDb();
  await packet(db, 'd1');
  const e = engine({});
  const out = await runL25Processing(20, Infinity, { db, settings: { semantic_enabled: false }, processSemantic: e.processSemantic });
  assert.equal(out.skipped, 'semantic_disabled');
  assert.equal(e.calls.length, 0);
});
