import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { resolveDraftLength, resolveDefaultMode } from '../../src/lib/persona/adaptive-defaults.ts';
import { lengthRuleFor } from '../../src/lib/output/draft-style.ts';

describe('R12: adaptive defaults', () => {
  it('uses the saved output length as the default for a draft', () => {
    assert.equal(resolveDraftLength('short', 'blog').words, 60);
    assert.equal(resolveDraftLength('medium', 'blog').words, 120);
    assert.equal(resolveDraftLength('long', 'blog').words, 220);
  });

  it('falls back to medium when no length is saved', () => {
    assert.equal(resolveDraftLength(null, 'blog').preferred, 'medium');
    assert.equal(resolveDraftLength('huge', 'blog').preferred, 'medium');
  });

  it('never goes above the LinkedIn cap of 250 words', () => {
    const r = resolveDraftLength('long', 'linkedin');
    assert.ok(r.words <= 250);
  });

  it('never goes above the X cap of 280 characters', () => {
    const r = resolveDraftLength('long', 'x');
    assert.ok(r.words * 6 <= 280, `${r.words} words is over 280 characters`);
    assert.equal(r.capped, true);
  });

  it('uses the saved mode as the default mode, operator when unknown', () => {
    assert.equal(resolveDefaultMode('founder'), 'founder');
    assert.equal(resolveDefaultMode('architect'), 'architect');
    assert.equal(resolveDefaultMode(null), 'operator');
    assert.equal(resolveDefaultMode('dense'), 'operator');
  });
});

describe('memo keeps its prompt unchanged', () => {
  it('adds no length rule for memo', () => {
    assert.equal(lengthRuleFor('memo', 60), '');
  });
  it('adds a length rule for other platforms', () => {
    assert.equal(lengthRuleFor('linkedin', 220), '    7. Length: no more than 220 words.');
  });
});
