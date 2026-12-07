import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { measureText, sampleForMeasure, MEASURE_SAMPLE_WORDS } from '../../src/lib/persona/measure.ts';

// R3 · traits measure HOW the owner writes, not HOW MUCH.

const MIXED_SAMPLE = [
  'Ship the fix before Friday. Cut the scope that does not pay off.',
  '- Call the client\n- Log the result\n- Check the deploy',
  'We kept the team small because the work is narrow, and that choice has held for a year. Therefore the review is short.',
].join('\n\n');

const TERSE_BULLETED_NOTE = [
  '- Ship the fix',
  '- Cut scope',
  '- Call client',
  '- Log result',
  '- Check deploy',
  '- Fix bug',
  '- Send notes',
].join('\n');

const LONG_REFLECTIVE_ESSAY = [
  'I rebuilt the persona pipeline because the old traits measured how much text there was rather than how the owner writes, and that distorts every decision built on them. The verbosity score hit its ceiling above six hundred words, which means a long bullet list and a long essay looked identical to the model even though they say different things.',
  'Therefore the first step is to measure the shape of the sentences, the paragraphs and the reasoning, and to express every count as a rate so that length alone cannot move a trait. If the reasoning markers appear in most sentences then the analytical reading should be high, but if they are rare then the trait should stay low, and that is a trade-off between precision and simplicity that I accept.',
].join('\n\n');

const TRAITS = ['executionFocus', 'analyticalDepth', 'verbosity', 'abstractionPreference'] as const;

describe('measureText: repetition does not move traits', () => {
  it('the same text repeated 1x, 2x and 4x gives every trait within ±0.05', () => {
    const base = measureText(MIXED_SAMPLE).behavioralMarkers;
    const tone = measureText(MIXED_SAMPLE).tone;
    for (const n of [2, 4]) {
      const repeated = Array(n).fill(MIXED_SAMPLE).join('\n\n');
      const m = measureText(repeated);
      for (const t of TRAITS) {
        const diff = Math.abs(m.behavioralMarkers[t] - base[t]);
        assert.ok(diff <= 0.05, `${t} at ${n}x moved by ${diff.toFixed(3)}`);
      }
      for (const t of ['directness', 'urgency', 'formality', 'passiveLikelihood'] as const) {
        const diff = Math.abs(m.tone[t] - tone[t]);
        assert.ok(diff <= 0.05, `tone.${t} at ${n}x moved by ${diff.toFixed(3)}`);
      }
    }
  });
});

describe('measureText: terse bulleted note vs long reflective essay', () => {
  const terse = measureText(TERSE_BULLETED_NOTE);
  const essay = measureText(LONG_REFLECTIVE_ESSAY);

  it('differs by at least 0.3 on verbosity', () => {
    assert.ok(essay.behavioralMarkers.verbosity - terse.behavioralMarkers.verbosity >= 0.3,
      `terse ${terse.behavioralMarkers.verbosity} essay ${essay.behavioralMarkers.verbosity}`);
  });

  it('differs by at least 0.3 on analytical depth', () => {
    assert.ok(essay.behavioralMarkers.analyticalDepth - terse.behavioralMarkers.analyticalDepth >= 0.3,
      `terse ${terse.behavioralMarkers.analyticalDepth} essay ${essay.behavioralMarkers.analyticalDepth}`);
  });

  it('the terse bulleted note reads as execution-focused, the essay does not', () => {
    assert.ok(terse.behavioralMarkers.executionFocus > essay.behavioralMarkers.executionFocus + 0.5);
  });
});

describe('measureText: length does not saturate traits', () => {
  it('a very long text does not pin verbosity at 1.0 (old rule saturated above ~600 words)', () => {
    const longButAverage = Array(60)
      .fill('We reviewed the plan, kept what worked, and dropped the rest before the next round.')
      .join(' ');
    const v = measureText(longButAverage).behavioralMarkers.verbosity;
    assert.ok(v < 0.9, `verbosity ${v}`);
  });

  it('one bullet in a long essay does not saturate execution focus (share, not a count)', () => {
    const f = measureText(LONG_REFLECTIVE_ESSAY + '\n\n- Ship the fix').behavioralMarkers.executionFocus;
    assert.ok(f < 0.4, `executionFocus ${f}`);
  });
});

describe('sampleForMeasure: fixed sample, spread across sections', () => {
  it('keeps short text whole', () => {
    assert.equal(sampleForMeasure('One two three.'), 'One two three.');
    assert.equal(MEASURE_SAMPLE_WORDS, 1500);
  });

  it('caps long text at 1,500 words and draws from the start and the later sections', () => {
    const sections = Array.from({ length: 30 }, (_, i) =>
      `Section ${i} ` + Array(99).fill('word').join(' '),
    );
    const sample = sampleForMeasure(sections.join('\n\n'));
    const words = sample.split(/\s+/).filter(Boolean).length;
    assert.ok(words <= 1500, `sample has ${words} words`);
    assert.ok(sample.includes('Section 0 '), 'start section present');
    assert.ok(/Section (2[0-9]) /.test(sample), 'a section from the last third is present');
  });
});
