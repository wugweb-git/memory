import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DECAY_FLOOR,
  REBUILD_CONFIDENCE_SCALE,
  decayStep,
  feedbackConfidenceDelta,
  meanAbsTraitChange,
  rebuildConfidenceDelta,
  rollbackConfidence,
} from '../../src/lib/persona/confidence.ts';

// R4 · confidence means consistent human evidence.

const clamp01 = (n: number) => Math.max(0, Math.min(1, n));
const READING = { execution_focus: 0.7, analytical_depth: 0.5, verbosity: 0.4, abstraction_preference: 0.3, directness: 0.6, urgency_bias: 0.2 };

describe('rebuildConfidenceDelta: one update per rebuild', () => {
  it('ten identical rebuilds raise confidence by under 0.2 in total', () => {
    let confidence = 0.5;
    let before: Record<string, number> | null = null;
    for (let i = 0; i < 10; i++) {
      confidence = clamp01(confidence + rebuildConfidenceDelta({ evidenceStrength: 1, traitBefore: before, traitAfter: READING }));
      before = READING;
    }
    const total = confidence - 0.5;
    assert.ok(total > 0, `confidence should rise, rose ${total}`);
    assert.ok(total < 0.2, `ten identical rebuilds rose ${total}`);
  });

  it('a single rebuild adds at most REBUILD_CONFIDENCE_SCALE', () => {
    const d = rebuildConfidenceDelta({ evidenceStrength: 1, traitBefore: READING, traitAfter: READING });
    assert.ok(Math.abs(d - REBUILD_CONFIDENCE_SCALE) < 1e-9, `delta ${d}`);
  });

  it('disagreeing readings raise confidence less than agreeing ones', () => {
    const before = { execution_focus: 0.6, verbosity: 0.4 };
    const agreeing = { execution_focus: 0.62, verbosity: 0.41 };
    const disagreeing = { execution_focus: 0.1, verbosity: 0.95 };
    const up = rebuildConfidenceDelta({ evidenceStrength: 0.8, traitBefore: before, traitAfter: agreeing });
    const down = rebuildConfidenceDelta({ evidenceStrength: 0.8, traitBefore: before, traitAfter: disagreeing });
    assert.ok(down < up, `disagreeing ${down} should be below agreeing ${up}`);
  });

  it('weak evidence raises confidence less than strong evidence', () => {
    const weak = rebuildConfidenceDelta({ evidenceStrength: 0.45, traitBefore: READING, traitAfter: READING });
    const strong = rebuildConfidenceDelta({ evidenceStrength: 0.9, traitBefore: READING, traitAfter: READING });
    assert.ok(weak < strong);
  });

  it('mean absolute trait change ignores traits with no prior value', () => {
    assert.equal(meanAbsTraitChange({ a: 0.2 }, { a: 0.5, b: 0.9 }), 0.3);
    assert.equal(meanAbsTraitChange(null, { a: 0.5 }), null);
  });
});

describe('rollbackConfidence: undo a rebuild by its logged delta', () => {
  it('lowers confidence by the logged delta', () => {
    assert.ok(Math.abs(rollbackConfidence(0.62, 0.02) - 0.6) < 1e-9);
  });

  it('a rebuild followed by its rollback returns confidence to where it started', () => {
    const d = rebuildConfidenceDelta({ evidenceStrength: 0.9, traitBefore: null, traitAfter: READING });
    const after = clamp01(0.5 + d);
    assert.ok(Math.abs(rollbackConfidence(after, d) - 0.5) < 1e-9);
  });

  it('never goes below zero', () => {
    assert.equal(rollbackConfidence(0.01, 0.5), 0);
  });
});

describe('feedbackConfidenceDelta: brain feedback moves confidence only on accept or reject', () => {
  it('ignored feedback changes nothing', () => {
    assert.equal(feedbackConfidenceDelta('ignored'), 0);
  });

  it('accepted raises and rejected lowers confidence', () => {
    assert.ok(feedbackConfidenceDelta('accepted') > 0);
    assert.ok(feedbackConfidenceDelta('rejected') < 0);
  });
});

describe('decayStep: weekly decay without new evidence', () => {
  it('30 days without new evidence lowers confidence', () => {
    const r = decayStep({ confidence: 0.8, daysSinceEvidence: 30, decayStepsApplied: 0 });
    assert.equal(r.steps, 4);
    assert.ok(Math.abs(r.delta - -0.04) < 1e-9, `delta ${r.delta}`);
    assert.ok(r.next < 0.8);
  });

  it('applies at most one step per elapsed week (not every day)', () => {
    assert.equal(decayStep({ confidence: 0.8, daysSinceEvidence: 6, decayStepsApplied: 0 }).steps, 0);
    assert.equal(decayStep({ confidence: 0.8, daysSinceEvidence: 14, decayStepsApplied: 1 }).steps, 1);
  });

  it('stops at the floor', () => {
    assert.equal(DECAY_FLOOR, 0.3);
    assert.equal(decayStep({ confidence: 0.32, daysSinceEvidence: 90, decayStepsApplied: 0 }).next, 0.3);
    assert.equal(decayStep({ confidence: 0.3, daysSinceEvidence: 90, decayStepsApplied: 0 }).delta, 0);
  });
});

// R8 · the evidence gate can trigger: it measures the source text, not the strength formula.
import { sourceGateWeight, SOURCE_GATE_CHARS, WEAK_EVIDENCE_FLOOR } from '../../src/lib/persona/confidence.ts';

describe('sourceGateWeight: weak human text is blocked by the 0.4 gate', () => {
  it('text under 400 characters is below the gate and does not change the persona', () => {
    assert.equal(SOURCE_GATE_CHARS, 1000);
    assert.equal(WEAK_EVIDENCE_FLOOR, 0.4);
    assert.ok(sourceGateWeight(300) < WEAK_EVIDENCE_FLOOR);
  });

  it('text of 400 characters or more passes the gate', () => {
    assert.ok(sourceGateWeight(400) >= WEAK_EVIDENCE_FLOOR);
    assert.ok(sourceGateWeight(2231) >= WEAK_EVIDENCE_FLOOR);
  });

  it('the weight is capped at 1', () => {
    assert.equal(sourceGateWeight(50_000), 1);
  });
});
