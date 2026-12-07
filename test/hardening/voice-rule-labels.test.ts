import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { VOICE_SKILL_SNAPSHOT, VOICE_SKILL_SYNCED_ON } from '../../src/lib/persona/voice/generated/skill.generated.ts';
import {
  APP_FALLBACK_LINES,
  buildVoiceRegistry,
  candidateQuestions,
  countByLabel,
  isConfirmedRule,
  readLabelCell,
  ruleById,
} from '../../src/lib/persona/voice/ruleRegistry.ts';
import { checkVoiceOutput, DEFAULT_VOICE_RULES } from '../../src/lib/persona/voice/outputCheck.ts';
import { buildPersonaBlock } from '../../src/lib/output/persona-block.ts';

const RULES = buildVoiceRegistry(VOICE_SKILL_SNAPSHOT, VOICE_SKILL_SYNCED_ON);

describe('IP3: every rule carries a label, source and date', () => {
  it('every rule has a label, a source and a date', () => {
    for (const r of RULES) {
      assert.ok(['confirmed', 'observed', 'candidate', 'waiting-on-samples'].includes(r.label), r.id);
      assert.ok(r.source.length > 0, `${r.id} has a source`);
      assert.match(r.date, /^\d{4}-\d{2}-\d{2}$/, `${r.id} has a date`);
    }
  });

  it('V-01 to V-06 are confirmed and in force; V-06 dates from the owner, 2026-11-16', () => {
    for (const id of ['V-01', 'V-02', 'V-03', 'V-04', 'V-05', 'V-06']) {
      assert.equal(ruleById(RULES, id)?.label, 'confirmed', id);
      assert.equal(isConfirmedRule(RULES, id), true, id);
    }
    assert.equal(ruleById(RULES, 'V-06')?.date, '2026-11-16');
    assert.equal(ruleById(RULES, 'V-06')?.dateKind, 'ruling');
  });

  it('readLabelCell reads label, source and date from the skill wording', () => {
    assert.deepEqual(readLabelCell('confirmed (owner, 2026-11-16)'), { label: 'confirmed', source: 'owner', date: '2026-11-16' });
    assert.equal(readLabelCell('waiting on samples').label, 'waiting-on-samples');
    assert.equal(readLabelCell('candidate (source)').label, 'candidate');
  });

  it('a candidate is never confirmed, even when the skill wording mentions the owner', () => {
    const c = ruleById(RULES, 'C-07');
    assert.equal(c?.label, 'candidate');
    assert.equal(isConfirmedRule(RULES, 'C-07'), false);
  });

  it('C-15 is kept as a record and marked rejected, never open', () => {
    assert.equal(ruleById(RULES, 'C-15')?.status, 'rejected');
    assert.equal(candidateQuestions(RULES).some((q) => q.ruleId === 'C-15'), false);
  });
});

describe('IP3: the output check flags only confirmed rules; candidates come back as questions', () => {
  it('flags a dash under the confirmed V-03', () => {
    const r = checkVoiceOutput('We cut scope — then shipped.');
    assert.equal(r.pass, false);
    assert.equal(r.reasons[0].rule.slice(0, 4), 'V-03');
  });

  it('when V-03 is not confirmed, the same dash is asked as a question and never fails', () => {
    const rules = RULES.map((r) => (r.id === 'V-03' ? { ...r, label: 'candidate' as const, status: 'open' as const } : r));
    const r = checkVoiceOutput('We cut scope — then shipped.', undefined, rules);
    assert.equal(r.pass, true);
    assert.equal(r.reasons.length, 0);
    assert.ok(r.questions.some((q) => q.rule.startsWith('V-03') && q.label === 'candidate'));
  });

  it('a candidate filler word is a question, never a failure', () => {
    const r = checkVoiceOutput('Our innovative process holds.', undefined, DEFAULT_VOICE_RULES);
    assert.equal(r.pass, true);
    assert.ok(r.questions.some((q) => q.found.toLowerCase().startsWith('innovative')));
  });
});

