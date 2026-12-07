import { test } from 'node:test';
process.env.brain_POSTGRES_PRISMA_URL ||= 'postgresql://u:p@127.0.0.1:1/none?connect_timeout=1';
import assert from 'node:assert/strict';
import { bufferItemTitle } from '../../src/lib/text/item-title';

test('buffer title prefers a title field and strips HTML and entities', () => {
  assert.equal(bufferItemTitle({ feed_url: 'https://github.com/x.atom', title: 'Pushed to <b>main</b> &amp; tagged', url: 'https://x' }), 'Pushed to main & tagged');
});

test('buffer title falls back through text fields, then the URL', () => {
  assert.equal(bufferItemTitle({ text: '  call the   dentist  ' }), 'call the dentist');
  assert.equal(bufferItemTitle({ url: 'https://example.com/a' }), 'https://example.com/a');
});

test('buffer title is null when nothing is readable, and long text is capped', () => {
  assert.equal(bufferItemTitle({ description: '' }), null);
  assert.equal(bufferItemTitle(null), null);
  assert.equal(bufferItemTitle(42), null);
  const long = bufferItemTitle({ title: 'a'.repeat(200) }, 20)!;
  assert.equal(long.length, 20);
  assert.ok(long.endsWith('…'));
});

test('a plain string payload is its own title', () => {
  assert.equal(bufferItemTitle('# Upload test\n\nbody'), 'Upload test body');
});

test('self-test purge removes every packet from a self-test source', async () => {
  const { purgeSelfTestPackets } = await import('../../src/lib/memory/diagnostics');
  let where: any = null;
  const removed: string[] = [];
  const db = { memoryPacket: { findMany: async (args: any) => { where = args.where; return [{ id: 'a' }, { id: 'b' }]; } } };
  const n = await purgeSelfTestPackets(db, async (id) => { if (id === 'b') throw new Error('gone'); removed.push(id); });
  assert.equal(n, 1);
  assert.deepEqual(removed, ['a']);
  for (const s of ['test_runner', 'crypto_test', 'race_test', 'rag_race', 'update_sync']) assert.ok(where.source.in.includes(s), s);
});
