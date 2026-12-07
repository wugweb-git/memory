import { postgres } from "../db/postgres";
import { applyConfidenceChange } from "../persona/evolution";
import { feedbackConfidenceDelta } from "../persona/confidence";
import { BRAIN_FEEDBACK_SOURCE } from "../persona/trait-store";
import { applyTraitFeedback, traitForMode } from "./trait-feedback";

/**
 * L4 Evolution Engine
 * -------------------
 * The feedback loop that updates behavioral models based on user interaction.
 *
 * Feedback on a decision moves:
 *  - the trait for its mode (founder → founder_drive, architect → system_thinking,
 *    operator → momentum), read, changed and written with a 0..1 clamp (trait-feedback.ts)
 *    in `behavioral_traits`, the one trait store (R12; persona/trait-store.ts);
 *  - persona confidence, on accepted or rejected only (persona/confidence.ts).
 * Ignored feedback changes nothing.
 */
/** The slice of the Prisma client the trait write needs (injectable for tests). */
export interface TraitStoreDb {
  behavioralTrait: {
    findUnique(args: { where: { userId_traitName: { userId: string; traitName: string } } }): Promise<{ traitValue: number } | null>;
    upsert(args: {
      where: { userId_traitName: { userId: string; traitName: string } };
      update: { traitValue: number; evidenceCount: { increment: number } };
      create: { userId: string; traitName: string; traitValue: number; evidenceCount: number; sourceLayer: string };
    }): Promise<unknown>;
  };
}

/**
 * Move the trait for a decision's mode in `behavioral_traits` (R12: the one trait store).
 * Returns the written trait and value, or null when the mode has no trait.
 */
export async function writeModeTraitFeedback(
  db: TraitStoreDb,
  input: { userId: string; mode: string; feedbackType: 'accepted' | 'rejected' },
): Promise<{ traitName: string; traitValue: number } | null> {
  const traitName = traitForMode(input.mode);
  if (!traitName) return null;
  const key = { userId_traitName: { userId: input.userId, traitName } };
  const existing = await db.behavioralTrait.findUnique({ where: key });
  const traitValue = applyTraitFeedback({ current: existing?.traitValue ?? null, feedbackType: input.feedbackType });
  await db.behavioralTrait.upsert({
    where: key,
    update: { traitValue, evidenceCount: { increment: 1 } },
    create: { userId: input.userId, traitName, traitValue, evidenceCount: 1, sourceLayer: BRAIN_FEEDBACK_SOURCE },
  });
  return { traitName, traitValue };
}

export class EvolutionEngine {

  /**
   * Processes a feedback event to update persona dimensions.
   */
  static async evolve(params: {
    userId: string;
    decisionId: string;
    feedbackType: 'accepted' | 'rejected' | 'ignored';
  }) {
    const { userId, decisionId, feedbackType } = params;

    // 1. Fetch the original decision to understand what was approved/denied
    const decision = await postgres.decisionLog.findUnique({
      where: { id: decisionId }
    });

    if (!decision) return;

    if (feedbackType === 'ignored') return;

    // 2. Behavioral update: the trait for this decision's mode moves
    await this.adjustModeTrait(userId, decision.mode, feedbackType);
    if (feedbackType === 'accepted') {
      await this.reinforceDecisionModel(userId, decision);
    }

    // 3. Confidence moves only on accepted or rejected feedback
    await this.updateTraitConfidence(userId, decision, feedbackType);
  }

  private static async adjustModeTrait(userId: string, mode: string, feedbackType: 'accepted' | 'rejected') {
    await writeModeTraitFeedback(postgres, { userId, mode, feedbackType });
  }

  private static async reinforceDecisionModel(userId: string, decision: any) {
    const mode = decision.mode;

    // Update behavior models based on the decision mode
    await postgres.behaviorModel.upsert({
      where: { userId_modelType_key: { userId, modelType: 'decision_model', key: `mode_${mode}` } },
      update: { occurrences: { increment: 1 }, confidence: { increment: 0.01 } },
      create: { userId, modelType: 'decision_model', key: `mode_${mode}`, value: { preferred: true }, occurrences: 1, confidence: 0.55 }
    });
  }

  private static async updateTraitConfidence(userId: string, decision: any, type: string) {
    // Accepted raises, rejected lowers, clamped 0..1 and logged (see persona/confidence.ts).
    await applyConfidenceChange({
      userId,
      delta: feedbackConfidenceDelta(type as 'accepted' | 'rejected'),
      reason: `brain_feedback:${type}`,
    });
  }
}
