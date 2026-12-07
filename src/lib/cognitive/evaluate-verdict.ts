/**
 * Evaluate verdicts (L3, R10). One number, the fit score, decides the verdict
 * text and the ring colour, so they can never disagree.
 * Pure: no model call, no database.
 */

export type FitTone = 'success' | 'warning' | 'danger';
export type FitVerdict = 'Strong Fit' | 'Moderate Fit' | 'Poor Fit';

/** Fit score clamped to 0..1. Anything not a finite number counts as 0. */
export function clampFit(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.min(1, Math.max(0, n));
}

export function verdictForFit(fit: number): FitVerdict {
  if (fit >= 0.7) return 'Strong Fit';
  if (fit >= 0.4) return 'Moderate Fit';
  return 'Poor Fit';
}

export function toneForFit(fit: number): FitTone {
  if (fit >= 0.7) return 'success';
  if (fit >= 0.4) return 'warning';
  return 'danger';
}

/** The verdict and tone for a raw model output, both taken from the clamped fit. */
export function evaluationVerdict(output: { fit_score?: unknown }): { fit_score: number; verdict: FitVerdict; tone: FitTone } {
  const fit_score = clampFit(output?.fit_score);
  return { fit_score, verdict: verdictForFit(fit_score), tone: toneForFit(fit_score) };
}
