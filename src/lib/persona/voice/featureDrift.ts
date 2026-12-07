/**
 * Drift detection for the voice features (SK6).
 *
 * Each new measure snapshot is compared with the last stable one. The report says,
 * feature by feature, whether it held steady, and whether the snapshot as a whole
 * did. A snapshot becomes the stable reference only when the owner marks it stable;
 * until then the report compares with nothing and says so.
 *
 * Measures are the ones `measureText` gives (measure.ts). The tolerances are set
 * wide on purpose: a sample of a different topic moves sentence length and bullets
 * without the voice moving, so a small move is "held" and only a large one is "moved".
 * Pure, no I/O.
 */

import type { measureText } from '../measure';

export const FEATURE_TOLERANCE = {
  avgSentenceLength: 3, // words
  punctuationDensity: 0.01, // marks per character
  directness: 0.15,
  formality: 0.15,
  passiveLikelihood: 0.15,
  urgency: 0.15,
} as const;

export type NumericFeature = keyof typeof FEATURE_TOLERANCE;
export type BooleanFeature = 'usesBullets';

export interface FeatureSnapshot {
  id: string;
  capturedAt: string;
  /** Owner's mark: this snapshot is the reference later ones are compared with. */
  stable: boolean;
  /** Unedited samples behind the snapshot, by ID. */
  sampleIds: string[];
  features: Record<NumericFeature, number> & Record<BooleanFeature, boolean>;
}

export interface FeatureCheck {
  feature: NumericFeature | BooleanFeature;
  before: number | boolean;
  after: number | boolean;
  delta: number | null;
  held: boolean;
}

export interface DriftReport {
  /** The stable snapshot compared with, or null when there is none yet. */
  comparedWith: string | null;
  /** True when every feature held, false when any moved, null when there was nothing to compare with. */
  heldSteady: boolean | null;
  checks: FeatureCheck[];
  moved: Array<NumericFeature | BooleanFeature>;
  note: string;
}

type Measured = ReturnType<typeof measureText>;

export function snapshotFromMeasure(
  m: Pick<Measured, 'tone' | 'writingStructure'>,
  meta: { id: string; capturedAt: string; sampleIds: string[]; stable?: boolean },
): FeatureSnapshot {
  return {
    id: meta.id,
    capturedAt: meta.capturedAt,
    stable: meta.stable ?? false,
    sampleIds: [...meta.sampleIds],
    features: {
      avgSentenceLength: m.writingStructure.avgSentenceLength,
      punctuationDensity: m.writingStructure.punctuationDensity,
      usesBullets: m.writingStructure.usesBullets,
      directness: m.tone.directness,
      formality: m.tone.formality,
      passiveLikelihood: m.tone.passiveLikelihood,
      urgency: m.tone.urgency,
    },
  };
}

const round = (n: number, d = 3) => Math.round(n * 10 ** d) / 10 ** d;

export function compareFeatures(before: FeatureSnapshot['features'], after: FeatureSnapshot['features']): FeatureCheck[] {
  const numeric = (Object.keys(FEATURE_TOLERANCE) as NumericFeature[]).map((feature) => {
    const delta = after[feature] - before[feature];
    return {
      feature,
      before: round(before[feature]),
      after: round(after[feature]),
      delta: round(delta),
      held: Math.abs(delta) <= FEATURE_TOLERANCE[feature],
    };
  });
  const bullets: FeatureCheck = {
    feature: 'usesBullets',
    before: before.usesBullets,
    after: after.usesBullets,
    delta: null,
    held: before.usesBullets === after.usesBullets,
  };
  return [...numeric, bullets];
}

/** The last snapshot the owner marked stable, or null. */
export function lastStable(history: readonly FeatureSnapshot[]): FeatureSnapshot | null {
  for (let i = history.length - 1; i >= 0; i -= 1) if (history[i].stable) return history[i];
  return null;
}

/** Compares a new snapshot with the last stable one in the history. */
export function reportDrift(next: FeatureSnapshot, history: readonly FeatureSnapshot[]): DriftReport {
  const base = lastStable(history.filter((h) => h.id !== next.id));
  if (!base) {
    return {
      comparedWith: null,
      heldSteady: null,
      checks: [],
      moved: [],
      note: 'No stable snapshot yet. Nothing to compare with; the owner marks the first one stable.',
    };
  }
  const checks = compareFeatures(base.features, next.features);
  const moved = checks.filter((c) => !c.held).map((c) => c.feature);
  const heldSteady = moved.length === 0;
  return {
    comparedWith: base.id,
    heldSteady,
    checks,
    moved,
    note: heldSteady
      ? `Held steady against ${base.id}. Every feature within its tolerance.`
      : `Moved against ${base.id}: ${moved.join(', ')}. Read as a question for the owner, not a rule change.`,
  };
}
