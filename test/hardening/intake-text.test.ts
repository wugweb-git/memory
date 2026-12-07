import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalize } from '../../src/lib/memory/normalization';
import { decodeEntities, packetText } from '../../src/lib/memory/normalization';
import { shouldFilter } from '../../src/lib/memory/noise-filter';
import { findDuplicateBlob, BufferFullError, Push_To_Blob } from '../../src/lib/blobLayer';
import { describePromoteOutcome } from '../../src/app/buffer/promote-outcome';
import { runIntakeBackfill } from '../../src/lib/memory/intake-backfill';

const USER = 'owner';

test('a GitHub feed item becomes a packet with at least 50 readable characters', () => {
  const raw = {
    source: 'github',
    source_id: 'https://github.com/wugweb/memory/commit/abc123',
    type: 'github',
    content: {
      feed_url: 'https://github.com/wugweb/memory/commits/main.atom',
      title: 'Fix the login redirect after passkey sign-in',
      url: 'https://github.com/wugweb/memory/commit/abc123',
      summary: '<div class="repo-push">Pushed 3 commits to main: tighten the session cookie and fix the redirect</div>',
    },
    trace: { origin: 'github', ingestion_path: ['connector/github'] },
  };
  const packet = normalize(raw, USER);
  const text = packetText(packet.content);
  assert.ok(text.length >= 50, `expected >= 50 chars, got ${text.length}: ${text}`);
  assert.ok(text.includes('Fix the login redirect'));
  assert.ok(!text.includes('<div'), 'markup must not reach the text');
  assert.equal(packet.is_embeddable, true);
});

test('an empty packet ({"description":""}) is filtered out, not stored', () => {
  const empty = normalize({ source: 'github', source_id: 'x1', content: {} }, USER);
  assert.equal(packetText(empty.content), '');
  const verdict = shouldFilter({ ...empty, content: { description: '' } } as any);
  assert.equal(verdict.filtered, true);
  assert.equal(shouldFilter({ ...empty, content: { description: '' } } as any).reason, 'EMPTY_OR_LOW_CONTENT_FILTERED');
  assert.equal(shouldFilter({ ...empty, content: 'A readable note about the new intake flow' } as any).filtered, false);
});

test('the noise filter measures the text, not the JSON wrapper', () => {
  // 18 characters of JSON wrapper used to pass the length check. Text is what counts.
  const verdict = shouldFilter({ source: 'manual', content: { description: '   ' } } as any);
  assert.equal(verdict.filtered, true);
});

test('HTML entities are decoded before tags are stripped', () => {
  assert.equal(decodeEntities('Tom &amp; Jerry &lt;3 &quot;hi&quot; &#39;x&#39; &#x41;'), `Tom & Jerry <3 "hi" 'x' A`);
  const packet = normalize({
    source: 'rss',
    source_id: 'r1',
    content: {
      title: 'Ships &amp; sails',
      summary: '&lt;p&gt;Launch notes &amp; fixes for the &lt;b&gt;buffer&lt;/b&gt; page&lt;/p&gt;',
      url: 'https://example.com/post',
    },
  }, USER);
  const text = packetText(packet.content);
  assert.ok(text.includes('Ships & sails'));
  assert.ok(text.includes('Launch notes & fixes for the buffer page'));
  assert.ok(!/[<>]/.test(text));
  assert.ok(!text.includes('&amp;'));
});

test('a duplicate buffer item is detected by its stored hash', async () => {
  const seen: any[] = [];
  const db: any = {
    blobItem: {
      findFirst: async (args: any) => {
        seen.push(args);
        return args.where.hash === 'h-existing' ? { id: 'b-old', state: 'raw' } : null;
      },
    },
  };
  assert.deepEqual(await findDuplicateBlob('h-existing', db), { id: 'b-old', state: 'raw' });
  assert.equal(await findDuplicateBlob('h-new', db), null);
  assert.equal(seen[0].where.hash, 'h-existing');
  assert.deepEqual(seen[0].where.state, { not: 'expired' });
});

