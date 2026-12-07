import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  EMPTY_EVIDENCE_KEY,
  countLedger,
  exclusionReason,
  gateVerdict,
  latestBlindTests,
  ledgerEvidenceKey,
  modeConfidences,
  parseNewBlindTest,
  parseNewSample,
  sampleContentHash,
  type LedgerRow,
} from '../../src/lib/persona/voice/ledger.ts';
import { addVoiceSample, loadVoiceConfidence, setVoiceSampleStatus } from '../../src/lib/persona/voice/ledgerStore.ts';
import { decideSnapshot, storeEvolutionSnapshot } from '../../src/lib/persona/voice/snapshots.ts';
import { snapshotAfterRun } from '../../src/jobs/persona-evolution.ts';
import { scoreAiContamination } from '../../src/lib/persona/fingerprint.ts';

const HUMAN_TEXT =
  'We shipped the profile editor last week. The team kept the API small and tested the publish flows by hand before we let anyone near them. ' +
  'I still think the onboarding is too long, so we will cut two steps next sprint and see what the numbers say after a fortnight of real use.';
const AI_TEXT =
  "In today's world, it is important to note that we must leverage synergies. Moreover, in conclusion, we delve into it. Furthermore, additionally.";

const row = (over: Partial<LedgerRow> = {}): LedgerRow => ({
  mode: 'linkedin-post',
  editStatus: 'unedited',
  status: 'in_use',
  wordCount: 120,
  derived: false,
  gateFlagged: false,
  ...over,
});

describe('voice ledger counting (IP5)', () => {
  it('counts only in-use, unedited, gate-passed, original pieces of 40 words or more', () => {
    const c = countLedger([row(), row(), row({ wordCount: 40 })]);
    assert.equal(c.modes['linkedin-post'].examples, 3);
    assert.equal(c.modes['linkedin-post'].countedWords, 280);
  });

  it('files each excluded piece under one reason and counts it nowhere', () => {
    const c = countLedger([
      row({ status: 'removed' }),
      row({ editStatus: 'edited_by_others' }),
      row({ editStatus: 'ai_assisted' }),
      row({ gateFlagged: true }),
      row({ derived: true }),
      row({ wordCount: 39 }),
      row({ status: 'held_back' }),
      row({ mode: 'blog' }),
    ]);
    const m = c.modes['linkedin-post'];
    assert.equal(m.examples, 0);
    assert.equal(m.heldBack, 1);
    assert.deepEqual(m.excluded, { removed: 1, notUnedited: 2, gateFlagged: 1, derived: 1, tooShort: 1 });
    assert.equal(c.unknownMode, 1);
    assert.equal(c.rowsSeen, 8);
  });

  it('never counts a held-back piece, even an unedited one', () => {
    assert.equal(exclusionReason(row({ status: 'held_back' })), 'heldBack');
    assert.equal(exclusionReason(row()), null);
  });

  it('keeps the sixteen modes, each starting at zero', () => {
    const c = countLedger([]);
    assert.equal(Object.keys(c.modes).length, 16);
    assert.ok(Object.values(c.modes).every((m) => m.examples === 0 && m.heldBack === 0));
  });
});

describe('AI-text gate verdict (SK7)', () => {
  it('is the existing gate, unchanged', () => {
    for (const text of [HUMAN_TEXT, AI_TEXT]) {
      const g = gateVerdict(text);
      const s = scoreAiContamination(text);
      assert.equal(g.aiProbability, s.aiProbability);
      assert.equal(g.flagged, !s.verifiedHuman);
    }
  });

  it('passes plain owner prose and flags stock AI phrasing', () => {
    assert.equal(gateVerdict(HUMAN_TEXT).flagged, false);
    assert.equal(gateVerdict(AI_TEXT).flagged, true);
  });
});

