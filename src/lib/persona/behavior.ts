/**
 * Layer 4 — Behavioral Modeling Engine
 * Generates evolving behavioral traits from signals, feedback, outputs, and decisions.
 */

import { postgres } from "@/lib/db/postgres";
import type { Prisma } from "../../generated/postgres";

const clamp = (n: number, min = 0, max = 1) => Math.max(min, Math.min(max, n));

export interface UpdateTraitParams {
  userId: string;
  traitName: string;
  observedValue: number;
  confidence?: number;
  sourceLayer?: string;
  /** Set by a rebuild, so its readings leave trait_history when the rebuild is rolled back. */
  rebuildId?: string;
}

/**
 * DR2 · append one reading to trait_history. Best effort: a missing table (migration
 * not applied yet) or a failed write never blocks the trait update itself.
 */
async function recordTraitReading(row: {
  userId: string;
  traitName: string;
  traitValue: number;
  confidence: number;
  evidenceCount: number;
  source: string;
  rebuildId?: string;
}): Promise<void> {
  try {
    await postgres.traitHistory.create({ data: { ...row, rebuildId: row.rebuildId ?? null } });
  } catch (err) {
    console.warn("[L4] trait_history write skipped:", (err as Error)?.message ?? err);
  }
}

export async function updateBehavioralTrait(params: UpdateTraitParams): Promise<Prisma.BehavioralTraitCreateInput> {
  const { userId, traitName, observedValue, confidence = 0.6, sourceLayer = "L2", rebuildId } = params;

  const existing = await postgres.behavioralTrait.findUnique({
    where: { userId_traitName: { userId, traitName } },
  });

  if (!existing) {
    const created = await postgres.behavioralTrait.create({
      data: {
        userId,
        traitName,
        traitValue: clamp(observedValue),
        confidence: clamp(confidence),
        evidenceCount: 1,
        sourceLayer,
      },
    });
    await recordTraitReading({ userId, traitName, traitValue: created.traitValue, confidence: created.confidence, evidenceCount: created.evidenceCount, source: sourceLayer, rebuildId });
    return created as unknown as Prisma.BehavioralTraitCreateInput;
  }

  // Confidence-weighted momentum: high confidence = faster adaptation, but capped
  const momentum = 0.15 * clamp(confidence);
  const nextValue = clamp(existing.traitValue + (observedValue - existing.traitValue) * momentum);
  const nextConfidence = clamp(
    (existing.confidence * existing.evidenceCount + confidence) / (existing.evidenceCount + 1)
  );

  const updated = await postgres.behavioralTrait.update({
    where: { id: existing.id },
    data: {
      traitValue: nextValue,
      confidence: nextConfidence,
      evidenceCount: existing.evidenceCount + 1,
      sourceLayer,
    },
  });
  await recordTraitReading({ userId, traitName, traitValue: updated.traitValue, confidence: updated.confidence, evidenceCount: updated.evidenceCount, source: sourceLayer, rebuildId });

  return updated as unknown as Prisma.BehavioralTraitCreateInput;
}

export async function getTopTraits(userId: string, limit = 6) {
  return postgres.behavioralTrait.findMany({
    where: { userId },
    orderBy: { confidence: "desc" },
    take: limit,
  });
}
