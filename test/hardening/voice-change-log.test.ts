import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { appendChanges, applyRollbacks, diffRules, planRollback, rulingFor, type RuleChange } from '../../src/lib/persona/voice/ruleChangeLog.ts';
import type { VoiceRule } from '../../src/lib/persona/voice/ruleRegistry.ts';

const rule = (over: Partial<VoiceRule> = {}): VoiceRule => ({
  id: 'C-99',
  kind: 'candidate',
  text: 'Plain words.',
  label: 'candidate',
  source: 'a document',
  date: '2026-12-01',
  dateKind: 'recorded',
  status: 'open',
  ...over,
});

describe('SK5: every change to a label or text is logged with its date and ruling', () => {
  it('diffRules finds a label change and a text change', () => {
    const prev = [rule()];
    const next = [rule({ label: 'observed', text: 'Plain words, short.' })];
    const d = diffRules(prev, next);
    assert.deepEqual(d.map((c) => c.field).sort(), ['label', 'text']);
  });

  it('a change that makes a candidate observed needs a ruling and is refused without one', () => {
    const prev = [rule()];
    const next = [rule({ label: 'observed' })];
    const r = appendChanges([], prev, next, { date: '2026-12-08', source: 'test' });
    assert.equal(r.added.length, 0, 'nothing appended');
    assert.equal(r.missingRuling.length, 1);
  });

  it('the same change is logged once the ruling is given, with its date and ruling', () => {
    const prev = [rule()];
    const next = [rule({ label: 'observed' })];
    const r = appendChanges([], prev, next, { date: '2026-12-08', source: 'test', ruling: 'R-012' });
    assert.equal(r.log.length, 1);
    assert.equal(r.log[0].date, '2026-12-08');
    assert.equal(r.log[0].ruling, 'R-012');
    assert.equal(r.log[0].id, 'RC-0001');
  });

  it('a change to a candidate needs no ruling, and says so in the log', () => {
    const prev = [rule()];
    const next = [rule({ text: 'Different words.' })];
    const r = appendChanges([], prev, next, { date: '2026-12-08', source: 'sync' });
    assert.equal(r.log[0].ruling, 'none needed: not a confirmed or observed rule');
  });

  it('a rule the skill cites a ruling for carries that ruling', () => {
    const r11 = rule({ id: 'R-011', source: 'Owner ruling R-011 (2026-12-07)', label: 'confirmed' });
    assert.equal(rulingFor({ ruleId: 'X', field: 'text', from: 'a', to: 'b' }, r11), 'R-011');
  });

  it('the log only grows: ids keep counting from the last entry', () => {
    const prev = [rule()];
    const first = appendChanges([], prev, [rule({ text: 'x' })], { date: '2026-12-08', source: 't' });
    const second = appendChanges(first.log, [rule({ text: 'x' })], [rule({ text: 'y' })], { date: '2026-12-09', source: 't' });
    assert.deepEqual(second.log.map((c) => c.id), ['RC-0001', 'RC-0002']);
  });
});

describe('SK5: a change can be rolled back, once, and the rollback is logged', () => {
  const base: RuleChange = { id: 'RC-0001', date: '2026-12-08', ruleId: 'C-99', field: 'label', from: 'candidate', to: 'observed', ruling: 'R-012', source: 'test' };

  it('a rollback restores the earlier value and is itself a log entry', () => {
    const plan = planRollback([base], 'RC-0001', { date: '2026-12-09', ruling: 'owner, 2026-12-09' });
    assert.equal(plan.ok, true);
    if (!plan.ok) return;
    assert.equal(plan.entry.id, 'RC-0002');
    assert.equal(plan.entry.from, 'observed');
    assert.equal(plan.entry.to, 'candidate');
    assert.equal(plan.entry.rollbackOf, 'RC-0001');
    const pinned = applyRollbacks([rule({ label: 'observed' })], [base, plan.entry]);
    assert.equal(pinned.rules[0].label, 'candidate');
    assert.deepEqual(pinned.applied, ['RC-0002']);
  });

  it('a change can be rolled back only once', () => {
    const plan = planRollback([base], 'RC-0001', { date: '2026-12-09', ruling: 'owner' });
    assert.equal(plan.ok, true);
    if (!plan.ok) return;
    const again = planRollback([base, plan.entry], 'RC-0001', { date: '2026-12-10', ruling: 'owner' });
    assert.equal(again.ok, false);
  });

  it('a rollback needs a ruling or request behind it', () => {
    assert.equal(planRollback([base], 'RC-0001', { date: '2026-12-09', ruling: '  ' }).ok, false);
  });

  it('an unknown change cannot be rolled back', () => {
    assert.equal(planRollback([base], 'RC-9999', { date: '2026-12-09', ruling: 'owner' }).ok, false);
  });

  it('a rollback whose rule has moved on in the skill is reported stale, not applied', () => {
    const plan = planRollback([base], 'RC-0001', { date: '2026-12-09', ruling: 'owner' });
    if (!plan.ok) throw new Error('setup');
    const moved = applyRollbacks([rule({ label: 'candidate' })], [base, plan.entry]);
    assert.deepEqual(moved.stale, ['RC-0002']);
    assert.equal(moved.rules[0].label, 'candidate');
  });
});
