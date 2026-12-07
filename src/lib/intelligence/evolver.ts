import { postgres } from "../db/postgres";
import { applyConfidenceChange } from "../persona/evolution";
import { feedbackConfidenceDelta } from "../persona/confidence";
import { applyTraitFeedback, traitForMode } from "./trait-feedback";

/**
 * L4 Evolution Engine
 * -------------------
 * The feedback loop that updates behavioral models based on user interaction.
 *
 * Feedback on a decision moves:
 *  - the trait for its mode (founder → founder_drive, architect → system_thinking,
 *    operator → momentum), read, changed and written with a 0..1 clamp (trait-feedback.ts);
 *  - persona confidence, on accepted or rejected only (persona/confidence.ts).
 * Ignored feedback changes nothing.
 */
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
    const trait = traitForMode(mode);
    if (!trait) return;

    const key = { userId_trait: { userId, trait } };
    const existing = await postgres.traitScore.findUnique({ where: key });
    const score = applyTraitFeedback({ current: existing?.score ?? null, feedbackType });

    await postgres.traitScore.upsert({
      where: key,
      update: { score, occurrences: { increment: 1 } },
      create: { userId, trait, score, occurrences: 1 },
    });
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
