import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { summariseVoiceCheck, VOICE_CHECK_MAX_FINDINGS, VOICE_CHECK_REPORT_ENV } from '../../src/lib/persona/voice/reportOnly.ts';

describe('voice check, report only', () => {
  it('passes clean copy', () => {
    const s = summariseVoiceCheck('We rebuilt the member portal. Applications take less time.', {});
    assert.equal(s.mode, 'report-only');
    assert.equal(s.result, 'pass');
    assert.equal(s.reasonCount, 0);
  });

  it('reports a dash and a US spelling as breaches of confirmed rules', () => {
    const s = summariseVoiceCheck('We built the portal \u2014 and optimized every flow.', {});
    assert.equal(s.result, 'fail');
    assert.ok(s.reasonCount >= 2);
    assert.ok(s.reasons.some((r) => /V-03/.test(r.rule)));
    assert.ok(s.reasons.some((r) => /V-01/.test(r.rule)));
  });

  it('counts candidate words as questions, never as failures', () => {
    const s = summariseVoiceCheck('An innovative and sophisticated portal.', {});
    assert.equal(s.result, 'pass');
    assert.equal(s.questionCount, 2);
  });

  it('reports a banned filler word as a breach of V-05', () => {
    const s = summariseVoiceCheck('A robust and seamless portal.', {});
    assert.equal(s.result, 'fail');
    assert.equal(s.reasonCount, 2);
    assert.ok(s.reasons.every((r) => /V-05/.test(r.rule)));
  });

  it('caps the stored findings and keeps the full count', () => {
    const text = Array.from({ length: 40 }, () => 'One \u2014 two.').join('\n');
    const s = summariseVoiceCheck(text, {});
    assert.equal(s.reasons.length, VOICE_CHECK_MAX_FINDINGS);
    assert.ok(s.reasonCount >= 40);
  });

  it('does not run when switched off', () => {
    const s = summariseVoiceCheck('One \u2014 two.', { [VOICE_CHECK_REPORT_ENV]: 'off' });
    assert.equal(s.result, 'not-run');
    assert.equal(s.note, 'switched off');
  });

  it('never throws', () => {
    assert.doesNotThrow(() => summariseVoiceCheck(undefined as unknown as string, {}));
    assert.equal(summariseVoiceCheck(undefined as unknown as string, {}).result, 'not-run');
  });

  it('the generator stores the summary and does not branch on it', () => {
    const src = readFileSync(join(import.meta.dirname, '../../src/lib/output/generator.ts'), 'utf8');
    assert.match(src, /const voiceCheck = summariseVoiceCheck\(content\);/);
    assert.match(src, /fingerprint, voiceCheck \}/);
    assert.doesNotMatch(src, /if \(\s*!?voiceCheck/);
  });
});
