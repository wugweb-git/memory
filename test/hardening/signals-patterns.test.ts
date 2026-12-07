import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { extractSignals, MIN_SIGNAL_CONFIDENCE, MAX_SIGNALS_PER_PACKET } from '../../src/lib/processing/signals';
import { applySignalImportance } from '../../src/lib/processing/signal-importance';
import {
  computePatterns,
  windowStart,
  countablePackets,
  isTestSource,
  relativeStrength,
  patternBriefing,
  PEAK_MIN_SHARE,
} from '../../src/lib/processing/intelligence';
import { persistPacketSignals } from '../../src/lib/processing/engine';
import type { DayUsage, UsageStore } from '../../src/lib/cost/tracking';

function packet(overrides: Record<string, any> = {}) {
  return {
    id: 'pkt-1',
    source: 'manual',
    content: 'plain note',
    confidence: 0.8,
    event_time: new Date('2026-12-01T10:00:00Z'),
    metadata: {},
    ...overrides,
  } as any;
}

const typesOf = (p: any) => extractSignals(p).map((s) => s.type);

describe('R6 honest confidence floor', () => {
  it('every kept signal is at or above the floor, and the floor is above the source-only 0.6', () => {
    assert.ok(MIN_SIGNAL_CONFIDENCE > 0.6);
    for (const s of extractSignals(packet({ source: 'github', content: 'shipped the new build, published notes' }))) {
      assert.ok((s.confidence ?? 0) >= MIN_SIGNAL_CONFIDENCE, `${s.type} ${s.confidence} is under the floor`);
    }
  });

  it('a source-only Notion page with no keyword is dropped, not labelled creation', () => {
    assert.deepEqual(typesOf(packet({ source: 'notion', content: 'untitled page', metadata: {} })), []);
  });

  it('a packet that fires five types keeps communication (the cut goes by confidence, not type order)', () => {
    const p = packet({
      source: 'gmail',
      content: 'Quick note: the invoice was paid. We built a prototype and I watched a podcast episode. How to research this.',
      metadata: { subject: 'Project meeting invoice', thread_id: 't1' },
    });
    const types = typesOf(p);
    assert.ok(types.includes('communication'), `got ${types.join(', ')}`);
    assert.ok(types.length <= MAX_SIGNALS_PER_PACKET);
  });

  it('the primary signal is the highest-confidence one and is marked', () => {
    const out = extractSignals(packet({ source: 'github', content: 'x' }));
    assert.equal(out[0].type, 'work_activity');
    assert.equal((out[0].metadata as any).is_primary, true);
    assert.ok(out.slice(1).every((s) => (s.metadata as any).is_primary === false));
  });
});

describe('R12 keyword precision', () => {
  it('bare "run" and "steps" no longer make a health signal; "running" still does', () => {
    assert.ok(!typesOf(packet({ content: 'run the migration script and follow the steps below' })).includes('health'));
    assert.ok(typesOf(packet({ content: 'went running twice and slept well, a good sleep' })).includes('health'));
  });

  it('"rent" and "bank" (river bank, rent as a verb) are not finance words', () => {
    assert.ok(!typesOf(packet({ content: 'we rent a room by the bank of the river' })).includes('finance'));
  });

  it('currency amounts count once, however many there are', () => {
    const one = extractSignals(packet({ content: '$5 and $9 and $12 and $40' })).find((s) => s.type === 'finance');
    assert.equal(one, undefined, 'a single kind of amount alone is not enough content for finance');
    const withWords = extractSignals(packet({ content: 'invoice $5 and $9 and $12 and $40 due' })).find((s) => s.type === 'finance');
    assert.ok(withWords);
    assert.deepEqual((withWords!.metadata as any).matched, ['invoice', 'amount']);
  });

  it('content-only finance needs two distinct matches; a source match needs only the source', () => {
    assert.ok(!typesOf(packet({ source: 'manual', content: 'the receipt was lost' })).includes('finance'));
    assert.ok(typesOf(packet({ source: 'manual', content: 'the receipt and the invoice' })).includes('finance'));
    assert.ok(typesOf(packet({ source: 'stripe', content: 'nothing special' })).includes('finance') === false,
      'a source-only finance match is 0.6 and under the floor');
  });

  it('golden set: labelled packets land on the expected labels', () => {
    const golden: Array<[string, Record<string, any>, string[]]> = [
      ['We shipped the release and published the notes', { source: 'manual' }, ['creation']],
      ['Went to the gym, then a long sleep', { source: 'manual' }, ['health']],
      ['Please pay the invoice before the refund date', { source: 'manual' }, ['finance']],
      ['Listened to a podcast episode about the album', { source: 'manual' }, ['consumption']],
      ['I left my bag by the bank', { source: 'manual' }, []],
      ['Run the script and follow the steps', { source: 'manual' }, []],
      ['The mortgage rent is due and the budget is tight', { source: 'manual' }, ['finance']],
      ['How to research the algorithm, a tutorial', { source: 'manual' }, ['learning']],
    ];
    for (const [content, extra, expected] of golden) {
      const got = typesOf(packet({ content, ...extra }));
      for (const e of expected) assert.ok(got.includes(e), `"${content}" expected ${e}, got [${got.join(', ')}]`);
      for (const bad of ['health', 'finance', 'creation', 'consumption'].filter((t) => !expected.includes(t))) {
        assert.ok(!got.includes(bad), `"${content}" should not be ${bad}, got [${got.join(', ')}]`);
      }
    }
  });
});

