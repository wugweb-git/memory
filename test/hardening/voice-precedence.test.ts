import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { FIXED_VOICE_RULES, FIXED_VOICE_RULES_ENV } from '../../src/lib/persona/voice/fixedRules.ts';
import {
  NO_POINTS,
  PERSONA_POINT_RULES,
  OWNER_ACCEPTED_VOICE_WORDS,
  acceptedVoiceWords,
  coveredPoints,
  descriptorPoint,
  type PersonaPoint,
} from '../../src/lib/persona/voice/precedence.ts';
import { buildPersonaBlock } from '../../src/lib/output/persona-block.ts';
import { renderPersonaPrompt } from '../../src/lib/output/persona.ts';
import { draftRuleLines, draftRulesBlock } from '../../src/lib/output/draft-rules.ts';
import { buildStyleHints } from '../../src/lib/persona/styleHints.ts';
import { loadStyleHints } from '../../src/lib/persona/styleHintsLoader.ts';

const ON = { [FIXED_VOICE_RULES_ENV]: 'on' };
const OFF = { [FIXED_VOICE_RULES_ENV]: 'off' };
const only = (...p: PersonaPoint[]) => new Set<PersonaPoint>(p);

const PROFILE = {
  displayName: 'Owner',
  communicationStyle: {
    directness: 0.7,
    passiveLikelihood: 0.8,
    synthesis: { voice: 'direct, architectural, philosophical, concise, modular, declarative', strengths: ['signal clarity'] },
  },
  writingStyle: { avgSentenceLength: 9, usesBullets: true },
  decisionStyle: {},
};
const DATA = { profile: PROFILE, patterns: [], traits: [] };

// Owner ruling, 2026-12-07: a confirmed rule wins in code.
describe('which points a confirmed rule covers', () => {
  it('every mapped rule ID is a confirmed rule', () => {
    const ids = new Set<string>(FIXED_VOICE_RULES.map((r) => r.id));
    for (const [point, id] of Object.entries(PERSONA_POINT_RULES)) assert.ok(ids.has(id), `${point} -> ${id}`);
  });

  it('maps the four named points to their rules', () => {
    assert.equal(PERSONA_POINT_RULES.activeVoice, 'V-10');
    assert.equal(PERSONA_POINT_RULES.sentenceLength, 'V-08');
    assert.equal(PERSONA_POINT_RULES.plainWords, 'V-09');
    assert.equal(PERSONA_POINT_RULES.jargon, 'V-12');
  });

  it('covers every mapped point when the fixed rules are on, and none when off', () => {
    assert.deepEqual([...coveredPoints(ON)].sort(), Object.keys(PERSONA_POINT_RULES).sort());
    assert.equal(coveredPoints(OFF).size, 0);
  });

  it('reads the point a free-text descriptor makes', () => {
    assert.equal(descriptorPoint('active voice'), 'activeVoice');
    assert.equal(descriptorPoint('avoids passive voice'), 'activeVoice');
    assert.equal(descriptorPoint('short sentences'), 'sentenceLength');
    assert.equal(descriptorPoint('plain English'), 'plainWords');
    assert.equal(descriptorPoint('no jargon'), 'jargon');
    assert.equal(descriptorPoint('zero fluff'), 'filler');
    assert.equal(descriptorPoint('warm'), null);
    assert.equal(descriptorPoint('directness'), null);
  });
});