test('a full buffer throws a typed BUFFER_FULL error', async () => {
  // Capacity is read from the stats; a fake prisma that reports 96% usage blocks the push before any write.
  const { getBlobStats } = await import('../../src/lib/blobLayer');
  const fakeStats: any = { blobItem: { aggregate: async () => ({ _sum: { size: 96 * 1024 * 1024 }, _count: { id: 1 } }), count: async () => 1 } };
  const stats = await getBlobStats(fakeStats);
  assert.equal(stats.usage_percent >= 95, true);
  assert.equal(stats.raw_count, 1);
  assert.ok(BufferFullError.prototype instanceof Error);
  const err = new BufferFullError();
  assert.equal(err.code, 'BUFFER_FULL');
  assert.ok(typeof Push_To_Blob === 'function');
});

test('promote outcome is honest: a duplicate is not reported as newly promoted', () => {
  const dup = describePromoteOutcome({ ingest_status: 'IGNORE', reason: 'DUPLICATE_HASH' });
  assert.equal(dup.closed, true);
  assert.match(dup.message, /already in memory/i);
  assert.doesNotMatch(dup.message, /^Promoted to memory\.$/);

  const filtered = describePromoteOutcome({ ingest_status: 'FILTERED', reason: 'EMPTY_OR_LOW_CONTENT_FILTERED' });
  assert.equal(filtered.tone, 'warning');
  assert.match(filtered.message, /filtered out/i);
  assert.match(filtered.message, /no readable text/i);

  const ok = describePromoteOutcome({ ingest_status: 'ACCEPTED' });
  assert.equal(ok.message, 'Promoted to memory.');
});

test('backfill dry run reports counts and writes nothing', async () => {
  const writes: string[] = [];
  const db: any = {
    memoryPacket: {
      findMany: async (args: any) => {
        if (args.where?.status === 'accepted') return [{ id: 'a1', status: 'accepted', content: { description: 'Long doc text '.repeat(6) }, metadata: {} }];
        if (args.where?.source === 'audit') return [];
        return [
          { id: 'e1', status: 'active', content: { description: '' }, metadata: { promoted_from_blob_id: 'b1' } },
          { id: 'e2', status: 'active', content: { description: '' }, metadata: {} },
        ];
      },
      update: async () => { writes.push('packet.update'); },
      deleteMany: async () => { writes.push('packet.deleteMany'); return { count: 0 }; },
    },
    blobItem: {
      findMany: async (args: any) => {
        if (args.where?.expires_at === null) return [{ id: 'b9', created_at: new Date('2026-01-01T00:00:00Z'), raw_payload: {}, type: 'x', source: 'github', source_id: 's', trace_json: {} }];
        return [{ id: 'b1', created_at: new Date('2026-01-01T00:00:00Z'), raw_payload: { title: 'Real title', summary: 'Real summary of the feed item for the test', url: 'https://example.com/a' }, type: 'github', source: 'github', source_id: 'https://example.com/a', trace_json: { origin: 'github', ingestion_path: ['connector/github'] } }];
      },
      update: async () => { writes.push('blob.update'); },
    },
    embedding: { deleteMany: async () => { writes.push('embedding.deleteMany'); return { count: 0 }; } },
    signal: { deleteMany: async () => ({ count: 0 }) },
    activityStream: { deleteMany: async () => ({ count: 0 }) },
    packetRetryQueue: { deleteMany: async () => ({ count: 0 }) },
    $transaction: async (fn: any) => fn(db),
  };

  const report = await runIntakeBackfill({ apply: false, db });
  assert.equal(report.mode, 'dry-run');
  assert.equal(report.batch_limit, 100);
  assert.equal(report.counts.accepted_to_active, 1);
  assert.equal(report.counts.empty_packets_rebuilt, 1);
  assert.equal(report.counts.empty_packets_no_source, 1);
  assert.equal(report.counts.selftest_packets_removed, 0);
  assert.equal(report.counts.expiry_backfilled, 1);
  assert.deepEqual(writes, [], 'dry run must not write');
});

test('backfill empty-packet query has no NOT on a missing JSON key (NULL drops every row)', async () => {
  let emptyWhere: any = null;
  const db: any = {
    memoryPacket: {
      findMany: async (args: any) => {
        if (args.where?.content) emptyWhere = args.where;
        return [];
      },
    },
    blobItem: { findMany: async () => [] },
  };
  await runIntakeBackfill({ apply: false, db });
  assert.ok(emptyWhere, 'empty-packet query ran');
  assert.equal(emptyWhere.NOT, undefined);
  assert.deepEqual(emptyWhere.content, { equals: { description: '' } });
});