function store(day: DayUsage): UsageStore & { recorded: number } {
  const s = { recorded: 0, load: async () => day, record: async () => { s.recorded += 1; } };
  return s as any;
}

const ENV = { DECIDER_SIGNALS: '1', OPENROUTER_API_KEY: 'k', OPENROUTER_FREE_DAILY_CAP: '50' } as any;
const TWO = [
  { type: 'work_activity', category: 'engineering' },
  { type: 'communication', category: 'dialogue' },
];

describe('R3 the AI check runs only where it can change the result', () => {
  it('a single-signal packet makes no AI call', async () => {
    let calls = 0;
    const fetchImpl = (async () => { calls += 1; return new Response('{}', { status: 200 }); }) as any;
    const out = await applySignalImportance('c', [TWO[0]], { env: ENV, fetchImpl, store: store({}) });
    assert.equal(out.length, 1);
    assert.equal(calls, 0);
  });

  it('the budget is never overshot: with one request left, at most one request is made even if it fails', async () => {
    let calls = 0;
    const fetchImpl = (async () => { calls += 1; return new Response('oops', { status: 500 }); }) as any;
    const day: DayUsage = { signals: { requests: 2, ok: 2, failed: 0, byModel: {} } };
    const env = { ...ENV, DAILY_BUDGET_SIGNALS: '3' };
    await applySignalImportance('c', TWO, { env, fetchImpl, store: store(day) });
    assert.ok(calls <= 1, `made ${calls} requests with 1 left in the job budget`);
  });

  it('no request at all when the job budget is used up', async () => {
    let calls = 0;
    const fetchImpl = (async () => { calls += 1; return new Response('{}', { status: 200 }); }) as any;
    const day: DayUsage = { signals: { requests: 3, ok: 3, failed: 0, byModel: {} } };
    await applySignalImportance('c', TWO, { env: ENV, fetchImpl, store: store(day) });
    assert.equal(calls, 0);
  });
});

describe('R7 pattern correctness', () => {
  it('"all" starts at the beginning of time, not today in 2020', () => {
    const now = new Date('2026-12-07T12:00:00Z');
    assert.ok(windowStart('all', now).getTime() < new Date('2020-01-01T00:00:00Z').getTime());
    assert.equal(windowStart('7d', now).toISOString(), '2026-11-30T12:00:00.000Z');
    assert.equal(windowStart('30d', now).toISOString(), '2026-11-07T12:00:00.000Z');
  });

  it('a packet with four signals counts once, through its primary signal', () => {
    const rows = [
      { packet_id: 'a', type: 'work_activity', source: 'github', timestamp: new Date(), metadata: { is_primary: true } },
      { packet_id: 'a', type: 'learning', source: 'github', timestamp: new Date(), metadata: { is_primary: false } },
      { packet_id: 'a', type: 'health', source: 'github', timestamp: new Date(), metadata: { is_primary: false } },
    ];
    assert.equal(countablePackets(rows).length, 1);
    assert.equal(countablePackets(rows)[0].type, 'work_activity');
  });

  it('test-named sources are excluded from patterns', () => {
    for (const s of ['race_test', 'test_runner', 'immutable_test', 'rag_race']) assert.ok(isTestSource(s), s);
    assert.ok(!isTestSource('github'));
    const rows = [
      { packet_id: 'a', type: 'work_activity', source: 'test_runner', timestamp: new Date(), metadata: { is_primary: true } },
      { packet_id: 'b', type: 'work_activity', source: 'github', timestamp: new Date(), metadata: { is_primary: true } },
    ];
    assert.equal(countablePackets(rows).length, 1);
  });

  it('a peak hour holding a tiny share is not reported as a pattern', () => {
    assert.ok(PEAK_MIN_SHARE > 0.05);
    // 40 signals spread evenly over 20 hours: no hour holds more than 5% of the signals.
    const sigs = Array.from({ length: 40 }, (_, i) => ({
      timestamp: new Date(Date.UTC(2026, 0, 5, i % 20)),
      type: 'work_activity',
      source: i % 2 ? 'github' : 'email',
    }));
    const peak = computePatterns(sigs).find((p) => p.type === 'peak_activity_time');
    assert.equal(peak, undefined);
  });
});