describe('persona block: a covered point is left out', () => {
  it('active voice (V-10)', () => {
    assert.match(buildPersonaBlock(DATA), /Use active voice\./);
    assert.doesNotMatch(buildPersonaBlock(DATA, { covered: only('activeVoice') }), /active voice/i);
  });

  it('sentence length (V-08), short and long', () => {
    assert.match(buildPersonaBlock(DATA), /Keep sentences under 15 words\./);
    const short = buildPersonaBlock(DATA, { covered: only('sentenceLength') });
    assert.doesNotMatch(short, /Keep sentences under 15 words/);
    const longData = { ...DATA, profile: { ...PROFILE, writingStyle: { avgSentenceLength: 25 } } };
    assert.match(buildPersonaBlock(longData), /Break long sentences into two\./);
    assert.doesNotMatch(buildPersonaBlock(longData, { covered: only('sentenceLength') }), /Break long sentences/);
  });

  it('a point no rule covers stays', () => {
    const block = buildPersonaBlock(DATA, { covered: coveredPoints(ON) });
    assert.match(block, /Lead with the action\. Use imperative verbs\./);
    assert.match(block, /Prefer short bulleted lists for steps\./);
    assert.match(block, /Strengths to lean on: signal clarity\./);
  });

  it('the empty-persona fallback drops its covered parts one by one', () => {
    const base = (c: ReadonlySet<PersonaPoint>) => buildPersonaBlock({ profile: null, patterns: [], traits: [] }, { covered: c });
    assert.match(base(NO_POINTS), /zero fluff\.\nFormat: Short sentences\. Max 2 sentences per paragraph\./);
    assert.doesNotMatch(base(only('filler')), /zero fluff/);
    assert.doesNotMatch(base(only('sentenceLength')), /Short sentences\./);
    assert.match(base(only('activeVoice')), /Guardrails: Do not use generic motivational quotes, corporate buzzwords\./);
    assert.match(base(only('jargon')), /Guardrails: Do not use generic motivational quotes, passive voice\./);
    assert.match(base(only('motivational')), /Guardrails: Do not use passive voice, corporate buzzwords\./);
    assert.doesNotMatch(base(only('activeVoice', 'jargon', 'motivational')), /Guardrails:/);
  });

  it('the rendered prompt applies it only while the fixed rules are on', () => {
    assert.doesNotMatch(renderPersonaPrompt(DATA, ON).split('FIXED VOICE RULES')[0], /Use active voice|Keep sentences under/);
    assert.match(renderPersonaPrompt(DATA, OFF), /Use active voice\./);
    assert.match(renderPersonaPrompt(DATA, OFF), /Keep sentences under 15 words\./);
  });
});

describe('generator rules: a covered point is left out', () => {
  it('is word for word the old list when nothing is covered', () => {
    assert.deepEqual(draftRuleLines('P.'), [
      "1. Adopt the user's voice PERFECTLY.",
      '2. SHORT sentences only.',
      '3. NO FLUFF. NO generic "hooks" or corporate "In today\'s world" intros.',
      '4. DIRECT, high-signal tone.',
      '5. The output must be ready to publish immediately.',
      '6. Platform Rules: P.',
    ]);
    assert.ok(draftRulesBlock('P.', '    7. Length: no more than 120 words.').endsWith('\n    7. Length: no more than 120 words.'));
  });

  it('sentence length (V-08) and filler (V-05) go, the rest stays and is renumbered', () => {
    assert.ok(!draftRuleLines('P.', only('sentenceLength')).some((l) => /SHORT sentences/.test(l)));
    assert.ok(!draftRuleLines('P.', only('filler')).some((l) => /NO FLUFF/.test(l)));
    const lines = draftRuleLines('P.', coveredPoints(ON));
    assert.deepEqual(lines, [
      "1. Adopt the user's voice PERFECTLY.",
      '2. DIRECT, high-signal tone.',
      '3. The output must be ready to publish immediately.',
      '4. Platform Rules: P.',
    ]);
    assert.ok(draftRulesBlock('P.', '    7. Length: no more than 120 words.', coveredPoints(ON)).endsWith('\n    5. Length: no more than 120 words.'));
    assert.ok(draftRulesBlock('P.', '', coveredPoints(ON)).endsWith('4. Platform Rules: P.\n'));
  });
});

describe('chat hints: a covered point is left out', () => {
  const input = {
    confidenceScore: 0.9,
    communicationStyle: { tone: ['warm', 'active voice', 'short sentences'], style: 'plain English', keywords: ['no jargon'] },
    traits: [{ trait: 'directness', score: 0.8, confidence: 0.9 }],
  };

  it('keeps every descriptor when nothing is covered', () => {
    const out = buildStyleHints(input);
    assert.match(out, /warm, active voice, short sentences, plain English/);
  });

  it('drops each covered descriptor and keeps the rest', () => {
    assert.doesNotMatch(buildStyleHints(input, { covered: only('activeVoice') }), /active voice/);
    assert.doesNotMatch(buildStyleHints(input, { covered: only('sentenceLength') }), /short sentences/);
    assert.doesNotMatch(buildStyleHints(input, { covered: only('plainWords') }), /plain English/);
    assert.doesNotMatch(buildStyleHints(input, { covered: only('jargon') }), /jargon/);
    const all = buildStyleHints(input, { covered: coveredPoints(ON) });
    assert.match(all, /communication: warm\b/);
    assert.match(all, /tendencies: directness/);
    assert.doesNotMatch(all, /active voice|short sentences|plain English|jargon/);
  });

  it('the loader hands the covered points to the persona loader, and none when the rules are off', async () => {
    let seen: ReadonlySet<PersonaPoint> | null = null;
    const loadPersona = async (_u: string, _t: number, covered: ReadonlySet<PersonaPoint>) => {
      seen = covered;
      return buildStyleHints(input, { covered });
    };
    const on = await loadStyleHints('u', 50, { loadPersona, env: ON });
    assert.ok(seen && (seen as ReadonlySet<PersonaPoint>).has('activeVoice'));
    assert.doesNotMatch(on.split('FIXED VOICE RULES')[0], /active voice|short sentences/);
    const off = await loadStyleHints('u', 50, { loadPersona, env: OFF });
    assert.equal((seen as unknown as ReadonlySet<PersonaPoint>).size, 0);
    assert.match(off, /active voice, short sentences/);
  });
});

