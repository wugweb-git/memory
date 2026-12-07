/**
 * Layer 4 — Persona confidence (pure: no database).
 *
 * Confidence means consistent human evidence. It moves in three places only:
 *
 *   1. REBUILD (once per rebuild, never per field)
 *        delta = REBUILD_CONFIDENCE_SCALE × evidenceStrength × agreement
 *        agreement = 1 − meanAbsTraitChange(before, after)
 *          meanAbsTraitChange over traits that had a prior value;
 *          no comparable traits → agreement 0.5 (neutral).
 *        REBUILD_CONFIDENCE_SCALE = 0.015, so ten identical rebuilds add < 0.2.
 *
 *   2. BRAIN FEEDBACK (accepted / rejected only; ignored changes nothing)
 *        accepted +0.01, rejected −0.01, ignored 0. Clamped to 0..1.
 *
 *   3. WEEKLY DECAY (daily job, only when there is no new evidence)
 *        steps = max(0, floor(daysSinceEvidence / 7) − decayStepsApplied)
 *        next  = max(DECAY_FLOOR, confidence − 0.01 × steps), DECAY_FLOOR = 0.3
 *
 * ROLLBACK: a rebuild is undone by subtracting its logged delta, clamped to 0..1.
 *
 * Every confidence change is written to persona_evolution_logs as a row with
 * changedField "confidence", so it can be reversed.
 */

const clamp = (n: number, min = 0, max = 1) => Math.max(min, Math.min(max, n));

export const REBUILD_CONFIDENCE_SCALE = 0.015;
export const FEEDBACK_CONFIDENCE_STEP = 0.01;
export const DECAY_PER_WEEK = 0.01;
export const DECAY_FLOOR = 0.3;

/** Mean |after − before| over traits present in both maps. Null when none are comparable. */
export function meanAbsTraitChange(
  before: Record<string, number> | null,
  after: Record<string, number>,
): number | null {
  if (!before) return null;
  const keys = Object.keys(after).filter((k) => typeof before[k] === "number");
  if (keys.length === 0) return null;
  const total = keys.reduce((s, k) => s + Math.abs(after[k] - before[k]), 0);
  return total / keys.length;
}

/** Confidence added by one rebuild: scaled by evidence strength and by agreement with the previous reading. */
export function rebuildConfidenceDelta(input: {
  evidenceStrength: number;
  traitBefore: Record<string, number> | null;
  traitAfter: Record<string, number>;
}): number {
  const change = meanAbsTraitChange(input.traitBefore, input.traitAfter);
  const agreement = change === null ? 0.5 : clamp(1 - change);
  return REBUILD_CONFIDENCE_SCALE * clamp(input.evidenceStrength) * agreement;
}

/** Confidence change for one brain feedback event. */
export function feedbackConfidenceDelta(feedbackType: "accepted" | "rejected" | "ignored"): number {
  if (feedbackType === "accepted") return FEEDBACK_CONFIDENCE_STEP;
  if (feedbackType === "rejected") return -FEEDBACK_CONFIDENCE_STEP;
  return 0;
}

/** Undo a rebuild (or any logged confidence change) by subtracting its logged delta. */
export function rollbackConfidence(current: number, loggedDelta: number): number {
  return clamp(current - loggedDelta);
}

/** One daily-job decay check. Applies at most one step per elapsed week, never below the floor. */
export function decayStep(input: {
  confidence: number;
  daysSinceEvidence: number;
  decayStepsApplied: number;
}): { steps: number; next: number; delta: number } {
  const due = Math.floor(Math.max(0, input.daysSinceEvidence) / 7);
  const steps = Math.max(0, due - input.decayStepsApplied);
  // Decay only lowers: a value already under the floor is left where it is.
  const next = Math.min(input.confidence, Math.max(DECAY_FLOOR, clamp(input.confidence - DECAY_PER_WEEK * steps)));
  const delta = next - input.confidence;
  return { steps, next, delta: Math.abs(delta) < 1e-12 ? 0 : delta };
}

/**
 * R8 · evidence gate. Weight of the human source text, 0..1: text length / SOURCE_GATE_CHARS,
 * capped at 1. Below WEAK_EVIDENCE_FLOOR (0.4) the persona is not changed (evolvePersonaField
 * and the daily job's weak_evidence check). So text under 400 characters is blocked.
 */
export const SOURCE_GATE_CHARS = 1000;
export const WEAK_EVIDENCE_FLOOR = 0.4;
export function sourceGateWeight(textLength: number): number {
  return clamp(textLength / SOURCE_GATE_CHARS);
}

/** R8 · true when the evidence weight is strong enough to change the persona. The one gate. */
export function passesEvidenceGate(weight: number): boolean {
  return Number.isFinite(weight) && weight >= WEAK_EVIDENCE_FLOOR;
}
