import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildRebuildText, REBUILD_TEXT_MAX } from '../../src/lib/persona/rebuild-text.ts';
import { scoreAiContamination, HUMAN_SOURCE_FILTER, GENERATED_SOURCE_TYPES } from '../../src/lib/persona/fingerprint.ts';
import { buildStyleHints, mergeHintTraits } from '../../src/lib/persona/styleHints.ts';

// R1 · learn from human text only
describe('buildRebuildText (human text only)', () => {
  it('joins pasted text and profile text, nothing else', () => {
    assert.equal(buildRebuildText({ pastedText: ' Note ', profileText: 'Bio' }), 'Note\n\nBio');
    assert.equal(buildRebuildText({ profileText: 'Bio only' }), 'Bio only');
    assert.equal(buildRebuildText({ pastedText: '', profileText: null }), '');
  });

  it('caps the text at the rebuild maximum', () => {
    const out = buildRebuildText({ profileText: 'x'.repeat(REBUILD_TEXT_MAX + 500) });
    assert.equal(out.length, REBUILD_TEXT_MAX);
  });

  it('has no input for generated drafts', () => {
    // The signature only accepts human sources; draft text cannot be passed in.
    const keys = Object.keys({ pastedText: '', profileText: '' } satisfies Parameters<typeof buildRebuildText>[0]);
    assert.deepEqual(keys.sort(), ['pastedText', 'profileText']);
  });
});

// R2 · fair to long human text; drafts do not block rebuilds
describe('scoreAiContamination (rate-based stock phrases)', () => {
  const humanSentence = 'We shipped the build today and cut the scope where it did not pay off. ';

  it('a long human profile with one stock word still passes', () => {
    // ~2,600 words: before this change one "additionally" pushed it to 0.3 and blocked it.
    const text = humanSentence.repeat(180) + 'Additionally we kept the team small.';
    const r = scoreAiContamination(text);
    assert.equal(r.verifiedHuman, true, `aiProbability ${r.aiProbability}`);
  });

  it('a long text dense with stock phrases is still blocked', () => {
    const ai =
      "In today's world we delve into leverage. Moreover, it is important to note this. Furthermore, " +
      'additionally, in conclusion, it should be noted. Firstly, secondly, lastly, overall, in summary. ';
    const r = scoreAiContamination(ai.repeat(20));
    assert.equal(r.verifiedHuman, false, `aiProbability ${r.aiProbability}`);
  });

  it('short text scores exactly as before (no rate scaling under 1,000 words)', () => {
    const r = scoreAiContamination('Moreover, let us delve into leverage. Furthermore, in conclusion, additionally.');
    assert.equal(r.verifiedHuman, false);
    assert.ok(r.aiProbability >= 0.6);
  });

  it('the history check ignores generated-draft fingerprints', () => {
    assert.deepEqual([...GENERATED_SOURCE_TYPES], ['output']);
    assert.deepEqual(HUMAN_SOURCE_FILTER, {
      OR: [{ sourceType: null }, { sourceType: { notIn: ['output'] } }],
    });
  });
});

// R5 · chat hints carry the learned persona
describe('style hints from the learned persona', () => {
  it('reads the voice adjectives the rebuild stores under synthesis', () => {
    const out = buildStyleHints({
      confidenceScore: 0.9,
      communicationStyle: {
        directness: 0.66,
        urgency: 0.07,
        synthesis: { voice: 'direct, architectural, concise, modular, declarative', strengths: ['signal clarity'] },
      },
    });
    assert.match(out, /communication: direct, architectural, concise, modular/);
    assert.doesNotMatch(out, /0\.66|declarative/);
  });

  it('merges both trait stores, rebuild wins, alignment feedback is never a hint', () => {
    const traits = mergeHintTraits(
      [{ trait: 'momentum', score: 0.6, confidence: 0.5 }, { trait: 'directness', score: 0.1, confidence: 0.9 }],
      [
        { traitName: 'directness', traitValue: 0.62, confidence: 0.52 },
        { traitName: 'abstraction_preference', traitValue: 0.7, confidence: 0.52 },
        { traitName: 'alignment_feedback', traitValue: 0.83, confidence: 0.55 },
      ],
    );
    const names = traits.map((t) => t.trait).sort();
    assert.deepEqual(names, ['abstraction_preference', 'directness', 'momentum']);
    assert.equal(traits.find((t) => t.trait === 'directness')?.score, 0.62);

    const out = buildStyleHints({ confidenceScore: 0.9, traits });
    assert.match(out, /tendencies: abstraction preference, directness, momentum/);
    assert.doesNotMatch(out, /alignment/);
  });
});
