import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  PLATFORM_TO_MODE,
  UNMAPPED_MODE,
  countModeExamples,
  modeForPlatform,
} from '../../src/lib/persona/voice/modeMapping.ts';
import { VOICE_MODE_KEYS, isVoiceModeKey } from '../../src/lib/persona/voice/modes.ts';
import {
  EXCLUDED_DECISION_TRAITS,
  MODE_COUNTS_NOTE,
  SYNTHESIS_VOICE_LABEL,
  buildSkillExport,
  cleanVoiceWords,
  loadSkillExport,
  outputsToPieces,
  tallyFeedback,
} from '../../src/lib/persona/voice/skillExport.ts';

const SECRET_TEXT = 'I wrote this sentence myself and it must never leave the app.';

describe('mode mapping (OutputLog.platform -> kind of piece)', () => {
  it('maps the listed platforms', () => {
    assert.equal(modeForPlatform('linkedin'), 'linkedin-post');
    assert.equal(modeForPlatform('portfolio'), 'case-study');
    assert.equal(modeForPlatform('behance'), 'captions');
    assert.equal(modeForPlatform('dribbble'), 'captions');
    assert.equal(modeForPlatform('  LinkedIn '), 'linkedin-post');
  });

  it('sends everything else to the unmapped bucket', () => {
    for (const p of ['blog', 'medium', 'memo', 'x', 'facebook', 'substack', 'other', 'cms', 'email-digest', 'export-api', '', 'toString', 'constructor']) {
      assert.equal(modeForPlatform(p), UNMAPPED_MODE, p);
    }
    for (const p of [null, undefined, 7, {}]) assert.equal(modeForPlatform(p), UNMAPPED_MODE);
  });

  it('only maps to real mode keys, and "unmapped" is not one', () => {
    for (const mode of Object.values(PLATFORM_TO_MODE)) assert.equal(isVoiceModeKey(mode), true);
    assert.equal(isVoiceModeKey(UNMAPPED_MODE), false);
  });
});

describe('counting examples per mode', () => {
  const human = (platform: string) => ({ platform, verifiedHuman: true, modelGenerated: false });

  it('counts verified human, owner-written pieces once, in one mode', () => {
    const c = countModeExamples([human('linkedin'), human('linkedin'), human('linkedin'), human('behance'), human('dribbble'), human('portfolio')]);
    assert.equal(c.examples['linkedin-post'], 3);
    assert.equal(c.examples.captions, 2);
    assert.equal(c.examples['case-study'], 1);
    assert.equal(c.unmapped, 0);
    assert.equal(Object.values(c.examples).reduce((a, b) => a + b, 0), 6);
    assert.deepEqual(Object.keys(c.examples), [...VOICE_MODE_KEYS]);
  });

  it('reports unmapped pieces separately and counts them toward no mode', () => {
    const c = countModeExamples([human('blog'), human('memo'), human('linkedin')]);
    assert.equal(c.unmapped, 2);
    assert.equal(Object.values(c.examples).reduce((a, b) => a + b, 0), 1);
  });

  it('never counts a piece the app has not verified as human', () => {
    const c = countModeExamples([{ platform: 'linkedin', verifiedHuman: false, modelGenerated: false }]);
    assert.equal(c.examples['linkedin-post'], 0);
    assert.equal(c.excluded.notVerifiedHuman, 1);
  });

  it('never counts a model-written draft, even one that passed the check', () => {
    const c = countModeExamples([
      { platform: 'linkedin', verifiedHuman: true, modelGenerated: true },
      { platform: 'blog', verifiedHuman: true, modelGenerated: true },
    ]);
    assert.equal(c.examples['linkedin-post'], 0);
    assert.equal(c.unmapped, 0);
    assert.equal(c.excluded.modelGenerated, 2);
    assert.equal(c.excluded.modelGeneratedByMode['linkedin-post'], 1);
    assert.equal(c.excluded.modelGeneratedByMode[UNMAPPED_MODE], 1);
  });
});

describe('outputsToPieces', () => {
  it('prefers the current fingerprint verdict over the one stored with the output', () => {
    const pieces = outputsToPieces(
      [
        { platform: 'linkedin', decisionId: 'd1', personaSnapshot: { source: 'L4_active', fingerprint: { id: 'f1', verifiedHuman: true } } },
        { platform: 'blog', decisionId: 'd2', personaSnapshot: { source: 'L4_active', fingerprint: { id: 'gone', verifiedHuman: true } } },
        { platform: 'memo', decisionId: null, personaSnapshot: null },
      ],
      [{ id: 'f1', verifiedHuman: false }],
    );
    assert.deepEqual(pieces, [
      { platform: 'linkedin', verifiedHuman: false, modelGenerated: true },
      { platform: 'blog', verifiedHuman: true, modelGenerated: true },
      { platform: 'memo', verifiedHuman: false, modelGenerated: false },
    ]);
  });
});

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
    outputLog: {
      findMany: rec('outputs', [
        { platform: 'linkedin', decisionId: 'd1', content: SECRET_TEXT, personaSnapshot: { source: 'L4_active', fingerprint: { id: 'f1', verifiedHuman: true } } },
        { platform: 'blog', decisionId: 'd2', content: SECRET_TEXT, personaSnapshot: { source: 'L4_active', fingerprint: { id: 'f2', verifiedHuman: true } } },
      ]),
    },
    outputFingerprint: { findMany: rec('fingerprints', [{ id: 'f1', verifiedHuman: true }, { id: 'f2', verifiedHuman: false }]) },
    feedbackMemory: {
      groupBy: rec('feedbackGroups', [{ feedbackType: 'accepted', _count: { _all: 3 } }, { feedbackType: 'rejected', _count: { _all: 1 } }]),
      findFirst: rec('feedbackLast', { createdAt: new Date('2026-12-05T08:00:00Z'), notes: SECRET_TEXT }),
    },
  };
}