describe('IP9: the candidates and proposals are in as labelled candidates', () => {
  it('C-01 to C-27 are all present, each a candidate', () => {
    for (let i = 1; i <= 27; i += 1) {
      const id = `C-${String(i).padStart(2, '0')}`;
      const r = ruleById(RULES, id);
      assert.ok(r, `${id} present`);
      assert.equal(r.label, 'candidate', id);
      assert.equal(r.kind, 'candidate', id);
    }
  });

  it('P-01 to P-05 are present as candidates, never confirmed', () => {
    for (let i = 1; i <= 5; i += 1) {
      const id = `P-0${i}`;
      const r = ruleById(RULES, id);
      assert.ok(r, `${id} present`);
      assert.equal(r.label, 'candidate', id);
      assert.equal(r.kind, 'proposal', id);
    }
  });

  it('R-011 is in as a scope candidate that confirms nothing', () => {
    const r = ruleById(RULES, 'R-011');
    assert.equal(r?.kind, 'scope');
    assert.equal(r?.label, 'candidate');
    assert.match(r?.source ?? '', /confirms no rule/);
  });

  it('owner questions list the open candidates only', () => {
    const qs = candidateQuestions(RULES);
    assert.ok(qs.some((q) => q.ruleId === 'C-16'));
    assert.equal(qs.some((q) => q.ruleId === 'C-07'), false, 'C-07 is no for now (R-018, delegated)');
    assert.ok(qs.some((q) => q.ruleId === 'R-011'));
    assert.equal(qs.some((q) => q.ruleId === 'C-01'), false, 'C-01 was confirmed as V-07 to V-11');
    assert.equal(qs.some((q) => q.ruleId === 'C-20'), false, 'C-20 is no for now');
    assert.equal(qs.some((q) => q.ruleId === 'P-01'), false, 'P-01 was accepted (R-013)');
    assert.equal(qs.filter((q) => /^C-/.test(q.ruleId)).length, 6);
    assert.equal(qs.some((q) => q.ruleId.startsWith('V-')), false);
    assert.equal(qs.some((q) => q.ruleId === 'C-27'), false, 'C-27 is covered by V-04');
  });

  it('counts by label add up to the whole registry', () => {
    const c = countByLabel(RULES);
    assert.equal(c.confirmed + c.observed + c.candidate + c['waiting-on-samples'], RULES.length);
  });
});

describe('IP8: the unconfirmed persona lines are candidates, kept as the fallback', () => {
  it('the three voice lines and the resolver default are candidates with the fallback use', () => {
    const app = RULES.filter((r) => r.kind === 'app-line');
    assert.equal(app.length, 4);
    for (const r of app) {
      assert.equal(r.label, 'candidate', r.id);
      assert.equal(r.usedAs, 'fallback', r.id);
    }
  });

  it('the fallback lines are emitted only when there is no persona', () => {
    const block = buildPersonaBlock({ profile: null, patterns: [], traits: [] });
    assert.ok(block.includes(APP_FALLBACK_LINES.tone));
    assert.ok(block.includes(APP_FALLBACK_LINES.guardrails));
    assert.ok(block.includes(APP_FALLBACK_LINES.format));
    const full = buildPersonaBlock({
      profile: { displayName: 'X', communicationStyle: { directness: 0.1 }, writingStyle: {}, decisionStyle: {} },
      patterns: [],
      traits: [],
    });
    assert.ok(!full.includes(APP_FALLBACK_LINES.format), 'IP8: no format line with a persona');
    assert.ok(!full.includes(APP_FALLBACK_LINES.guardrails), 'IP8: no guardrail line with a persona');
  });

  it('the candidate lines are reported as questions, not as rules', () => {
    const qs = candidateQuestions(RULES);
    assert.ok(qs.some((q) => q.ruleId === 'APP-01'));
  });
});
