import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { addScrubCounts, emptyScrubCounts, scrubOverallConfidence } from '../../src/lib/persona/voice/snapshotScrub.ts';

const OLD = {
  capturedAt: '2026-12-06',
  source: 'Identity Prism skill export',
  style: { confidenceScore: 0.98, writingStyle: { sentenceCount: 64 }, communicationStyle: { directness: 0.23 } },
  traits: [{ traitName: 'directness', traitValue: 0.58, confidence: 0.52, evidenceCount: 6 }],
  confidence: { overallPersonaScore: { value: 0.98, note: 'x' }, perMode: [{ mode: 'email', level: 'low' }] },
  timeline: [
    { createdAt: '2026-12-06T02:00:00.000Z', reason: 'scheduled_evolution', confidenceDelta: 0 },
    { createdAt: '2026-12-06T01:59:00.000Z', reason: 'persona_rebuild', confidenceDelta: 0.026 },
    { createdAt: '2026-12-05T01:59:00.000Z', reason: 'persona_rebuild' },
  ],
};

// Owner ruling, 2026-12-07: clear the overall figure in old stored snapshots.
describe('scrub of the overall confidence in a stored snapshot', () => {
  it('removes exactly the three things and counts them', () => {
    const r = scrubOverallConfidence(OLD);
    assert.equal(r.changed, true);
    assert.deepEqual(r.removed, { styleConfidenceScore: 1, overallPersonaScore: 1, timelineConfidenceDelta: 2 });
    assert.doesNotMatch(JSON.stringify(r.snapshot), /confidenceScore|overallPersonaScore|confidenceDelta|0\.98|0\.026/);
  });

  it('touches nothing else', () => {
    const out = scrubOverallConfidence(OLD).snapshot as typeof OLD;
    assert.deepEqual(out.style, { writingStyle: { sentenceCount: 64 }, communicationStyle: { directness: 0.23 } });
    assert.deepEqual(out.traits, OLD.traits, 'per-trait confidence is not the overall figure and stays');
    assert.deepEqual(out.confidence, { perMode: [{ mode: 'email', level: 'low' }] });
    assert.deepEqual(out.timeline, [
      { createdAt: '2026-12-06T02:00:00.000Z', reason: 'scheduled_evolution' },
      { createdAt: '2026-12-06T01:59:00.000Z', reason: 'persona_rebuild' },
      { createdAt: '2026-12-05T01:59:00.000Z', reason: 'persona_rebuild' },
    ]);
    assert.equal(out.capturedAt, OLD.capturedAt);
    assert.deepEqual(Object.keys(out), Object.keys(OLD));
  });

  it('does not change its input', () => {
    const before = JSON.stringify(OLD);
    scrubOverallConfidence(OLD);
    assert.equal(JSON.stringify(OLD), before);
  });

  it('is safe to run twice', () => {
    const once = scrubOverallConfidence(OLD).snapshot;
    const twice = scrubOverallConfidence(once);
    assert.equal(twice.changed, false);
    assert.equal(twice.snapshot, once);
    assert.deepEqual(twice.removed, emptyScrubCounts());
  });

  it('counts a key that holds null, and leaves odd shapes alone without throwing', () => {
    assert.equal(scrubOverallConfidence({ style: { confidenceScore: null } }).removed.styleConfidenceScore, 1);
    for (const odd of [null, undefined, 'text', 7, [], { style: 'x', confidence: [], timeline: 'y' }, { timeline: [null, 3, 'a'] }]) {
      const r = scrubOverallConfidence(odd);
      assert.equal(r.changed, false);
      assert.equal(r.snapshot, odd);
    }
  });

  it('adds row counts into a total', () => {
    const t = addScrubCounts(scrubOverallConfidence(OLD).removed, scrubOverallConfidence(OLD).removed);
    assert.deepEqual(t, { styleConfidenceScore: 2, overallPersonaScore: 2, timelineConfidenceDelta: 4 });
  });
});