describe('blind tests and the high rule (IP10)', () => {
  const pieces = [row(), row(), row()];

  it('takes the latest stored result per mode', () => {
    const latest = latestBlindTests([
      { mode: 'linkedin-post', testedAt: '2026-12-01T00:00:00Z', items: 10, result: 'not_detected' },
      { mode: 'linkedin-post', testedAt: '2026-12-05T00:00:00Z', items: 10, result: 'detected' },
      { mode: 'nope', testedAt: '2026-12-05T00:00:00Z', items: 10, result: 'not_detected' },
      { mode: 'email', testedAt: '2026-12-05T00:00:00Z', items: 10, result: 'maybe' },
    ]);
    assert.deepEqual(latest, { 'linkedin-post': { testedAt: '2026-12-05T00:00:00.000Z', items: 10, result: 'detected' } });
  });

  it('is medium without a stored test, high after a stored pass, and back to medium after a later detection', () => {
    const level = (tests: Parameters<typeof modeConfidences>[1]) => modeConfidences(pieces, tests).find((m) => m.key === 'linkedin-post')!.level;
    assert.equal(level([]), 'medium');
    const pass = { mode: 'linkedin-post', testedAt: '2026-12-01T00:00:00Z', items: 10, result: 'not_detected' };
    assert.equal(level([pass]), 'high');
    assert.equal(level([pass, { ...pass, testedAt: '2026-12-06T00:00:00Z', result: 'detected' }]), 'medium');
    assert.equal(level([{ ...pass, items: 6 }]), 'medium');
  });

  it('never lifts a mode with under three counted examples, and a pass in one mode lifts no other', () => {
    const tests = [{ mode: 'linkedin-post', testedAt: '2026-12-01T00:00:00Z', items: 10, result: 'not_detected' }];
    const all = modeConfidences([row(), row(), row({ mode: 'email' }), row({ mode: 'email' }), row({ mode: 'email' })], tests);
    assert.equal(all.find((m) => m.key === 'email')!.level, 'medium');
    assert.equal(modeConfidences([row(), row()], tests).find((m) => m.key === 'linkedin-post')!.level, 'low');
  });
});

describe('intake validation', () => {
  const now = new Date('2026-12-07T12:00:00Z');
  const ok = { text: HUMAN_TEXT, mode: 'linkedin-post', editStatus: 'unedited', source: 'LinkedIn, 3 Dec post' };

  it('accepts a full paste and files it in use unless held back', () => {
    const p = parseNewSample({ ...ok, writtenAt: '2026-12-03' }, now);
    assert.ok(p.ok);
    if (p.ok) {
      assert.equal(p.value.heldBack, false);
      assert.equal(p.value.writtenAt?.toISOString(), '2026-12-03T00:00:00.000Z');
    }
    const h = parseNewSample({ ...ok, heldBack: true }, now);
    assert.ok(h.ok && h.value.heldBack);
  });

  it('refuses a missing text, mode, edit status or source, and a future date', () => {
    assert.equal(parseNewSample({ ...ok, text: '  ' }, now).ok, false);
    assert.equal(parseNewSample({ ...ok, mode: 'blog' }, now).ok, false);
    assert.equal(parseNewSample({ ...ok, editStatus: 'mine' }, now).ok, false);
    assert.equal(parseNewSample({ ...ok, source: '' }, now).ok, false);
    assert.equal(parseNewSample({ ...ok, writtenAt: '2027-06-01' }, now).ok, false);
    assert.equal(parseNewSample(null, now).ok, false);
  });

  it('checks a blind test record', () => {
    const t = parseNewBlindTest({ mode: 'email', items: 10, result: 'not_detected', testedAt: '2026-12-06' }, now);
    assert.ok(t.ok);
    assert.equal(parseNewBlindTest({ mode: 'email', items: 0, result: 'not_detected' }, now).ok, false);
    assert.equal(parseNewBlindTest({ mode: 'email', items: 10, result: 'passed' }, now).ok, false);
    assert.equal(parseNewBlindTest({ mode: 'email', items: 10.5, result: 'detected' }, now).ok, false);
  });

  it('hashes the same text the same whatever the spacing', () => {
    assert.equal(sampleContentHash('a  b\n c '), sampleContentHash('a b c'));
  });
});

