/**
 * One mark per decision (L3, R5).
 * A new mark replaces the old one. The old mark's persona effect (trait and
 * confidence) is undone first, then the new mark's effect is applied, so the
 * net change equals the new mark alone.
 * Pure arithmetic lives here; the database write is `revertMarkEffect`.
 */
import { ACCEPT_STEP, REJECT_STEP, traitForMode, TRAIT_BASELINE } from '../intelligence/trait-feedback';
import { feedbackConfidenceDelta } from '../persona/confidence';

export type MarkType = 'accepted' | 'rejected' | 'ignored';

const clamp = (n: number) => Math.max(0, Math.min(1, n));

/** Trait step for one mark: accept adds, reject subtracts, ignore does nothing. */
export function effectOfMark(type: MarkType | null | undefined): number {
  if (type === 'accepted') return ACCEPT_STEP;
  if (type === 'rejected') return -REJECT_STEP;
  return 0;
}

/** Trait value after replacing `previous` with `next`. `previous` null means no earlier mark. */
export function traitAfterMarkChange(current: number, previous: MarkType | null, next: MarkType): number {
  const base = clamp(current - effectOfMark(previous));
  return clamp(base + effectOfMark(next));
}

/** Confidence change for replacing `previous` with `next` (accept +0.01, reject -0.01). */
export function markConfidenceChange(previous: MarkType | null, next: MarkType): number {
  return feedbackConfidenceDelta(next) - (previous ? feedbackConfidenceDelta(previous) : 0);
}

/** The slice of Prisma the revert needs. */
export interface RevertDb {
  behavioralTrait: {
    findUnique(args: { where: { userId_traitName: { userId: string; traitName: string } } }): Promise<{ traitValue: number } | null>;
    upsert(args: any): Promise<unknown>;
  };
  behaviorModel: {
    updateMany(args: any): Promise<unknown>;
  };
}

/**
 * Undo the trait and behaviour-model effects of a mark that is being replaced.
 * The confidence part is undone by the caller through applyConfidenceChange.
 * The new mark is then applied by the normal evolver, on top of this.
 */
export async function revertMarkEffect(
  db: RevertDb,
  input: { userId: string; mode: string; previous: MarkType },
): Promise<void> {
  const traitName = traitForMode(input.mode);
  if (traitName && input.previous !== 'ignored') {
    const key = { userId_traitName: { userId: input.userId, traitName } };
    const existing = await db.behavioralTrait.findUnique({ where: key });
    const current = existing?.traitValue ?? TRAIT_BASELINE;
    const traitValue = clamp(current - effectOfMark(input.previous));
    await db.behavioralTrait.upsert({
      where: key,
      update: { traitValue },
      create: { userId: input.userId, traitName, traitValue, evidenceCount: 0, sourceLayer: 'brain_feedback' },
    });
  }
  if (input.previous === 'accepted') {
    await db.behaviorModel.updateMany({
      where: { userId: input.userId, modelType: 'decision_model', key: `mode_${input.mode}` },
      data: { occurrences: { decrement: 1 }, confidence: { decrement: 0.01 } },
    });
  }
}