describe('R11 patterns in a form the brain can read', () => {
  it('briefing takes the 7-day window, orders by confidence and caps the count', () => {
    const rows = [
      { type: 'source_concentration', window_type: '7d', confidence: 0.7, signal_count: 20, metadata: { share: 0.6, source: 'github', distinct_sources: 3 } },
      { type: 'dominant_signal_type', window_type: '7d', confidence: 0.8, signal_count: 20, metadata: { share: 0.5, signal_type: 'work_activity', distinct_types: 4 } },
      { type: 'weekday_rhythm', window_type: '30d', confidence: 0.9, signal_count: 60, metadata: { share: 0.3, weekday_name: 'Monday' } },
    ];
    const brief = patternBriefing(rows, { window: '7d', limit: 1 });
    assert.equal(brief.length, 1);
    assert.equal(brief[0].type, 'dominant_signal_type');
    assert.match(brief[0].text, /work activity makes up 50%/);
    assert.equal(patternBriefing(rows, { window: '7d', limit: 5 }).length, 2);
  });
});

describe('R14 scoring helper', () => {
  it('decay floors at 0.1 and relative strength is clamped to 0.05 to 1', () => {
    const now = new Date('2026-12-07T00:00:00Z');
    const old = relativeStrength({ intensity_absolute: 0.7, timestamp: new Date('2026-10-01T00:00:00Z'), metadata: { signal_weight: 0.5 } }, 0.6, now);
    assert.equal(old.decay, 0.1);
    assert.ok(old.relative >= 0.05);
    const hot = relativeStrength({ intensity_absolute: 0.9, timestamp: now, metadata: { signal_weight: 1 } }, 0.3, now);
    assert.equal(hot.relative, 1);
  });
});

describe('R10 one transaction per packet', () => {
  it('writes deletes, signal rows and activity rows through the transactional client only', async () => {
    const calls: string[] = [];
    const tx = {
      signal: {
        deleteMany: async () => { calls.push('signal.deleteMany'); },
        createMany: async (a: any) => { calls.push(`signal.createMany:${a.data.length}`); },
      },
      activityStream: {
        deleteMany: async () => { calls.push('activity.deleteMany'); },
        createMany: async (a: any) => { calls.push(`activity.createMany:${a.data.length}`); },
        create: async () => { calls.push('activity.create'); },
      },
    };
    const sigs = [
      { packet_id: 'p', type: 'work_activity', category: 'engineering', source: 'github', intensity_absolute: 0.8, intensity_relative: 0.8, confidence: 0.9, source_trust: 0.8, timestamp: new Date(), signal_hash: 'h1', metadata: {} },
      { packet_id: 'p', type: 'learning', category: 'research', source: 'github', intensity_absolute: 0.7, intensity_relative: 0.7, confidence: 0.75, source_trust: 0.8, timestamp: new Date(), signal_hash: 'h2', metadata: {} },
    ] as any[];
    const n = await persistPacketSignals(tx as any, { packetId: 'p', testRunId: 'PROD', signals: sigs, source: 'github', eventTime: new Date() });
    assert.equal(n, 2);
    assert.deepEqual(calls, ['signal.deleteMany', 'activity.deleteMany', 'signal.createMany:2', 'activity.createMany:2']);
  });
});
