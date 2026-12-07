import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { applyTraitFeedback, traitForMode, TRAIT_BASELINE } from '../../src/lib/intelligence/trait-feedback.ts';

// R10 · brain feedback moves the trait that belongs to the decision's mode.

describe('traitForMode', () => {
  it('founder moves founder_drive', () => assert.equal(traitForMode('founder'), 'founder_drive'));
  it('architect moves system_thinking', () => assert.equal(traitForMode('architect'), 'system_thinking'));
  it('operator moves momentum', () => assert.equal(traitForMode('operator'), 'momentum'));
  it('an unknown mode moves no trait', () => assert.equal(traitForMode('adaptive'), null));
});

describe('applyTraitFeedback: accepted and rejected on each mode trait', () => {
  for (const mode of ['founder', 'architect', 'operator']) {
    it(`${mode}: accepted raises its trait and rejected lowers it`, () => {
      assert.ok(traitForMode(mode), 'mode has a trait');
      assert.ok(applyTraitFeedback({ current: 0.6, feedbackType: 'accepted' }) > 0.6);
      assert.ok(applyTraitFeedback({ current: 0.6, feedbackType: 'rejected' }) < 0.6);
    });
  }

  it('a rejected decision on a missing trait creates it at 0.5, then lowers it', () => {
    assert.equal(TRAIT_BASELINE, 0.5);
    assert.ok(Math.abs(applyTraitFeedback({ current: null, feedbackType: 'rejected' }) - 0.4) < 1e-9);
  });

  it('an accepted decision on a missing trait creates it at 0.5, then raises it', () => {
    assert.ok(applyTraitFeedback({ current: null, feedbackType: 'accepted' }) > 0.5);
  });

  it('ignored feedback leaves the trait where it is', () => {
    assert.equal(applyTraitFeedback({ current: 0.7, feedbackType: 'ignored' }), 0.7);
  });
});

describe('applyTraitFeedback: scores stay between 0 and 1', () => {
  it('50 accepted events cap at 1, never above', () => {
    let score: number | null = null;
    for (let i = 0; i < 50; i++) score = applyTraitFeedback({ current: score, feedbackType: 'accepted' });
    assert.equal(score, 1);
  });

  it('50 rejected events floor at 0, never below', () => {
    let score: number | null = null;
    for (let i = 0; i < 50; i++) score = applyTraitFeedback({ current: score, feedbackType: 'rejected' });
    assert.equal(score, 0);
  });

  it('a value written from outside the range is clamped on the next event', () => {
    assert.equal(applyTraitFeedback({ current: 1.4, feedbackType: 'accepted' }), 1);
    assert.equal(applyTraitFeedback({ current: -0.3, feedbackType: 'rejected' }), 0);
  });
});
