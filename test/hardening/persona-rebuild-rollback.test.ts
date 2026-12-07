import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  groupTimeline,
  planRebuildRollback,
  rebuildIdOf,
  rebuildTag,
  rollbackIdOf,
  type LogRow,
} from '../../src/lib/persona/rebuild-log.ts';

// R9 · undo a whole rebuild.

const ID = 'rb-1';
const OTHER = 'rb-2';

const snapshot = (traitValue: number, confidence: number, evidenceCount: number) => ({ traitValue, confidence, evidenceCount });

function rebuildRows(id: string, at: number): LogRow[] {
  const reason = rebuildTag(id);
  return [
    { id: `${id}-w`, changedField: 'writingStyle', oldValue: { sentenceCount: 2 }, newValue: { sentenceCount: 9 }, reason, confidenceDelta: 0, createdAt: at },
    { id: `${id}-c`, changedField: 'communicationStyle', oldValue: { tone: 'warm' }, newValue: { tone: 'direct' }, reason, confidenceDelta: 0, createdAt: at },
    { id: `${id}-d`, changedField: 'decisionStyle', oldValue: { mode: 'adaptive' }, newValue: { mode: 'operator' }, reason, confidenceDelta: 0, createdAt: at },
    { id: `${id}-k`, changedField: 'confidence', oldValue: { confidenceScore: 0.5 }, newValue: { confidenceScore: 0.56 }, reason, confidenceDelta: 0.06, createdAt: at },
    { id: `${id}-t1`, changedField: 'trait:verbosity', oldValue: snapshot(0.4, 0.5, 2), newValue: snapshot(0.45, 0.6, 3), reason, confidenceDelta: 0.1, createdAt: at },
    { id: `${id}-t2`, changedField: 'trait:momentum', oldValue: { absent: true }, newValue: snapshot(0.5, 0.5, 1), reason, confidenceDelta: 0.5, createdAt: at },
  ];
}

describe('rebuild tags', () => {
  it('parses the rebuild id from a rebuild reason', () => {
    assert.equal(rebuildIdOf(rebuildTag('abc')), 'abc');
  });

  it('old rows and other reasons carry no rebuild id', () => {
    assert.equal(rebuildIdOf('persona_rebuild'), null);
    assert.equal(rebuildIdOf('rollback'), null);
    assert.equal(rebuildIdOf('scheduled_evolution:deadbeef'), null);
    assert.equal(rebuildIdOf(null), null);
  });

  it('parses the rebuild id a rollback group was written for', () => {
    assert.equal(rollbackIdOf(`rollback:${ID}`), ID);
    assert.equal(rollbackIdOf('rollback'), null);
  });
});

describe('groupTimeline: rows from one rebuild appear together', () => {
  it('groups every row of a rebuild under one entry and keeps single rows as they are', () => {
    const older = { id: 'old', changedField: 'writingStyle', oldValue: {}, newValue: {}, reason: 'persona_rebuild', confidenceDelta: 0, createdAt: 1 };
    const rows = [...rebuildRows(ID, 5), older];
    const entries = groupTimeline(rows);
    const group = entries.find((e) => e.kind === 'rebuild' && e.rebuildId === ID);
    assert.ok(group && group.kind === 'rebuild');
    assert.equal(group.rows.length, 6);
    assert.equal(entries.filter((e) => e.kind === 'row').length, 1);
  });

  it('keeps two rebuilds apart', () => {
    const entries = groupTimeline([...rebuildRows(ID, 5), ...rebuildRows(OTHER, 4)]);
    const groups = entries.filter((e) => e.kind === 'rebuild');
    assert.equal(groups.length, 2);
  });
});

describe('planRebuildRollback: undo one rebuild as a group', () => {
  it('restores the three style fields from the values before the rebuild', () => {
    const plan = planRebuildRollback(ID, rebuildRows(ID, 5));
    assert.equal(plan.ok, true);
    if (!plan.ok) return;
    const byField = Object.fromEntries(plan.fields.map((f) => [f.field, f.value]));
    assert.deepEqual(byField, {
      writingStyle: { sentenceCount: 2 },
      communicationStyle: { tone: 'warm' },
      decisionStyle: { mode: 'adaptive' },
    });
  });

  it('reverses the logged confidence delta of the rebuild', () => {
    const plan = planRebuildRollback(ID, rebuildRows(ID, 5));
    assert.ok(plan.ok);
    if (plan.ok) assert.equal(plan.confidenceDelta, 0.06);
  });

  it('restores every trait to its value, confidence and evidence count before the rebuild', () => {
    const plan = planRebuildRollback(ID, rebuildRows(ID, 5));
    assert.ok(plan.ok);
    if (!plan.ok) return;
    const verbosity = plan.traits.find((t) => t.traitName === 'verbosity');
    assert.deepEqual(verbosity?.restore, snapshot(0.4, 0.5, 2));
  });

  it('a trait that did not exist before the rebuild is removed by the rollback', () => {
    const plan = planRebuildRollback(ID, rebuildRows(ID, 5));
    assert.ok(plan.ok);
    if (!plan.ok) return;
    const momentum = plan.traits.find((t) => t.traitName === 'momentum');
    assert.equal(momentum?.restore, null);
  });

  it('does not touch rows of another rebuild', () => {
    const plan = planRebuildRollback(ID, [...rebuildRows(ID, 5), ...rebuildRows(OTHER, 4)]);
    assert.ok(plan.ok);
    if (!plan.ok) return;
    assert.equal(plan.traits.length, 2);
    assert.equal(plan.fields.length, 3);
  });

  it('reports not_found for an unknown rebuild', () => {
    const plan = planRebuildRollback('missing', rebuildRows(ID, 5));
    assert.deepEqual(plan, { ok: false, reason: 'not_found' });
  });

  it('refuses to roll back the same rebuild twice', () => {
    const rolledBack = [
      ...rebuildRows(ID, 5),
      { id: 'rb', changedField: 'writingStyle', oldValue: {}, newValue: {}, reason: `rollback:${ID}`, confidenceDelta: -0.06, createdAt: 6 },
    ];
    assert.deepEqual(planRebuildRollback(ID, rolledBack), { ok: false, reason: 'already_rolled_back' });
  });
});

describe('describeReason: readable timeline labels', () => {
  it('turns raw tags into labels', async () => {
    const { describeReason } = await import('../../src/lib/persona/rebuild-log.ts');
    assert.equal(describeReason(`persona_rebuild:${ID}`), 'Rebuild');
    assert.equal(describeReason(`rollback:${ID}`), 'Rolled back');
    assert.equal(describeReason('scheduled_evolution:deadbeef'), 'Daily refresh');
    assert.equal(describeReason('brain_feedback:accepted'), 'Brain feedback: accepted');
    assert.equal(describeReason(null), 'No reason recorded');
  });
});
