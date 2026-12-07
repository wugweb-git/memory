import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  VOICE_SUMMARY_JOB,
  buildVoicePrompt,
  parseVoiceSummary,
  voiceSummaryFromResult,
} from '../../src/lib/persona/voice-summary.ts';

// D8 · the voice summary draws from the daily "summary" budget, and falls back to heuristics when skipped.

const input = {
  tone: { directness: 0.6 },
  structure: { avgSentenceLength: 14 },
  traits: [{ traitName: 'directness', traitValue: 0.6 }],
  topSignals: ['decision'],
  sample: 'x'.repeat(2000),
};

describe('voice summary budget', () => {
  it('is charged to the background summary budget, not the interactive ones', () => {
    assert.equal(VOICE_SUMMARY_JOB, 'summary');
  });

  it('a skipped (over-budget) call gives no summary, so the heuristics stand alone', () => {
    assert.equal(voiceSummaryFromResult({ skipped: true }), null);
  });

  it('a completed call returns the parsed summary, even inside code fences', () => {
    const text = '```json\n{"summary":"Direct and concise.","voice":"direct, plain","strengths":["ships fast"]}\n```';
    assert.deepEqual(voiceSummaryFromResult({ skipped: false, text }), {
      summary: 'Direct and concise.',
      voice: 'direct, plain',
      strengths: ['ships fast'],
    });
  });

  it('an answer without JSON gives no summary', () => {
    assert.equal(parseVoiceSummary('Sorry, I cannot help with that.'), null);
    assert.equal(voiceSummaryFromResult({ skipped: false, text: '' }), null);
  });
});

describe('buildVoicePrompt', () => {
  it('includes the evidence and caps the writing sample at 1,500 characters', () => {
    const prompt = buildVoicePrompt(input);
    assert.ok(prompt.includes('Dominant signal types: decision'));
    assert.ok(prompt.includes('x'.repeat(1500)));
    assert.ok(!prompt.includes('x'.repeat(1501)));
  });
});
