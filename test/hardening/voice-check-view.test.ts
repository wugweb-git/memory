import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { normaliseVoiceCheck, readVoiceCheck, voiceCheckLine, voiceCheckView } from '../../src/lib/output/voice-check-view.ts';
import { summariseVoiceCheck } from '../../src/lib/persona/voice/reportOnly.ts';

const OLD = 'Not checked (made before the voice check existed)';

describe('voice check on the draft screen', () => {
  it('reads the stored summary from a persona snapshot', () => {
    const stored = summariseVoiceCheck('We built the portal — and optimized every flow.', {});
    const read = readVoiceCheck(JSON.parse(JSON.stringify({ source: 'L4_active', voiceCheck: stored })));
    assert.deepEqual(read, stored);
  });

  it('returns null, and never throws, for old or malformed snapshots', () => {
    const hostile = { get voiceCheck() { throw new Error('boom'); } };
    for (const snap of [null, undefined, 'x', 7, [], {}, { voiceCheck: null }, { voiceCheck: 'pass' }, { voiceCheck: { result: 'maybe' } }, hostile]) {
      assert.equal(readVoiceCheck(snap), null);
    }
  });

  it('cleans a summary with bad fields instead of trusting it', () => {
    const s = normaliseVoiceCheck({
      result: 'fail',
      reasons: [null, 'x', { rule: 'V-03 no em or en dashes', found: '—', line: '3' }, { line: 2 }, { rule: 'V-01 British English', found: 'optimized', proposed: 'optimised', line: 2 }],
      reasonCount: -4,
      questionCount: 'many',
    });
    assert.ok(s);
    assert.equal(s.reasons.length, 2);
    assert.equal(s.reasons[0].line, 0);
    assert.equal(s.reasonCount, 2);
    assert.equal(s.questionCount, 0);
  });

  it('says a draft with no summary was made before the check existed', () => {
    const v = voiceCheckView(undefined);
    assert.equal(v.state, 'missing');
    assert.equal(v.headline, OLD);
    assert.equal(v.questions, null);
    assert.deepEqual(v.reasons, []);
  });

  it('shows a pass as nothing detected, not as proof', () => {
    const v = voiceCheckView(summariseVoiceCheck('We rebuilt the member portal. Applications take less time.', {}));
    assert.equal(v.state, 'pass');
    assert.equal(v.headline, 'No rule broken');
    assert.match(v.detail ?? '', /not proof/);
    assert.equal(v.questions, 'No candidate words found.');
  });

  it('lists each break with its rule, the found text and the proposed fix', () => {
    const v = voiceCheckView(summariseVoiceCheck('We built the portal — and optimized every flow.', {}));
    assert.equal(v.state, 'fail');
    assert.match(v.headline, /^\d+ rule breaks found$/);
    const spelling = v.reasons.find((r) => /V-01/.test(r.rule));
    assert.ok(spelling);
    assert.equal(spelling.found, 'optimized');
    assert.equal(spelling.where, 'Line 1');
    assert.ok(spelling.proposed);
    assert.ok(v.reasons.some((r) => /V-03/.test(r.rule)));
    assert.equal(v.more, null);
  });

  it('uses the singular for one break and one candidate word', () => {
    const v = voiceCheckView({ mode: 'report-only', result: 'fail', reasons: [{ line: 4, rule: 'V-01 British English', found: 'color', proposed: 'colour' }], reasonCount: 1, questionCount: 1 });
    assert.equal(v.headline, '1 rule break found');
    assert.equal(v.questions, '1 candidate word found. These are questions, not rule breaks.');
  });

  it('says when more breaks were counted than are listed', () => {
    const reasons = Array.from({ length: 20 }, (_, i) => ({ line: i + 1, rule: 'V-03 no em or en dashes', found: '—' }));
    const v = voiceCheckView({ mode: 'report-only', result: 'fail', reasons, reasonCount: 31, questionCount: 3 });
    assert.equal(v.headline, '31 rule breaks found');
    assert.equal(v.more, 'Showing the first 20 of 31.');
    assert.match(v.questions ?? '', /^3 candidate words found/);
  });

  it('explains a check that did not run', () => {
    const off = voiceCheckView(summariseVoiceCheck('Any text.', { VOICE_CHECK_REPORT: 'off' }));
    assert.equal(off.state, 'not-run');
    assert.equal(off.headline, 'Not checked');
    assert.equal(off.detail, 'The voice check is switched off.');
    const failed = voiceCheckView({ mode: 'report-only', result: 'not-run', reasons: [], reasonCount: 0, questionCount: 0, note: 'check failed to run' });
    assert.equal(failed.detail, 'The check could not run on this draft.');
  });

  it('gives one short line for the drafts list', () => {
    assert.equal(voiceCheckLine(null), `Voice check: not checked (made before the voice check existed)`);
    assert.equal(voiceCheckLine({ result: 'pass', reasons: [], reasonCount: 0, questionCount: 0 }), 'Voice check: no rule broken');
  });

  it('keeps its own copy free of dashes and banned filler words', () => {
    const src = readFileSync(join(process.cwd(), 'src/lib/output/voice-check-view.ts'), 'utf8');
    assert.equal(summariseVoiceCheck(src.replace(/^\s*(\/\*\*|\*|\/\/).*$/gm, ''), {}).reasons.filter((r) => /V-03 no em|V-05/.test(r.rule)).length, 0);
  });

  it('is wired into the drafts route and the draft screen, read only', () => {
    const route = readFileSync(join(process.cwd(), 'src/app/api/output/drafts/route.ts'), 'utf8');
    assert.match(route, /voice_check: readVoiceCheck\(d\.personaSnapshot\)/);
    const page = readFileSync(join(process.cwd(), 'src/app/content/page.tsx'), 'utf8');
    assert.match(page, /voiceCheckView\(voiceCheck\)/);
    assert.match(page, /Voice check<\/h3>/);
  });
});