// Owner ruling R-017, 2026-12-07: five of the model-written voice words are his; the rest are held.
describe('model-written voice words: only the accepted ones reach a prompt', () => {
  it('the accepted list is the five words he ticked, lower case', () => {
    assert.deepEqual([...OWNER_ACCEPTED_VOICE_WORDS], ['direct', 'architectural', 'philosophical', 'concise', 'modular']);
  });

  it('filters by the list, trimmed, without regard to case, each word once', () => {
    assert.deepEqual(acceptedVoiceWords(' Direct ,ARCHITECTURAL, declarative, engaging, direct, bold'), ['Direct', 'ARCHITECTURAL']);
    assert.deepEqual(acceptedVoiceWords(['modular', 7, 'concise']), ['modular', 'concise']);
    assert.deepEqual(acceptedVoiceWords('declarative, engaging'), []);
    assert.deepEqual(acceptedVoiceWords(undefined), []);
    assert.deepEqual(acceptedVoiceWords('direct, calm', ['calm']), ['calm']);
  });

  it('the draft prompt carries the accepted words and not declarative or an unknown word', () => {
    const block = buildPersonaBlock(DATA);
    assert.match(block, /Write like someone who is: direct, architectural, philosophical, concise, modular\./);
    assert.doesNotMatch(block, /declarative/);
    const extra = { ...DATA, profile: { ...PROFILE, communicationStyle: { ...PROFILE.communicationStyle, synthesis: { voice: 'Engaging, Modular, declarative, visionary', strengths: ['signal clarity'] } } } };
    const withUnknown = buildPersonaBlock(extra);
    assert.match(withUnknown, /Write like someone who is: Modular\./);
    assert.doesNotMatch(withUnknown, /engaging|declarative|visionary/i);
    assert.match(renderPersonaPrompt(DATA, ON), /Write like someone who is: direct, architectural/);
    assert.match(renderPersonaPrompt(DATA, OFF), /Write like someone who is: direct, architectural/);
  });

  it('the line is left out when no accepted word remains, and the rest of the profile stays', () => {
    const none = { ...DATA, profile: { ...PROFILE, communicationStyle: { ...PROFILE.communicationStyle, synthesis: { voice: 'declarative, engaging', strengths: ['signal clarity'] } } } };
    const block = buildPersonaBlock(none);
    assert.doesNotMatch(block, /Write like someone who is/);
    assert.match(block, /Display name: Owner\./);
    assert.match(block, /Strengths to lean on: signal clarity\./);
    assert.doesNotMatch(buildPersonaBlock(DATA, { acceptedVoiceWords: [] }), /Write like someone who is/);
  });

  it('the chat hints carry the accepted words only', () => {
    const out = buildStyleHints({ confidenceScore: 0.9, communicationStyle: PROFILE.communicationStyle });
    assert.match(out, /communication: direct, architectural, philosophical, concise/);
    assert.doesNotMatch(out, /declarative/);
    const unknown = buildStyleHints({ confidenceScore: 0.9, communicationStyle: { synthesis: { voice: 'engaging, declarative', strengths: ['signal clarity'] } } });
    assert.doesNotMatch(unknown, /engaging|declarative/);
    assert.match(unknown, /communication: signal clarity/);
    const legacy = buildStyleHints({ confidenceScore: 0.9, communicationStyle: { voice: 'visionary, modular', tone: 'calm' } });
    assert.doesNotMatch(legacy, /visionary/);
    assert.match(legacy, /modular/);
    assert.match(legacy, /calm/);
    assert.equal(buildStyleHints({ confidenceScore: 0.9, communicationStyle: { synthesis: { voice: 'declarative' } } }), '');
  });
});
