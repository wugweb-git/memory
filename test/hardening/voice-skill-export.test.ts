import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { VOICE_MODE_KEYS } from '../../src/lib/persona/voice/modes.ts';
import {
  EXCLUDED_DECISION_TRAITS,
  MODE_COUNTS_NOTE,
  SYNTHESIS_VOICE_LABEL,
  buildSkillExport,
  cleanVoiceWords,
  loadSkillExport,
  tallyFeedback,
} from '../../src/lib/persona/voice/skillExport.ts';

const SECRET_TEXT = 'I wrote this sentence myself and it must never leave the app.';

describe('feedback totals and voice words', () => {
  it('totals the three marks and ignores anything else', () => {
    const f = tallyFeedback({
      groups: [
        { feedbackType: 'accepted', count: 4 },
        { feedbackType: 'rejected', count: 1 },
        { feedbackType: 'ignored', count: 2 },
        { feedbackType: null, count: 9 },
        { feedbackType: 'liked', count: 3 },
      ],
      lastAt: new Date('2026-12-01T10:00:00Z'),
    });
    assert.deepEqual(f, { accepted: 4, rejected: 1, ignored: 2, lastAt: '2026-12-01T10:00:00.000Z' });
    assert.equal(tallyFeedback({ groups: [], lastAt: null }).lastAt, null);
  });

  it('keeps short voice words and drops anything sentence-like', () => {
    assert.equal(cleanVoiceWords('direct, concise , plain-spoken'), 'direct, concise, plain-spoken');
    assert.equal(cleanVoiceWords(`direct, ${SECRET_TEXT}, warm`), 'direct, warm');
    assert.equal(cleanVoiceWords({ voice: 'x' }), '');
  });
});

function fakeDb() {
  const calls: Record<string, any> = {};
  const rec = (name: string, value: any) => async (args: any) => { calls[name] = args; return value; };
  return {
    calls,
    personaProfile: {
      findUnique: rec('profile', {
        confidenceScore: 0.98,
        writingStyle: { avgSentenceLength: 14.2, paragraphCount: 9, punctuationDensity: 0.031, sentenceCount: 41, usesBullets: true, bioSummary: SECRET_TEXT },
        communicationStyle: { directness: 0.8, formality: 0.4, passiveLikelihood: 0.1, urgency: 0.3, synthesis: { voice: 'direct, concise', summary: SECRET_TEXT, strengths: [SECRET_TEXT] } },
        decisionStyle: { positioningKeywords: ['operator'] },
      }),
    },
    behavioralTrait: {
      findMany: rec('traits', [
        { traitName: 'directness', traitValue: 0.71, confidence: 0.6, evidenceCount: 5 },
        { traitName: 'execution_focus', traitValue: 0.9, confidence: 0.7, evidenceCount: 6 },
        { traitName: 'analytical_depth', traitValue: 0.8, confidence: 0.7, evidenceCount: 6 },
      ]),
    },
    personaEvolutionLog: {
      findMany: rec('timeline', [
        { createdAt: new Date('2026-12-06T02:00:00Z'), reason: 'scheduled_evolution:abcdef0123456789', confidenceDelta: 0, oldValue: { bioSummary: SECRET_TEXT } },
        { createdAt: new Date('2026-12-06T01:59:00Z'), reason: 'persona_rebuild', confidenceDelta: 0.026, newValue: { bioSummary: SECRET_TEXT } },
      ]),
    },
    // A real db would not return `content` (it is not selected); the fake returns it to prove it is never passed on.
    voiceSample: {
      findMany: rec('ledger', [
        { id: 's1', mode: 'linkedin-post', editStatus: 'unedited', status: 'in_use', wordCount: 120, derived: false, gateFlagged: false, content: SECRET_TEXT },
        { id: 's2', mode: 'linkedin-post', editStatus: 'ai_assisted', status: 'in_use', wordCount: 120, derived: false, gateFlagged: false, content: SECRET_TEXT },
        { id: 's3', mode: 'linkedin-post', editStatus: 'unedited', status: 'held_back', wordCount: 120, derived: false, gateFlagged: false, content: SECRET_TEXT },
      ]),
    },
    voiceBlindTest: { findMany: rec('blindTests', []) },
    feedbackMemory: {
      groupBy: rec('feedbackGroups', [{ feedbackType: 'accepted', _count: { _all: 3 } }, { feedbackType: 'rejected', _count: { _all: 1 } }]),
      findFirst: rec('feedbackLast', { createdAt: new Date('2026-12-05T08:00:00Z'), notes: SECRET_TEXT }),
    },
  };
}

