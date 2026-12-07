import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { enforcePersonaStyle } from '../../src/lib/persona/style.ts';
import { draftStyleFor, describeStyleChange } from '../../src/lib/output/draft-style.ts';

const linkedinDraft = 'We shipped the release in order to meet the date. Due to the fact that testing ran late, we cut scope.';

describe('R7: filler trimming runs on the live persona', () => {
  it('trims "in order to" and "due to the fact that" at directness 0.8', () => {
    const style = draftStyleFor('linkedin', { confidence: 0.8, directness: 0.8 });
    const r = enforcePersonaStyle({ content: linkedinDraft, ...style });
    assert.doesNotMatch(r.content, /in order to/i);
    assert.doesNotMatch(r.content, /due to the fact that/i);
    assert.match(r.content, /We shipped the release to meet the date\./);
    assert.match(r.content, /Because testing ran late/);
    assert.ok(r.changes.includes('trimmed_filler_phrases'));
  });

  it('capitalises a trimmed phrase that opens a sentence', () => {
    const r = enforcePersonaStyle({ content: 'In order to ship, we cut scope.', confidence: 0.8, style: { directness: 0.8 } });
    assert.equal(r.content, 'To ship, we cut scope.');
  });

  it('does nothing when the persona confidence is below 0.55', () => {
    const style = draftStyleFor('linkedin', { confidence: 0.3, directness: 0.9 });
    const r = enforcePersonaStyle({ content: linkedinDraft, ...style });
    assert.equal(r.content, linkedinDraft);
    assert.equal(r.applied, false);
    assert.equal(r.reason, 'low_confidence');
  });

  it('never rewrites passive voice; it only flags it', () => {
    const text = 'The report was approved by the board.';
    const style = draftStyleFor('linkedin', { confidence: 0.9, directness: 0.9 });
    const r = enforcePersonaStyle({ content: text, ...style });
    assert.equal(r.content, text);
    assert.ok(r.changes.some((c) => c.startsWith('flagged_')));
  });

  it('passes the real confidence and directness for a LinkedIn draft', () => {
    const style = draftStyleFor('linkedin', { confidence: 0.62, directness: 0.8 });
    assert.equal(style.confidence, 0.62);
    assert.equal(style.style?.directness, 0.8);
  });

  it('keeps the memo settings unchanged (fixed confidence, no directness trim)', () => {
    const style = draftStyleFor('memo', { confidence: 0.2, directness: 0.9 });
    assert.equal(style.confidence, 0.75);
    assert.equal(style.style?.directness, undefined);
    assert.equal(style.style?.verbosity, 'short');
    assert.equal(style.style?.structure, 'bulleted');
  });

  it('describes each change in plain words', () => {
    assert.equal(describeStyleChange('trimmed_filler_phrases'), 'Trimmed filler phrases.');
    assert.equal(describeStyleChange('flagged_2_passive_constructions'), 'Flagged 2 passive constructions. Not rewritten.');
    assert.equal(describeStyleChange('converted_to_bullets'), 'Converted to bullets.');
    assert.equal(describeStyleChange('some_new_change'), 'Some new change.');
  });
});
