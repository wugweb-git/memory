import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ACTIVE_PACKET_STATUS,
  isRetrievablePacket,
  applyMinMatchScore,
  buildChatContext,
  chatMinMatchScore,
  searchUnavailableContextText,
  SEARCH_UNAVAILABLE_MESSAGE,
  toSearchHits,
} from '../../src/lib/memory/visibility.ts';
import { deletePacketCascade, sweepOrphanedPacketRows } from '../../src/lib/memory/delete.ts';
import {
  VISITOR_ASK_KEY,
  evaluateAskForRole,
  visitorAskShare,
  askSplit,
} from '../../src/lib/cost/visitor-share.ts';
import { recordJobUsage, summarizeUsage, type DayUsage, type UsageStore } from '../../src/lib/cost/tracking.ts';
import { storageSummary, storageCapBytes } from '../../src/lib/stats/storage.ts';
import { priorityRank, sortByPriority } from '../../src/lib/memory/priority.ts';

const ROOT = join(import.meta.dirname, '../..');
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');

/** Minimal in-memory stand-in for the Prisma calls the delete cascade makes. */
function fakeDb(opts: { packetExists?: boolean } = {}) {
  const calls: string[] = [];
  const counter = (name: string, n = 1) => ({
    deleteMany: async (args: any) => {
      calls.push(`${name}.deleteMany:${JSON.stringify(args.where)}`);
      return { count: n };
    },
  });
  const db: any = {
    embedding: counter('embedding', 3),
    signal: counter('signal', 2),
    activityStream: counter('activityStream', 4),
    packetRetryQueue: counter('packetRetryQueue', 0),
    document: counter('document', 0),
    semanticObject: counter('semanticObject', 1),
    memoryPacket: {
      deleteMany: async (args: any) => {
        calls.push(`memoryPacket.deleteMany:${JSON.stringify(args.where)}`);
        return { count: opts.packetExists === false ? 0 : 1 };
      },
    },
    $transaction: async (fn: (tx: any) => Promise<unknown>) => fn(db),
    $executeRaw: async (strings: TemplateStringsArray) => {
      calls.push(`raw:${strings.join('?').replace(/\s+/g, ' ').trim()}`);
      return 0;
    },
  };
  return { db, calls };
}