describe('skill export snapshot', () => {
  it('has the shape the skill import reads, with confidence per kind of piece only', async () => {
    const db = fakeDb();
    const snap = await loadSkillExport('u1', { db, now: new Date('2026-12-07T09:30:00Z') });

    assert.equal(snap.capturedAt, '2026-12-07');
    assert.equal(snap.source, 'Identity Prism skill export');
    assert.deepEqual(snap.style.writingStyle, { avgSentenceLength: 14.2, paragraphCount: 9, punctuationDensity: 0.031, sentenceCount: 41, usesBullets: true });
    assert.deepEqual(snap.style.communicationStyle, { directness: 0.8, formality: 0.4, passiveLikelihood: 0.1, urgency: 0.3, synthesis: { voice: 'direct, concise', ...SYNTHESIS_VOICE_LABEL } });
    assert.equal(snap.style.communicationStyle.synthesis.standing, 'candidate');
    assert.equal(snap.style.communicationStyle.synthesis.source, 'model');
    assert.deepEqual(snap.traits, [{ traitName: 'directness', traitValue: 0.71, confidence: 0.6, evidenceCount: 5 }], 'decision traits are dropped');
    assert.deepEqual(db.calls.traits.where.traitName, { notIn: [...EXCLUDED_DECISION_TRAITS] });
    assert.deepEqual(snap.timeline, [
      { createdAt: '2026-12-06T02:00:00.000Z', reason: 'scheduled_evolution' },
      { createdAt: '2026-12-06T01:59:00.000Z', reason: 'persona_rebuild' },
    ]);
    assert.deepEqual(snap.feedback, { accepted: 3, rejected: 1, ignored: 0, lastAt: '2026-12-05T08:00:00.000Z' });

    assert.deepEqual(snap.modes.map((m) => m.key), [...VOICE_MODE_KEYS]);
    const li = snap.modes.find((m) => m.key === 'linkedin-post')!;
    assert.deepEqual(li, { key: 'linkedin-post', examples: 1, level: 'low', heldBack: 1, countedWords: 120, lastBlindTest: null });
    assert.ok(snap.modes.filter((m) => m.key !== 'linkedin-post').every((m) => m.examples === 0 && m.level === 'low'));
    assert.equal(snap.modeEvidence.source, 'voice_samples');
    assert.equal(snap.modeEvidence.rowsSeen, 3);
    assert.equal(snap.modeEvidence.excluded['linkedin-post'].notUnedited, 1);
    assert.equal(snap.modeEvidence.unknownMode, 0);
    assert.equal(snap.modeEvidence.note, MODE_COUNTS_NOTE);

    assert.equal(db.calls.profile.select.confidenceScore, undefined, 'the overall figure is not even read');
    assert.equal(snap.confidence.perMode.field, 'modes[].level');
    assert.equal(snap.rules.length, 18);
  });

  it('never carries raw text, bioSummary, strengths or decisionStyle', async () => {
    const json = JSON.stringify(await loadSkillExport('u1', { db: fakeDb(), now: new Date('2026-12-07T09:30:00Z') }));
    assert.doesNotMatch(json, /must never leave|bioSummary|strengths|decisionStyle|positioningKeywords|summary"|abcdef0123456789/);
  });

  it('asks the database for the user only, never for content or notes, and caps the timeline at 50', async () => {
    const db = fakeDb();
    await loadSkillExport('u1', { db });
    for (const name of ['profile', 'traits', 'timeline', 'ledger', 'blindTests', 'feedbackGroups', 'feedbackLast']) {
      assert.equal(db.calls[name].where.userId, 'u1', name);
    }
    assert.equal(db.calls.timeline.take, 50);
    assert.equal(db.calls.ledger.select.content, undefined);
    assert.equal(db.calls.ledger.select.contentHash, undefined);
    assert.equal(db.calls.profile.select.decisionStyle, undefined);
    assert.equal(db.calls.feedbackLast.select.notes, undefined);
  });

  it('reports medium at three counted examples, low below, and high only with a stored pass', () => {
    const piece = (mode: string) => ({ mode, editStatus: 'unedited', status: 'in_use', wordCount: 80, derived: false, gateFlagged: false });
    const base = {
      now: new Date('2026-12-07T00:00:00Z'),
      profile: null,
      traits: [],
      timeline: [],
      ledger: [piece('linkedin-post'), piece('linkedin-post'), piece('linkedin-post'), piece('email'), piece('email'), piece('email'), piece('captions'), piece('blog')],
      feedback: { groups: [], lastAt: null },
    };
    const snap = buildSkillExport({ ...base, blindTests: [] });
    const level = (s: typeof snap, key: string) => s.modes.find((m) => m.key === key)!;
    assert.equal(level(snap, 'linkedin-post').level, 'medium');
    assert.equal(level(snap, 'linkedin-post').examples, 3);
    assert.equal(level(snap, 'captions').level, 'low');
    assert.equal(snap.modeEvidence.unknownMode, 1);
    assert.ok(snap.modes.every((m) => m.level !== 'high'), 'no blind test is stored');

    const tested = buildSkillExport({
      ...base,
      blindTests: [
        { mode: 'linkedin-post', testedAt: '2026-12-05T00:00:00Z', items: 10, result: 'not_detected' },
        { mode: 'email', testedAt: '2026-12-05T00:00:00Z', items: 10, result: 'detected' },
      ],
    });
    assert.equal(level(tested, 'linkedin-post').level, 'high');
    assert.deepEqual(level(tested, 'linkedin-post').lastBlindTest, { testedAt: '2026-12-05T00:00:00.000Z', items: 10, result: 'not_detected' });
    assert.equal(level(tested, 'email').level, 'medium');
    assert.equal(snap.style.communicationStyle.synthesis.voice, '');
  });
});

describe('skill-export route', () => {
  const src = readFileSync(join(import.meta.dirname, '../../src/app/api/persona/skill-export/route.ts'), 'utf8');

  it('is admin-gated, GET only and dynamic, like the other persona routes', () => {
    assert.match(src, /export const dynamic = "force-dynamic"/);
    assert.match(src, /const adminGate = requireAdmin\(req\);\s+if \(adminGate instanceof NextResponse\) return adminGate;/);
    assert.match(src, /getRequestUserId\(req\)/);
    assert.match(src, /export async function GET\(/);
    assert.doesNotMatch(src, /export async function (POST|PUT|PATCH|DELETE)\(/);
  });
});

describe('boundary: the overall persona confidence is not handed over', () => {
  it('returns no overall figure at the top two levels, even when the profile holds one', async () => {
    const db = fakeDb();
    const snap = await loadSkillExport('u1', { db, now: new Date('2026-12-07T09:30:00Z') }) as unknown as Record<string, unknown>;
    const banned = /overall|confidenceScore/i;
    const found: string[] = [];
    for (const [k, v] of Object.entries(snap)) {
      if (banned.test(k)) found.push(k);
      if (v && typeof v === 'object' && !Array.isArray(v)) {
        for (const k2 of Object.keys(v as Record<string, unknown>)) if (banned.test(k2)) found.push(`${k}.${k2}`);
      }
    }
    assert.deepEqual(found, []);
    assert.ok(!JSON.stringify(snap).includes('0.98'), 'the stored figure appears nowhere in the export');
  });

  it('sends the timeline as date and reason only, with no change in the overall figure', async () => {
    const db = fakeDb();
    const snap = await loadSkillExport('u1', { db, now: new Date('2026-12-07T09:30:00Z') });
    assert.ok(snap.timeline.length > 0);
    for (const e of snap.timeline) assert.deepEqual(Object.keys(e).sort(), ['createdAt', 'reason']);
    assert.doesNotMatch(JSON.stringify(snap), /confidenceDelta/);
  });
});
