/**
 * Critic (L3 Phase 2, R1 and R7)
 * ------------------------------
 * Checks a decision for ungrounded advice, generic advice and overconfidence.
 * It runs on every decision: the penalty always applies and every issue is
 * returned to the caller, so the owner can see why confidence moved.
 * Pure: no model call, no database.
 */
import { groundingTerms, isGrounded } from '../grounding';

export interface CriticReport {
  /** True when the decision passes the gate (confidence stays usable and few issues). */
  approved: boolean;
  /** Human-readable issues, shown above the direction on the Decide tab. */
  issues: string[];
  /** Amount taken off the model's own confidence. Zero when nothing is wrong. */
  confidence_penalty: number;
  /** The model's confidence after the penalty, never below 0.1. */
  adjusted_confidence: number;
}

const GENERIC_PHRASES = [
  'be consistent', 'stay focused', 'keep going', 'work harder',
  'be strategic', 'stay motivated', 'be proactive',
];

export function runCritic(output: any, context: any): CriticReport {
  const issues: string[] = [];
  let penalty = 0;

  const recs: string[] = (Array.isArray(output?.recommendations) ? output.recommendations : [])
    .filter((r: unknown): r is string => typeof r === 'string');

  const terms = groundingTerms([
    ...(context?.entities || []).map((e: any) => e?.name),
    ...(context?.signals || []).map((s: any) => s?.type),
  ]);

  // 1. Grounding: a recommendation must name something from the context.
  const ungrounded = recs.filter((rec) => !isGrounded(rec, terms));
  if (ungrounded.length > 2) {
    issues.push(`${ungrounded.length} recommendations not grounded in context`);
    penalty += 0.2;
  }

  // 2. Generic advice patterns.
  const generic = recs.filter((rec) => GENERIC_PHRASES.some((g) => rec.toLowerCase().includes(g)));
  if (generic.length > 0) {
    issues.push(`${generic.length} generic recommendations detected`);
    penalty += 0.15;
  }

  // 3. Overconfidence with thin signal data.
  const confidence = typeof output?.confidence === 'number' ? output.confidence : 0.5;
  if (confidence > 0.8 && (context?.signals || []).length < 3) {
    issues.push('Overconfident given thin signal data');
    penalty += 0.1;
  }

  const adjusted = Math.max(0.1, confidence - penalty);

  return {
    approved: adjusted >= 0.35 && issues.length < 3,
    issues,
    confidence_penalty: penalty,
    adjusted_confidence: adjusted,
  };
}
