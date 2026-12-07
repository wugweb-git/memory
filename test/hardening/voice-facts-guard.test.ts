import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { compareFacts, listFacts } from '../../src/lib/persona/voice/factGuard.ts';
import { enforcePersonaStyle } from '../../src/lib/persona/style.ts';

// IP7: facts first. Every number, quote and scope word survives the style pass, or the edit is refused.

describe('IP7: listing the facts', () => {
  it('lists numbers, quoted strings and scope words', () => {
    const f = listFacts('We cut 40% of scope for all 3 teams, "never late", every time.');
    const kinds = f.map((x) => `${x.kind}:${x.text}`);
    assert.ok(kinds.includes('number:40%'));
    assert.ok(kinds.includes('number:3'));
    assert.ok(kinds.includes('quote:never late'));
    assert.ok(kinds.includes('scope word:all'));
    assert.ok(kinds.includes('scope word:every'));
  });

  it('a decimal stays one fact', () => {
    assert.deepEqual(listFacts('Latency was 3.5 ms.').filter((f) => f.kind === 'number').map((f) => f.text), ['3.5']);
  });
});

describe('IP7: re-checking after an edit', () => {
  it('passes when the facts are unchanged', () => {
    assert.equal(compareFacts('Ship 3 releases in order to meet it.', 'Ship 3 releases to meet it.').ok, true);
  });

  it('reports a dropped number', () => {
    const c = compareFacts('Ship 3 releases.', 'Ship releases.');
    assert.equal(c.ok, false);
    assert.equal(c.lost[0].text, '3');
  });

  it('reports a changed number as lost and added', () => {
    const c = compareFacts('Cut 40% of scope.', 'Cut 30% of scope.');
    assert.equal(c.ok, false);
    assert.equal(c.lost[0].text, '40%');
    assert.equal(c.added[0].text, '30%');
  });

  it('a repeated number must still repeat', () => {
    assert.equal(compareFacts('3 teams and 3 sites', '3 teams and sites').ok, false);
  });

  it('a dropped scope word is caught', () => {
    assert.equal(compareFacts('We never ship late.', 'We ship late.').ok, false);
  });
});

describe('IP7: the style pass refuses an edit that changes or drops a fact', () => {
  it('a pass that drops "all" is refused and the content comes back as it was', () => {
    const input = 'Our review covers the work. We meet for all intents and purposes every week.';
    const r = enforcePersonaStyle({ content: input, confidence: 0.8, style: { directness: 0.8 } });
    assert.equal(r.reason, 'facts_changed_refused');
    assert.equal(r.content, input);
    assert.equal(r.applied, false);
  });

  it('a pass that keeps every fact still trims filler', () => {
    const r = enforcePersonaStyle({ content: 'We shipped 3 releases in order to meet the date.', confidence: 0.8, style: { directness: 0.8 } });
    assert.equal(r.reason, 'style_enforced');
    assert.match(r.content, /3 releases to meet/);
  });

  it('a bullet conversion that splits a decimal is refused', () => {
    const input = 'Latency fell to 3.5 ms. Cut scope.';
    const r = enforcePersonaStyle({ content: input, confidence: 0.8, style: { structure: 'bulleted' } });
    assert.equal(r.reason, 'facts_changed_refused');
    assert.equal(r.content, input);
  });
});
