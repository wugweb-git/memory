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
import { decayStep, passesEvidenceGate, rollbackConfidence } from "./confidence";
import { TRAIT_FIELD_PREFIX, planRebuildRollback, rebuildTag, rollbackTag, type LogRow } from "./rebuild-log";
import { REFRESH_FIELD, type RefreshStatus } from "./refresh-status";

const clamp = (n: number, min = 0, max = 1) => Math.max(min, Math.min(max, n));

export const CONFIDENCE_FIELD = "confidence";
export const DECAY_REASON = "weekly_decay";

export interface EvolveFieldParams {
  userId: string;
  field: "communicationStyle" | "writingStyle" | "decisionStyle";
  nextValue: Record<string, unknown>;
  reason: string;
  /**
   * Evidence weight (0..1), from sourceGateWeight in ./confidence.ts. Required: there is no
   * default, so no caller can pass the gate without measuring its evidence. Below
   * WEAK_EVIDENCE_FLOOR (0.4) the field is not touched.
   */
  confidenceWeight: number;
}

export async function evolvePersonaField(params: EvolveFieldParams): Promise<EvolutionResult> {
  const { userId, field, nextValue, reason, confidenceWeight } = params;

  // R8 gate (R4 confidence rules): do not mutate from weak evidence. Returns before any database call.
  if (!passesEvidenceGate(confidenceWeight)) {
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

/**
 * Undo one whole rebuild: the three style fields, the confidence change and all six
 * traits (value, confidence, evidence count). The plan comes from planRebuildRollback;
 * the restore runs in one transaction and is logged as a "rollback:<rebuildId>" group.
 */
export async function rollbackRebuild(params: {
  userId: string;
  rebuildId: string;
}): Promise<
  | { ok: false; reason: "not_found" | "already_rolled_back" }
  | { ok: true; fields: string[]; traits: string[]; confidenceDelta: number }
> {
  const { userId, rebuildId } = params;

  const rows = (await postgres.personaEvolutionLog.findMany({
    where: { userId, reason: { in: [rebuildTag(rebuildId), rollbackTag(rebuildId)] } },
    orderBy: { createdAt: "asc" },
  })) as unknown as LogRow[];

  const plan = planRebuildRollback(rebuildId, rows);
  if (!plan.ok) return plan;

  const result = await postgres.$transaction(async (tx) => {
    const profile = await tx.personaProfile.upsert({
      where: { userId },
      update: {},
      create: { userId, confidenceScore: 0.5 },
    });
    const currentTraits = await tx.behavioralTrait.findMany({ where: { userId } });
    const logs: Array<Record<string, unknown>> = [];

    for (const { field, value } of plan.fields) {
      const current = (profile as Record<string, unknown>)[field];
      await tx.personaProfile.update({ where: { userId }, data: { [field]: value as unknown as any } });
      logs.push({ changedField: field, oldValue: current ?? {}, newValue: value, confidenceDelta: 0 });
    }

    const confidenceBefore = profile.confidenceScore ?? 0.5;
    const confidenceAfter = rollbackConfidence(confidenceBefore, plan.confidenceDelta);
    if (confidenceAfter !== confidenceBefore) {
      await tx.personaProfile.update({ where: { userId }, data: { confidenceScore: confidenceAfter } });
    }
    logs.push({
      changedField: CONFIDENCE_FIELD,
      oldValue: { confidenceScore: confidenceBefore },
      newValue: { confidenceScore: confidenceAfter },
      confidenceDelta: confidenceAfter - confidenceBefore,
    });

    for (const { traitName, restore } of plan.traits) {
      const current = currentTraits.find((t) => t.traitName === traitName);
      const before = current
        ? { traitValue: current.traitValue, confidence: current.confidence, evidenceCount: current.evidenceCount }
        : { absent: true };
      if (restore === null) {
        await tx.behavioralTrait.deleteMany({ where: { userId, traitName } });
        logs.push({ changedField: `${TRAIT_FIELD_PREFIX}${traitName}`, oldValue: before, newValue: { absent: true }, confidenceDelta: 0 });
      } else {
        await tx.behavioralTrait.upsert({
          where: { userId_traitName: { userId, traitName } },
          update: { traitValue: restore.traitValue, confidence: restore.confidence, evidenceCount: restore.evidenceCount },
          create: { userId, traitName, traitValue: restore.traitValue, confidence: restore.confidence, evidenceCount: restore.evidenceCount, sourceLayer: "rollback" },
        });
        logs.push({ changedField: `${TRAIT_FIELD_PREFIX}${traitName}`, oldValue: before, newValue: restore, confidenceDelta: 0 });
      }
    }

    for (const entry of logs) {
      await tx.personaEvolutionLog.create({
        data: {
          userId,
          reason: rollbackTag(rebuildId),
          ...entry,
          oldValue: entry.oldValue as unknown as any,
          newValue: entry.newValue as unknown as any,
        } as any,
      });
    }

    return {
      ok: true as const,
      fields: plan.fields.map((f) => f.field),
      traits: plan.traits.map((t) => t.traitName),
      confidenceDelta: confidenceAfter - confidenceBefore,
    };
  });

  // DR2 · the undone rebuild's trait readings leave the forecast history too. Outside the
  // transaction and best effort, so a missing trait_history table never blocks a rollback.
  try {
    await postgres.traitHistory.deleteMany({ where: { userId, rebuildId } });
  } catch (err) {
    console.warn("[L4] trait_history rollback skipped:", (err as Error)?.message ?? err);
  }
  return result;
}

export async function getEvolutionTimeline(userId: string, limit = 20) {
  // Daily refresh status rows are shown above the timeline, not in it.
  return postgres.personaEvolutionLog.findMany({
    where: { userId, changedField: { not: REFRESH_FIELD } },
    orderBy: { createdAt: "desc" },
    take: limit,
  });
}

/** Newest daily refresh result (R13), or null when no refresh has run yet. */
export async function getLastRefresh(userId: string): Promise<RefreshStatus | null> {
  const row = await postgres.personaEvolutionLog.findFirst({
    where: { userId, changedField: REFRESH_FIELD },
    orderBy: { createdAt: "desc" },
  });
  return row?.newValue ? (row.newValue as unknown as RefreshStatus) : null;
}
