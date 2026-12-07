import { test } from 'node:test';
import assert from 'node:assert/strict';
import { embedBatchSize, embedOutcome } from '../../src/jobs/memory-pipeline';

test('only an embedded status counts as embedded; a packet put back to pending is deferred', () => {
  assert.equal(embedOutcome('embedded'), 'embedded');
  assert.equal(embedOutcome('failed'), 'failed');
  // A transient provider error (for example a 429 daily quota) leaves the packet pending.
  assert.equal(embedOutcome('pending'), 'deferred');
  assert.equal(embedOutcome('processing'), 'deferred');
  assert.equal(embedOutcome(null), 'deferred');
});

test('embed batch size defaults to 24, honours EMBED_BATCH_SIZE and caps at 100', () => {
  assert.equal(embedBatchSize({} as NodeJS.ProcessEnv), 24);
  assert.equal(embedBatchSize({ EMBED_BATCH_SIZE: '10' } as NodeJS.ProcessEnv), 10);
  assert.equal(embedBatchSize({ EMBED_BATCH_SIZE: '500' } as NodeJS.ProcessEnv), 100);
  assert.equal(embedBatchSize({ EMBED_BATCH_SIZE: 'x' } as NodeJS.ProcessEnv), 24);
});