function fakeLedgerDb(existing: any[] = []) {
  const created: any[] = [];
  const updated: any[] = [];
  const calls: Record<string, any> = {};
  return {
    created,
    updated,
    calls,
    voiceSample: {
      findMany: async (args: any) => { calls.findMany = args; return existing; },
      findFirst: async (args: any) => {
        calls.findFirst = args;
        return existing.find((r) => (args.where.contentHash ? r.contentHash === args.where.contentHash : r.id === args.where.id)) ?? null;
      },
      create: async (args: any) => { created.push(args.data); return { id: 'new', createdAt: new Date('2026-12-07T00:00:00Z'), ...args.data }; },
      update: async (args: any) => { updated.push(args); return { ...existing[0], ...args.data }; },
    },
    voiceBlindTest: { findMany: async () => [], create: async (args: any) => ({ id: 't', ...args.data }) },
  };
}

describe('ledger store', () => {
  const input = { text: AI_TEXT, mode: 'email' as const, editStatus: 'unedited' as const, source: 'Gmail', writtenAt: null, heldBack: false, derived: false };

  it('stores the gate verdict with the piece, and keeps a flagged piece', async () => {
    const db = fakeLedgerDb();
    const res = await addVoiceSample('u1', input, { db });
    assert.equal(res.status, 'added');
    assert.equal(db.created[0].gateFlagged, true);
    assert.equal(db.created[0].gateAiProbability, scoreAiContamination(AI_TEXT).aiProbability);
    assert.equal(db.created[0].status, 'in_use');
    assert.equal(db.created[0].wordCount, AI_TEXT.split(/\s+/).length);
    assert.equal(db.created[0].userId, 'u1');
    assert.equal('content' in (res.entry as object), false, 'the entry returned never carries the text');
  });

  it('files a held-back paste as held back', async () => {
    const db = fakeLedgerDb();
    await addVoiceSample('u1', { ...input, text: HUMAN_TEXT, heldBack: true }, { db });
    assert.equal(db.created[0].status, 'held_back');
    assert.equal(db.created[0].gateFlagged, false);
  });

  it('does not file the same text twice', async () => {
    const db = fakeLedgerDb([{ id: 's1', contentHash: sampleContentHash(AI_TEXT), mode: 'email', editStatus: 'unedited', status: 'in_use', wordCount: 20, derived: false, gateFlagged: true, source: 'Gmail', createdAt: new Date() }]);
    const res = await addVoiceSample('u1', input, { db });
    assert.equal(res.status, 'duplicate');
    assert.equal(db.created.length, 0);
    assert.equal(db.calls.findFirst.where.userId, 'u1');
  });

  it('dates a removal and leaves the row in place', async () => {
    const db = fakeLedgerDb([{ id: 's1', mode: 'email', editStatus: 'unedited', status: 'in_use', wordCount: 80, derived: false, gateFlagged: false, source: 'x', createdAt: new Date() }]);
    const now = new Date('2026-12-07T10:00:00Z');
    const e = await setVoiceSampleStatus('u1', 's1', 'removed', { db, now });
    assert.equal(e?.status, 'removed');
    assert.equal(db.updated[0].data.removedAt, now);
    assert.equal(await setVoiceSampleStatus('u1', 'missing', 'removed', { db }), null);
  });

  it('reads the page view for the user only, without the text', async () => {
    const db = fakeLedgerDb([]);
    const view = await loadVoiceConfidence('u1', { db });
    assert.equal(view.modes.length, 16);
    assert.equal(db.calls.findMany.where.userId, 'u1');
    assert.equal(db.calls.findMany.select.content, undefined);
  });
});

