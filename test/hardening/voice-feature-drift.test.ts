import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { measureText } from '../../src/lib/persona/measure.ts';
import { lastStable, reportDrift, snapshotFromMeasure, type FeatureSnapshot } from '../../src/lib/persona/voice/featureDrift.ts';

// SK6: each new measure snapshot is compared with the last stable one.

const SAMPLE_A = [
  'Ship the fix before Friday. Cut the scope that does not pay off.',
  'We kept the team small because the work is narrow, and that choice has held for a year. Therefore the review is short.',
].join('\n\n');
const SAMPLE_B = [
  'The committee, having considered the submissions of the several interested parties over the course of the preceding quarter, has resolved that the proposal be referred for further and more detailed examination.',
  'Accordingly, the consultation period is extended, and any party wishing to be heard should notify the secretariat in writing.',
].join('\n\n');

const snap = (text: string, id: string, stable = false): FeatureSnapshot =>
  snapshotFromMeasure(measureText(text), { id, capturedAt: '2026-12-07', sampleIds: [id], stable });

describe('SK6: drift against the last stable snapshot', () => {
  it('with no stable snapshot, there is nothing to compare with and it says so', () => {
    const r = reportDrift(snap(SAMPLE_A, 'S-A'), []);
    assert.equal(r.heldSteady, null);
    assert.equal(r.comparedWith, null);
    assert.match(r.note, /No stable snapshot yet/);
  });

  it('the same text held against itself reports steady', () => {
    const base = snap(SAMPLE_A, 'S-A', true);
    const r = reportDrift(snap(SAMPLE_A, 'S-A2'), [base]);
    assert.equal(r.comparedWith, 'S-A');
    assert.equal(r.heldSteady, true);
    assert.deepEqual(r.moved, []);
  });

  it('a very different register moves features and reports it, feature by feature', () => {
    const base = snap(SAMPLE_A, 'S-A', true);
    const r = reportDrift(snap(SAMPLE_B, 'S-B'), [base]);
    assert.equal(r.heldSteady, false);
    assert.ok(r.moved.length > 0);
    assert.ok(r.checks.every((c) => typeof c.held === 'boolean'));
  });

  it('a snapshot is never compared with itself', () => {
    const a = snap(SAMPLE_A, 'S-A', true);
    assert.equal(reportDrift(a, [a]).comparedWith, null);
  });

  it('lastStable skips snapshots the owner has not marked stable', () => {
    const h = [snap(SAMPLE_A, 'S-1', true), snap(SAMPLE_B, 'S-2', false)];
    assert.equal(lastStable(h)?.id, 'S-1');
  });
});
