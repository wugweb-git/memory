/**
 * Layer 4 — Persona Evolution Engine
 * Updates persona gradually over time.
 * Rules: slow evolution, confidence weighted, reversible, fully logged.
 * NEVER overwrites aggressively or mutates from a single output.
 *
 * Confidence is NOT changed here. It moves once per rebuild (applyConfidenceChange),
 * on brain feedback (accepted / rejected), and by weekly decay (applyWeeklyDecay).
 * The arithmetic lives in ./confidence.ts. Every change is logged as a
 * changedField "confidence" row, so it can be reversed.
 */

import { postgres } from "@/lib/db/postgres";
import type { EvolutionResult } from "./types";
import { decayStep, rollbackConfidence } from "./confidence";

const clamp = (n: number, min = 0, max = 1) => Math.max(min, Math.min(max, n));

export const CONFIDENCE_FIELD = "confidence";
export const DECAY_REASON = "weekly_decay";

export interface EvolveFieldParams {
  userId: string;
  field: "communicationStyle" | "writingStyle" | "decisionStyle";
  nextValue: Record<string, unknown>;
  reason: string;
  /** Evidence strength gate (0..1). Below 0.4 the field is not touched. */
  confidenceWeight?: number;
}

export async function evolvePersonaField(params: EvolveFieldParams): Promise<EvolutionResult> {
  const { userId, field, nextValue, reason, confidenceWeight = 0.6 } = params;

  // Gate: do not mutate from weak evidence
  if (confidenceWeight < 0.4) {
    return { field, nextConfidence: 0, merged: {}, delta: 0 };
  }

  const profile = await postgres.personaProfile.upsert({
    where: { userId },
    update: {},
    create: { userId, confidenceScore: 0.5 },
  });

  const oldValue = (profile as Record<string, unknown>)[field] as Record<string, unknown> | null | undefined;
  const safeOld = oldValue ?? {};

  // Slow merge: only override keys present in nextValue; preserve existing keys
  const merged = { ...safeOld, ...nextValue };

  await postgres.personaProfile.update({
    where: { userId },
    data: {
      [field]: merged as unknown as any,
    },
  });

  await postgres.personaEvolutionLog.create({
    data: {
      userId,
      changedField: field,
      oldValue: safeOld as unknown as any,
      newValue: merged as unknown as any,
      reason,
      confidenceDelta: 0,
    },
  });

  return { field, nextConfidence: profile.confidenceScore ?? 0.5, merged, delta: 0 };
}

/**
 * Move persona confidence by `delta`, clamped to 0..1, and log the change as one row.
 * Returns the before and after values.
 */
export async function applyConfidenceChange(params: {
  userId: string;
  delta: number;
  reason: string;
}): Promise<{ before: number; after: number; delta: number }> {
  const { userId, delta, reason } = params;

  const profile = await postgres.personaProfile.upsert({
    where: { userId },
    update: {},
    create: { userId, confidenceScore: 0.5 },
  });
  const before = profile.confidenceScore ?? 0.5;
  const after = clamp(before + delta);
  const applied = after - before;

  await postgres.personaProfile.update({
    where: { userId },
    data: { confidenceScore: after },
  });

  await postgres.personaEvolutionLog.create({
    data: {
      userId,
      changedField: CONFIDENCE_FIELD,
      oldValue: { confidenceScore: before } as unknown as any,
      newValue: { confidenceScore: after } as unknown as any,
      reason,
      confidenceDelta: applied,
    },
  });

  return { before, after, delta: applied };
}

/**
 * Weekly decay for the daily job. Only call when there is no new evidence.
 * Decays one step per elapsed week since `lastEvidenceAt`, never below the floor,
 * and writes its own log row (reason "weekly_decay") when anything changed.
 */
export async function applyWeeklyDecay(params: {
  userId: string;
  lastEvidenceAt: Date;
  now?: Date;
}): Promise<{ steps: number; delta: number }> {
  const { userId, lastEvidenceAt, now = new Date() } = params;

  const profile = await postgres.personaProfile.findUnique({ where: { userId } });
  if (!profile) return { steps: 0, delta: 0 };

  const decayedSoFar = await postgres.personaEvolutionLog.count({
    where: { userId, changedField: CONFIDENCE_FIELD, reason: DECAY_REASON, createdAt: { gt: lastEvidenceAt } },
  });
  const daysSinceEvidence = (now.getTime() - lastEvidenceAt.getTime()) / 86_400_000;
  const step = decayStep({
    confidence: profile.confidenceScore ?? 0.5,
    daysSinceEvidence,
    decayStepsApplied: decayedSoFar,
  });
  if (step.steps === 0 || step.delta === 0) return { steps: 0, delta: 0 };

  await postgres.personaProfile.update({ where: { userId }, data: { confidenceScore: step.next } });
  await postgres.personaEvolutionLog.create({
    data: {
      userId,
      changedField: CONFIDENCE_FIELD,
      oldValue: { confidenceScore: profile.confidenceScore } as unknown as any,
      newValue: { confidenceScore: step.next } as unknown as any,
      reason: DECAY_REASON,
      confidenceDelta: step.delta,
    },
  });
  return { steps: step.steps, delta: step.delta };
}

export async function rollbackPersonaField(params: {
  userId: string;
  field: "communicationStyle" | "writingStyle" | "decisionStyle";
  toLogId?: string;
}): Promise<boolean> {
  const { userId, field, toLogId } = params;

  const log = toLogId
    ? await postgres.personaEvolutionLog.findUnique({ where: { id: toLogId } })
    : await postgres.personaEvolutionLog.findFirst({
        where: { userId, changedField: field },
        orderBy: { createdAt: "desc" },
      });

  if (!log || !log.oldValue) return false;

  await postgres.personaProfile.update({
    where: { userId },
    data: {
      [field]: log.oldValue as unknown as any,
    },
  });

  // Undo the logged confidence change of that row (older rows carry the inflated per-field delta).
  const profile = await postgres.personaProfile.findUnique({ where: { userId } });
  const before = profile?.confidenceScore ?? 0.5;
  const after = rollbackConfidence(before, log.confidenceDelta ?? 0);
  if (after !== before) {
    await postgres.personaProfile.update({ where: { userId }, data: { confidenceScore: after } });
  }

  // Log the rollback itself
  await postgres.personaEvolutionLog.create({
    data: {
      userId,
      changedField: field,
      oldValue: log.newValue as unknown as any,
      newValue: log.oldValue as unknown as any,
      reason: "rollback",
      confidenceDelta: after - before,
    },
  });

  return true;
}

export async function getEvolutionTimeline(userId: string, limit = 20) {
  return postgres.personaEvolutionLog.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    take: limit,
  });
}