describe('export snapshots after an evolution run (A5, SK8)', () => {
  const key = ledgerEvidenceKey([{ id: 'a', ...row() }], []);

  it('stores one when the persona was updated', () => {
    assert.deepEqual(decideSnapshot({ outcome: 'updated', evidenceKey: EMPTY_EVIDENCE_KEY, lastEvidenceKey: EMPTY_EVIDENCE_KEY }), { store: true, trigger: 'persona_updated' });
  });

  it('stores one when the ledger changed since the last snapshot', () => {
    assert.deepEqual(decideSnapshot({ outcome: 'no_new_evidence', evidenceKey: key, lastEvidenceKey: EMPTY_EVIDENCE_KEY }), { store: true, trigger: 'ledger_changed' });
    assert.deepEqual(decideSnapshot({ outcome: 'no_new_evidence', evidenceKey: key, lastEvidenceKey: null }), { store: true, trigger: 'ledger_changed' });
  });

  it('stores none when there is no new evidence', () => {
    assert.deepEqual(decideSnapshot({ outcome: 'no_new_evidence', evidenceKey: key, lastEvidenceKey: key }), { store: false, reason: 'no_new_evidence' });
    assert.deepEqual(decideSnapshot({ outcome: 'weak_evidence', evidenceKey: EMPTY_EVIDENCE_KEY, lastEvidenceKey: null }), { store: false, reason: 'no_new_evidence' });
  });

  it('changes the evidence key when a piece is re-filed or a test is stored, not when rows are reordered', () => {
    const a = { id: 'a', ...row() };
    const b = { id: 'b', ...row({ mode: 'email' }) };
    assert.equal(ledgerEvidenceKey([a, b], []), ledgerEvidenceKey([b, a], []));
    assert.notEqual(ledgerEvidenceKey([a], []), ledgerEvidenceKey([{ ...a, status: 'removed' }], []));
    assert.notEqual(ledgerEvidenceKey([a], []), ledgerEvidenceKey([a], [{ mode: 'email', testedAt: '2026-12-01T00:00:00Z', items: 10, result: 'detected' }]));
  });

  function snapshotDb(lastKey: string | null, ledger: any[] = []) {
    const stored: any[] = [];
    const none = async () => [];
    return {
      stored,
      personaProfile: { findUnique: async () => null },
      behavioralTrait: { findMany: none },
      personaEvolutionLog: { findMany: none },
      voiceSample: { findMany: async () => ledger },
      voiceBlindTest: { findMany: none },
      feedbackMemory: { groupBy: none, findFirst: async () => null },
      voiceExportSnapshot: {
        findFirst: async () => (lastKey ? { evidenceKey: lastKey } : null),
        create: async (args: any) => { stored.push(args.data); return args.data; },
      },
    };
  }

  it('writes the export JSON, without text, when there is new evidence', async () => {
    const db = snapshotDb(null, [{ id: 'a', ...row(), content: 'SECRET piece' }]);
    const d = await storeEvolutionSnapshot('u1', 'no_new_evidence', { db, now: new Date('2026-12-07T02:00:00Z') });
    assert.deepEqual(d, { store: true, trigger: 'ledger_changed' });
    assert.equal(db.stored.length, 1);
    assert.equal(db.stored[0].trigger, 'ledger_changed');
    assert.equal(db.stored[0].snapshot.capturedAt, '2026-12-07');
    assert.equal(db.stored[0].snapshot.modes.find((m: any) => m.key === 'linkedin-post').examples, 1);
    assert.doesNotMatch(JSON.stringify(db.stored[0]), /SECRET/);
  });

  it('writes nothing on a run with no new evidence', async () => {
    const ledger = [{ id: 'a', ...row() }];
    const db = snapshotDb(ledgerEvidenceKey(ledger, []), ledger);
    const d = await storeEvolutionSnapshot('u1', 'no_new_evidence', { db });
    assert.equal(d.store, false);
    assert.equal(db.stored.length, 0);
  });

  it('is best effort in the job: an errored run stores none and a failure never throws', async () => {
    let called = false;
    assert.equal(await snapshotAfterRun('u1', 'error', async () => { called = true; return { store: true, trigger: 'persona_updated' }; }), undefined);
    assert.equal(called, false);
    assert.deepEqual(await snapshotAfterRun('u1', 'updated', async () => { throw new Error('db down'); }), { store: false, reason: 'snapshot_failed' });
  });
});

describe('ledger routes', () => {
  const read = (p: string) => readFileSync(join(import.meta.dirname, '../../src/app/api/persona', p, 'route.ts'), 'utf8');

  it('are admin-gated and dynamic on every method', () => {
    for (const p of ['voice-ledger', 'voice-blind-tests']) {
      const src = read(p);
      assert.match(src, /export const dynamic = "force-dynamic"/);
      const methods = src.match(/export async function (GET|POST|PATCH|PUT|DELETE)\(/g) ?? [];
      const gates = src.match(/const adminGate = requireAdmin\(req\);\s+if \(adminGate instanceof NextResponse\) return adminGate;/g) ?? [];
      assert.ok(methods.length > 0);
      assert.equal(gates.length, methods.length, p);
    }
  });
});