describe('deleted packets never reach retrieval', () => {
  it('only active packets are retrievable', () => {
    assert.equal(ACTIVE_PACKET_STATUS, 'active');
    assert.equal(isRetrievablePacket({ status: 'active' }), true);
    assert.equal(isRetrievablePacket({ status: 'archived' }), false);
    assert.equal(isRetrievablePacket({ status: 'failed' }), false);
  });

  it('retrieve SQL joins only active packets (constant, parameterised fragment)', () => {
    const src = read('src/lib/memory/rag.ts');
    assert.match(src, /SELECT id FROM memory_packets WHERE status = \$\{ACTIVE_PACKET_STATUS\}/);
    assert.doesNotMatch(src, /\$queryRawUnsafe|\$executeRawUnsafe/);
  });

  it('delete removes vectors, signals, activity and retry rows with the packet', async () => {
    const { db, calls } = fakeDb();
    const result = await deletePacketCascade(db, 'pkt-1');
    assert.equal(result.deleted, true);
    assert.equal(result.removed.embedding, 3);
    assert.equal(result.removed.signal, 2);
    assert.equal(result.removed.activityStream, 4);
    for (const name of ['embedding', 'signal', 'activityStream', 'packetRetryQueue', 'document', 'semanticObject']) {
      assert.ok(calls.some((c) => c.startsWith(`${name}.deleteMany:{"packet_id":"pkt-1"}`)), `${name} cleaned`);
    }
    // The packet row goes last, after its children.
    assert.match(calls[calls.length - 1], /^memoryPacket\.deleteMany/);
  });

  it('delete of a missing packet reports deleted=false and removes nothing else as success', async () => {
    const { db } = fakeDb({ packetExists: false });
    const result = await deletePacketCascade(db, 'missing');
    assert.equal(result.deleted, false);
  });

  it('orphan clean-up sweeps child rows whose packet is gone, in every packet-keyed table', async () => {
    const { db, calls } = fakeDb();
    const swept = await sweepOrphanedPacketRows(db);
    const joined = calls.join('\n');
    for (const table of ['embeddings', 'signals', 'activity_stream', 'documents', 'packet_retry_queue', 'semantic_objects']) {
      assert.match(joined, new RegExp(`DELETE FROM ${table} WHERE packet_id NOT IN \\(SELECT id FROM memory_packets\\)`));
    }
    assert.equal(typeof swept.total, 'number');
  });

  it('the delete route uses the cascade and the orphan sweep', () => {
    const src = read('src/app/api/memory/packet/action/route.ts');
    assert.match(src, /deletePacketCascade\(/);
    assert.match(src, /sweepOrphanedPacketRows\(/);
    assert.doesNotMatch(src, /error\.message/);
  });
});

describe('search results carry the packet text', () => {
  it('maps retrieval packets to hits with text, raw score and weighted score', () => {
    const hits = toSearchHits([
      { packet_id: 'p1', context: ['first chunk', 'second chunk'], score: 0.62, rank_score: 0.66, source: 'notes', timestamp: '2026-01-01T00:00:00Z' },
    ] as any);
    assert.deepEqual(hits, [
      { packet_id: 'p1', chunk: 'first chunk\n\nsecond chunk', score: 0.66, raw_score: 0.62, source: 'notes', timestamp: '2026-01-01T00:00:00Z' },
    ]);
  });

  it('the retrieve route returns the mapped hits', () => {
    assert.match(read('src/app/api/memory/retrieve/route.ts'), /toSearchHits\(/);
  });
});

describe('chat context uses a minimum match score', () => {
  const packets = [
    { packet_id: 'a', context: ['strong match'], score: 0.8, rank_score: 0.8, source: 's', timestamp: '' },
    { packet_id: 'b', context: ['weak match'], score: 0.05, rank_score: 0.05, source: 's', timestamp: '' },
  ] as any[];

  it('keeps only packets at or above the minimum', () => {
    assert.deepEqual(applyMinMatchScore(packets, 0.3).map((p) => p.packet_id), ['a']);
  });

  it('below the minimum score, no context is returned', () => {
    const none = buildChatContext(packets.slice(1), 0.3);
    assert.equal(none.context, '');
    assert.equal(none.kept.length, 0);
  });

  it('uses the raw cosine score, not the recency-boosted rank score', () => {
    const boosted = [{ packet_id: 'c', context: ['x'], score: 0.1, rank_score: 0.9, source: 's', timestamp: '' }] as any[];
    assert.equal(buildChatContext(boosted, 0.3).context, '');
  });

  it('builds context text from the kept packets', () => {
    const ctx = buildChatContext(packets, 0.3);
    assert.equal(ctx.context, 'strong match');
    assert.equal(ctx.kept.length, 1);
  });

  it('minimum is configurable and defaults above zero', () => {
    assert.ok(chatMinMatchScore({} as any) > 0);
    assert.equal(chatMinMatchScore({ CHAT_MIN_MATCH_SCORE: '0.5' } as any), 0.5);
    assert.equal(chatMinMatchScore({ CHAT_MIN_MATCH_SCORE: 'abc' } as any), chatMinMatchScore({} as any));
  });

  it('a failed search says "Search unavailable", never "no public notes"', () => {
    assert.equal(SEARCH_UNAVAILABLE_MESSAGE, 'Search unavailable');
    const text = searchUnavailableContextText();
    assert.match(text, /Search unavailable/);
    assert.doesNotMatch(text, /No public notes/);
  });

  it('chat route uses the shared context builder and the failure text', () => {
    const src = read('src/app/api/chat/route.ts');
    assert.match(src, /buildChatContext\(/);
    assert.match(src, /searchUnavailableContextText\(\)/);
    assert.match(src, /retrieve\(question, chatRetrievalFilters\(admin\)\)/);
  });
});

describe('visitor budget share', () => {
  const env = { DAILY_BUDGET_ASK: '25' } as any;
  const day = (ask: number, visitor = 0): DayUsage => ({
    ask: { requests: ask, ok: ask, failed: 0, byModel: {} },
    ...(visitor ? { [VISITOR_ASK_KEY]: { requests: visitor, ok: visitor, failed: 0, byModel: {} } } : {}),
  });

  it('splits the ask budget between visitors and the owner', () => {
    assert.equal(visitorAskShare({} as any), 0.4);
    assert.deepEqual(askSplit(25, 0.4), { visitor: 10, owner: 15 });
    assert.deepEqual(askSplit(25, 0), { visitor: 0, owner: 25 });
    assert.equal(visitorAskShare({ VISITOR_ASK_SHARE: '7' } as any), 1);
  });

  it('visitors are stopped at their own share even when the total has room', () => {
    const d = evaluateAskForRole(day(10, 10), 'visitor', env);
    assert.equal(d.allowed, false);
    assert.equal(d.reason, 'visitor_share');
  });

  it('visitors cannot use up the owner\'s reserved part of the budget', () => {
    // 9 visitor requests used, owner has used none: a 10th visitor would eat into the owner's 15.
    assert.equal(evaluateAskForRole(day(9, 9), 'visitor', env).allowed, true);
    const squeezed = evaluateAskForRole(day(10, 10), 'visitor', env);
    assert.equal(squeezed.allowed, false);
  });

  it('the owner keeps their full share while visitors are blocked', () => {
    const d = evaluateAskForRole(day(10, 10), 'owner', env);
    assert.equal(d.allowed, true);
    assert.equal(evaluateAskForRole(day(25, 10), 'owner', env).allowed, false);
  });

  it('visitor usage is not double counted in the daily total', () => {
    const s = summarizeUsage(day(10, 10), 50);
    assert.equal(s.used, 10);
  });

  it('recording visitor attempts also writes the visitor bucket', async () => {
    const rows = new Map<string, DayUsage>();
    const store: UsageStore = {
      async load(key) { return rows.get(key) ?? {}; },
      async record(key, job, attempts) {
        const cur = rows.get(key) ?? {};
        const j = cur[job as 'ask'] ?? { requests: 0, ok: 0, failed: 0, byModel: {} };
        rows.set(key, { ...cur, [job]: { ...j, requests: j.requests + attempts.length } });
      },
    };
    const now = new Date('2026-12-07T12:00:00Z');
    await recordJobUsage('ask', [{ model: 'm', ok: true }], store, now, { visitor: true });
    const today = [...rows.values()][0];
    assert.equal(today.ask?.requests, 1);
    assert.equal(today[VISITOR_ASK_KEY]?.requests, 1);
  });

  it('the chat route enforces the role-aware budget', () => {
    const src = read('src/app/api/chat/route.ts');
    assert.match(src, /checkAskBudget\(admin \? 'owner' : 'visitor'\)/);
    assert.match(src, /visitor: !admin/);
  });
});

describe('storage monitor', () => {
  it('reports usage against the cap with warning and lock thresholds', () => {
    const cap = 1000;
    const ok = storageSummary(500, cap);
    assert.equal(ok.usage_percent, 50);
    assert.equal(ok.ingestion_restricted, false);
    assert.equal(ok.ingestion_blocked, false);
    assert.deepEqual(ok.alerts, []);

    const warn = storageSummary(860, cap);
    assert.equal(warn.ingestion_restricted, true);
    assert.equal(warn.ingestion_blocked, false);
    assert.deepEqual(warn.alerts.map((a) => a.threshold), [85]);

    const locked = storageSummary(980, cap);
    assert.equal(locked.ingestion_blocked, true);
    assert.deepEqual(locked.alerts.map((a) => a.threshold), [85, 95]);
  });

  it('never reports negative remaining or more than 100 percent', () => {
    const over = storageSummary(5000, 1000);
    assert.equal(over.remaining_bytes, 0);
    assert.equal(over.usage_percent, 100);
  });

  it('cap comes from env with a 250 MB default', () => {
    assert.equal(storageCapBytes({} as any), 250 * 1024 * 1024);
    assert.equal(storageCapBytes({ MEMORY_STORAGE_CAP_BYTES: '1000' } as any), 1000);
  });

  it('the monitor route no longer serialises every packet to measure storage', () => {
    const src = read('src/app/api/memory/monitor/route.ts');
    assert.doesNotMatch(src, /JSON\.stringify\(p\.content\)/);
    assert.match(src, /storageSummary\(/);
  });
});

describe('numeric priority sort', () => {
  it('ranks critical above high above medium above low, unknown as medium', () => {
    assert.ok(priorityRank('critical') > priorityRank('high'));
    assert.ok(priorityRank('high') > priorityRank('medium'));
    assert.ok(priorityRank('medium') > priorityRank('low'));
    assert.equal(priorityRank('weird'), priorityRank('medium'));
    assert.equal(priorityRank(undefined), priorityRank('medium'));
  });

  it('sorts by rank, not alphabetically', () => {
    const items = [
      { id: 'a', priority: 'low', t: 1 },
      { id: 'b', priority: 'critical', t: 1 },
      { id: 'c', priority: 'medium', t: 1 },
      { id: 'd', priority: 'high', t: 1 },
    ];
    const sorted = sortByPriority(items, (i) => i.priority, (i) => i.t).map((i) => i.id);
    assert.deepEqual(sorted, ['b', 'd', 'c', 'a']);
  });

  it('ties fall back to newest first', () => {
    const items = [
      { id: 'old', priority: 'high', t: 1 },
      { id: 'new', priority: 'high', t: 2 },
    ];
    assert.deepEqual(sortByPriority(items, (i) => i.priority, (i) => i.t).map((i) => i.id), ['new', 'old']);
  });
});
