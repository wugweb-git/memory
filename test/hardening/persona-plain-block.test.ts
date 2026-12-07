import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildPersonaBlock, latestPatternsByType } from '../../src/lib/output/persona-block.ts';

const profileWithStyle = {
  displayName: 'Vedanshu',
  communicationStyle: {
    directness: 0.42,
    passiveLikelihood: 0.1,
    urgency: 0.2,
    formality: 0.1,
    synthesis: { summary: 'Plain and concrete.', voice: 'direct, calm, exact', strengths: ['ships fast', 'clear trade-offs'] },
  },
  writingStyle: { avgSentenceLength: 10, usesBullets: true, sentenceCount: 12, paragraphCount: 4, punctuationDensity: 0.05, bioSummary: 'Builds product systems for small teams.' },
  decisionStyle: { sampleCount: 9, avgConfidence: 0.7, executionFocus: 0.8, analyticalDepth: 0.4, positioningKeywords: ['operator'] },
};

const pattern = (patternType: string, patternValue: unknown, createdAt: string) => ({
  patternType,
  patternValue,
  createdAt: new Date(createdAt),
});

describe('persona block: empty persona keeps the default base', () => {
  it('returns the base personality with its guardrails', () => {
    const block = buildPersonaBlock({ profile: null, patterns: [], traits: [] });
    assert.match(block, /^BASE PERSONALITY:/);
    assert.match(block, /zero fluff/);
    assert.match(block, /passive voice/);
    assert.match(block, /generic motivational quotes/);
  });
});

describe('persona block: plain instructions, not numbers', () => {
  it('has no decimals, JSON braces or quoted JSON keys', () => {
    const block = buildPersonaBlock({
      profile: profileWithStyle,
      patterns: [pattern('structure', { avgSentenceLength: 10.4, usesBullets: true }, '2026-12-01')],
      traits: [{ traitName: 'directness', traitValue: 0.42, confidence: 0.9 }],
    });
    assert.doesNotMatch(block, /\d\.\d/, 'no decimal numbers');
    assert.doesNotMatch(block, /[{}]/, 'no braces');
    assert.doesNotMatch(block, /"directness"|"avgSentenceLength"/, 'no JSON keys');
    assert.doesNotMatch(block, /Confidence:/i, 'no confidence figures');
  });

  it('maps a low directness score to no imperative instruction', () => {
    const block = buildPersonaBlock({ profile: profileWithStyle, patterns: [], traits: [] });
    assert.doesNotMatch(block, /Lead with the action/);
  });

  it('maps high directness to the imperative instruction', () => {
    const block = buildPersonaBlock({
      profile: { ...profileWithStyle, communicationStyle: { directness: 0.8 } },
      patterns: [],
      traits: [],
    });
    assert.match(block, /Lead with the action\. Use imperative verbs\./);
  });

  it('maps short sentences and bullets to the documented instructions', () => {
    const block = buildPersonaBlock({ profile: profileWithStyle, patterns: [], traits: [] });
    assert.match(block, /Keep sentences under 15 words\./);
    assert.match(block, /Prefer short bulleted lists for steps\./);
  });

  it('maps high abstraction to the naming instruction', () => {
    const block = buildPersonaBlock({
      profile: null,
      patterns: [pattern('abstraction', { level: 0.9 }, '2026-12-01')],
      traits: [],
    });
    assert.match(block, /Name the system or pattern before the detail\./);
  });

  it('writes the voice adjectives and bio as plain sentences', () => {
    const block = buildPersonaBlock({ profile: profileWithStyle, patterns: [], traits: [] }, { acceptedVoiceWords: ['direct', 'calm', 'exact'] });
    assert.match(block, /Write like someone who is: direct, calm, exact\./);
    assert.match(block, /Builds product systems for small teams\./);
  });

  it('a learned persona emits its own instructions, not the fallback guardrails (IP8)', () => {
    const block = buildPersonaBlock({ profile: profileWithStyle, patterns: [], traits: [] });
    assert.doesNotMatch(block, /Do not use generic motivational quotes/);
    assert.doesNotMatch(block, /Max 2 sentences per paragraph/);
    assert.match(block, /DIGITAL TWIN PROFILE/);
  });

  it('stays within 900 characters even with long stored text', () => {
    const block = buildPersonaBlock({
      profile: {
        ...profileWithStyle,
        writingStyle: { ...profileWithStyle.writingStyle, bioSummary: 'Builds systems. '.repeat(300) },
      },
      patterns: [
        pattern('structure', { usesBullets: true, avgSentenceLength: 9 }, '2026-12-03'),
        pattern('tone', { directness: 0.9, formality: 0.8 }, '2026-12-02'),
        pattern('abstraction', { level: 0.95 }, '2026-12-01'),
      ],
      traits: [{ traitName: 'analytical_depth', traitValue: 0.9, confidence: 0.9 }],
    });
    assert.ok(block.length <= 900, `block is ${block.length} characters`);
  });
});

describe('persona block: one line per pattern type, newest wins', () => {
  it('keeps only the newest row per type', () => {
    const newest = [
      pattern('structure', { usesBullets: true, avgSentenceLength: 9 }, '2026-12-03'),
      pattern('tone', { directness: 0.9 }, '2026-12-02'),
    ];
    const older = [
      ...newest,
      pattern('structure', { usesBullets: false, avgSentenceLength: 30 }, '2026-11-01'),
      pattern('structure', { usesBullets: false, avgSentenceLength: 30 }, '2026-10-01'),
    ];
    const withOlder = buildPersonaBlock({ profile: null, patterns: older, traits: [] });
    const onlyNewest = buildPersonaBlock({ profile: null, patterns: newest, traits: [] });
    assert.equal(withOlder, onlyNewest);
    assert.match(withOlder, /Keep sentences under 15 words\./, 'newest structure row drives the line');
    assert.doesNotMatch(withOlder, /Break long sentences/, 'older long-sentence rows are ignored');
  });

  it('latestPatternsByType returns one row per type, newest first', () => {
    const rows = latestPatternsByType([
      pattern('structure', { a: 1 }, '2026-12-03'),
      pattern('structure', { a: 2 }, '2026-11-03'),
      pattern('tone', { b: 1 }, '2026-12-01'),
    ]);
    assert.equal(rows.length, 2);
    assert.deepEqual(rows.map((r) => r.patternType), ['structure', 'tone']);
    assert.deepEqual(rows[0].patternValue, { a: 1 });
  });
});
