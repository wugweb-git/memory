import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { formatStyleEntry, isDuplicateSummary, traitConfidenceText } from '../../src/app/persona/style-display.ts';

describe('/persona style display (Module 6, L1 to L5)', () => {
  it('L1: counts are plain numbers, never a percentage bar', () => {
    assert.deepEqual(formatStyleEntry('sampleCount', 1), { kind: 'text', text: '1 decision' });
    assert.deepEqual(formatStyleEntry('sampleCount', 10), { kind: 'text', text: '10 decisions' });
    assert.deepEqual(formatStyleEntry('sentenceCount', 96), { kind: 'text', text: '96 sentences' });
  });

  it('L2: booleans and long numbers are formatted; internal measures are hidden', () => {
    assert.deepEqual(formatStyleEntry('usesBullets', true), { kind: 'text', text: 'Yes' });
    assert.deepEqual(formatStyleEntry('avgSentenceLength', 7.15625), { kind: 'text', text: '7 words' });
    assert.deepEqual(formatStyleEntry('punctuationDensity', 0.02), { kind: 'hide' });
    assert.deepEqual(formatStyleEntry('directness', 0.66), { kind: 'meter', value: 0.66 });
  });

  it('L3: detects the repeated summary', () => {
    const s = 'Communicates in modular signals.';
    assert.equal(isDuplicateSummary({ bioSummary: s }, { synthesis: { summary: s } }), true);
    assert.equal(isDuplicateSummary({ bioSummary: 'Other.' }, { synthesis: { summary: s } }), false);
    assert.equal(isDuplicateSummary(null, null), false);
  });

  it('L5: trait confidence reads as a level, not false precision', () => {
    assert.equal(traitConfidenceText(0.52, 5), 'Medium confidence, from 5 readings');
    assert.equal(traitConfidenceText(0.8, 1), 'High confidence, from 1 reading');
    assert.equal(traitConfidenceText(0.2, 3), 'Low confidence, from 3 readings');
  });
});
