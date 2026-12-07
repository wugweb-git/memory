/**
 * Voice check in report-only mode.
 *
 * Runs the mechanical voice check on a generated draft and returns a small
 * summary to store beside the draft. It never blocks, rewrites or delays the
 * draft, and it never throws: on any error the summary says the check did not
 * run. A pass means "nothing detected", not "proven on voice".
 *
 * Switch: set the env var `VOICE_CHECK_REPORT=off` (or `0` / `false`) to skip it.
 */

import { checkVoiceOutput } from './outputCheck';

export const VOICE_CHECK_REPORT_ENV = 'VOICE_CHECK_REPORT';
export const VOICE_CHECK_MAX_FINDINGS = 20;

export interface VoiceCheckSummary {
  mode: 'report-only';
  result: 'pass' | 'fail' | 'not-run';
  /** Breaches of confirmed rules, capped at VOICE_CHECK_MAX_FINDINGS. */
  reasons: Array<{ line: number; rule: string; found: string; proposed?: string }>;
  reasonCount: number;
  /** Candidate words found. Questions for the owner, never failures. */
  questionCount: number;
  note?: string;
}

export function voiceCheckReportEnabled(env: Record<string, string | undefined> = process.env): boolean {
  const v = (env[VOICE_CHECK_REPORT_ENV] ?? '').trim().toLowerCase();
  return !(v === 'off' || v === '0' || v === 'false');
}

export function summariseVoiceCheck(
  text: string,
  env: Record<string, string | undefined> = process.env,
): VoiceCheckSummary {
  const notRun = (note: string): VoiceCheckSummary => ({ mode: 'report-only', result: 'not-run', reasons: [], reasonCount: 0, questionCount: 0, note });
  if (!voiceCheckReportEnabled(env)) return notRun('switched off');
  if (typeof text !== 'string') return notRun('no text');
  try {
    const r = checkVoiceOutput(text);
    return {
      mode: 'report-only',
      result: r.result,
      reasons: r.reasons.slice(0, VOICE_CHECK_MAX_FINDINGS).map(({ line, rule, found, proposed }) => ({ line, rule, found, ...(proposed ? { proposed } : {}) })),
      reasonCount: r.reasons.length,
      questionCount: r.questions.length,
    };
  } catch {
    return notRun('check failed to run');
  }
}
