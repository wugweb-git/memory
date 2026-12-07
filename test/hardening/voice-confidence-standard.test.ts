import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  MIN_BLIND_TEST_ITEMS,
  MIN_EXAMPLES_FOR_MEDIUM,
  isBlindTestPass,
  modeConfidenceLevel,
  traitConfidenceLevel,
} from '../../src/lib/persona/voice/confidenceStandard.ts';
import { VOICE_MODES, VOICE_MODE_KEYS, isVoiceModeKey } from '../../src/lib/persona/voice/modes.ts';

describe('shared voice confidence standard', () => {
  it('is low under three counted examples', () => {
    assert.equal(MIN_EXAMPLES_FOR_MEDIUM, 3);
    for (const n of [0, 1, 2]) assert.equal(modeConfidenceLevel(n), 'low');
  });

  it('is medium at three or more without a blind test', () => {
    for (const n of [3, 4, 50, 5000]) assert.equal(modeConfidenceLevel(n), 'medium');
    assert.equal(modeConfidenceLevel(3, { lastBlindTest: null }), 'medium');
  });

  const pass = { testedAt: '2026-12-01T00:00:00.000Z', items: 10, result: 'not_detected' as const };

  it('is high only after a stored blind test pass, and never below three examples', () => {
    assert.equal(modeConfidenceLevel(3, { lastBlindTest: pass }), 'high');
    assert.equal(modeConfidenceLevel(2, { lastBlindTest: pass }), 'low');
    assert.equal(modeConfidenceLevel(0, { lastBlindTest: pass }), 'low');
  });

  it('never reads a detected result, too few items or a bad date as a pass', () => {
    assert.equal(MIN_BLIND_TEST_ITEMS, 10);
    assert.equal(modeConfidenceLevel(5, { lastBlindTest: { ...pass, result: 'detected' } }), 'medium');
    assert.equal(modeConfidenceLevel(5, { lastBlindTest: { ...pass, items: 9 } }), 'medium');
    assert.equal(modeConfidenceLevel(5, { lastBlindTest: { ...pass, items: 10.5 } }), 'medium');
    assert.equal(modeConfidenceLevel(5, { lastBlindTest: { ...pass, testedAt: 'not a date' } }), 'medium');
    assert.equal(isBlindTestPass(pass), true);
    assert.equal(isBlindTestPass(null), false);
    // A bare claim is not a stored test.
    assert.equal(modeConfidenceLevel(5, { blindTestPassed: true } as never), 'medium');
  });

  it('treats bad counts as zero', () => {
    assert.equal(modeConfidenceLevel(-4), 'low');
    assert.equal(modeConfidenceLevel(Number.NaN), 'low');
    assert.equal(modeConfidenceLevel(Number.POSITIVE_INFINITY), 'low');
    assert.equal(modeConfidenceLevel(2.9), 'low');
  });

  it('gives a trait the same thresholds and never high', () => {
    assert.equal(traitConfidenceLevel(2), 'low');
    assert.equal(traitConfidenceLevel(3), 'medium');
    assert.equal(traitConfidenceLevel(900), 'medium');
  });
});

describe('the sixteen kinds of piece', () => {
  it('has the same keys, in the same order, as the voice skill', () => {
    assert.deepEqual(VOICE_MODE_KEYS, [
      'case-study', 'card', 'deck', 'linkedin-post', 'carousel', 'captions',
      'interface', 'chat', 'email', 'formal', 'spoken',
      'service-page', 'one-liner', 'critique', 'strategic', 'translated',
    ]);
    assert.equal(new Set(VOICE_MODE_KEYS).size, 16);
    assert.ok(VOICE_MODES.every((m) => m.name.length > 0));
  });

  it('recognises a mode key and nothing else', () => {
    assert.equal(isVoiceModeKey('linkedin-post'), true);
    assert.equal(isVoiceModeKey('linkedin'), false);
    assert.equal(isVoiceModeKey('unmapped'), false);
    assert.equal(isVoiceModeKey(null), false);
  });
});