describe('skill export snapshot', () => {
  it('has the shape the skill import reads, with both confidence figures named', async () => {
    const db = fakeDb();
    const snap = await loadSkillExport('u1', { db, now: new Date('2026-12-07T09:30:00Z') });

    assert.equal(snap.capturedAt, '2026-12-07');
    assert.equal(snap.source, 'Identity Prism skill export');
    assert.equal(snap.style.confidenceScore, 0.98);
    assert.deepEqual(snap.style.writingStyle, { avgSentenceLength: 14.2, paragraphCount: 9, punctuationDensity: 0.031, sentenceCount: 41, usesBullets: true });
    assert.deepEqual(snap.style.communicationStyle, { directness: 0.8, formality: 0.4, passiveLikelihood: 0.1, urgency: 0.3, synthesis: { voice: 'direct, concise', ...SYNTHESIS_VOICE_LABEL } });
    assert.equal(snap.style.communicationStyle.synthesis.standing, 'candidate');
    assert.equal(snap.style.communicationStyle.synthesis.source, 'model');
    assert.deepEqual(snap.traits, [{ traitName: 'directness', traitValue: 0.71, confidence: 0.6, evidenceCount: 5 }], 'decision traits are dropped');
    assert.deepEqual(db.calls.traits.where.traitName, { notIn: [...EXCLUDED_DECISION_TRAITS] });
    assert.deepEqual(snap.timeline, [
      { createdAt: '2026-12-06T02:00:00.000Z', reason: 'scheduled_evolution', confidenceDelta: 0 },
      { createdAt: '2026-12-06T01:59:00.000Z', reason: 'persona_rebuild', confidenceDelta: 0.026 },
    ]);
    assert.deepEqual(snap.feedback, { accepted: 3, rejected: 1, ignored: 0, lastAt: '2026-12-05T08:00:00.000Z' });

    assert.deepEqual(snap.modes.map((m) => m.key), [...VOICE_MODE_KEYS]);
    assert.ok(snap.modes.every((m) => m.examples === 0 && m.level === 'low'), 'generated drafts are never examples');
    assert.equal(snap.modeEvidence.excluded.modelGenerated, 1);
    assert.equal(snap.modeEvidence.excluded.notVerifiedHuman, 1);
    assert.equal(snap.modeEvidence.unmapped, 0);
    assert.equal(snap.modeEvidence.note, MODE_COUNTS_NOTE);

    assert.equal(snap.confidence.overallPersonaScore.value, 0.98);
    assert.equal(snap.confidence.overallPersonaScore.field, 'style.confidenceScore');
    assert.equal(snap.confidence.perMode.field, 'modes[].level');
    assert.equal(snap.rules.length, 6);
  });

  it('never carries raw text, bioSummary, strengths or decisionStyle', async () => {
    const json = JSON.stringify(await loadSkillExport('u1', { db: fakeDb(), now: new Date('2026-12-07T09:30:00Z') }));
    assert.doesNotMatch(json, /must never leave|bioSummary|strengths|decisionStyle|positioningKeywords|summary"|abcdef0123456789/);
  });

  it('asks the database for the user only, never for content or notes, and caps the timeline at 50', async () => {
    const db = fakeDb();
    await loadSkillExport('u1', { db });
    for (const name of ['profile', 'traits', 'timeline', 'outputs', 'feedbackGroups', 'feedbackLast', 'fingerprints']) {
      assert.equal(db.calls[name].where.userId, 'u1', name);
    }
    assert.equal(db.calls.timeline.take, 50);
    assert.equal(db.calls.outputs.select.content, undefined);
    assert.equal(db.calls.profile.select.decisionStyle, undefined);
    assert.equal(db.calls.feedbackLast.select.notes, undefined);
    assert.deepEqual(db.calls.fingerprints.where.id, { in: ['f1', 'f2'] });
  });

  it('reports medium at three counted examples and stays low below', () => {
    const piece = (platform: string) => ({ platform, verifiedHuman: true, modelGenerated: false });
    const snap = buildSkillExport({
      now: new Date('2026-12-07T00:00:00Z'),
      profile: null,
      traits: [],
      timeline: [],
      pieces: [piece('linkedin'), piece('linkedin'), piece('linkedin'), piece('behance'), piece('blog')],
      feedback: { groups: [], lastAt: null },
    });
    const level = (key: string) => snap.modes.find((m) => m.key === key);
    assert.deepEqual(level('linkedin-post'), { key: 'linkedin-post', examples: 3, level: 'medium' });
    assert.deepEqual(level('captions'), { key: 'captions', examples: 1, level: 'low' });
    assert.equal(snap.modeEvidence.unmapped, 1);
    assert.ok(snap.modes.every((m) => m.level !== 'high'), 'no blind test is recorded here');
    assert.equal(snap.style.confidenceScore, null);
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
