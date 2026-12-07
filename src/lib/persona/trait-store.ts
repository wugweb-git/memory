/**
 * Layer 4 — one trait store (R12, owner ruling 10-DR4). Pure: no database.
 *
 * `behavioral_traits` is the only trait store. `trait_scores` is retired: nothing reads
 * or writes it, and it stays in the database until the owner approves dropping it.
 *
 * Migration 20261207120000_trait_store_one_table copies the brain feedback traits from
 * `trait_scores` into `behavioral_traits` with the mapping below. A row that already
 * exists in `behavioral_traits` for the same user and trait wins (the copy skips it);
 * `alignment_feedback` already lives there, written by /api/persona/feedback.
 */

/** Traits the brain feedback loop writes. Only these are copied from `trait_scores`. */
export const BRAIN_FEEDBACK_TRAITS = ["founder_drive", "system_thinking", "momentum", "alignment_feedback"] as const;

/** `sourceLayer` of a trait written by brain feedback (copied or new). */
export const BRAIN_FEEDBACK_SOURCE = "brain_feedback";

export interface TraitScoreRow {
  userId: string;
  trait: string;
  score: number;
  confidence: number;
  occurrences: number;
  createdAt?: Date;
  updatedAt?: Date;
}

export interface BehavioralTraitRow {
  userId: string;
  traitName: string;
  traitValue: number;
  confidence: number;
  evidenceCount: number;
  sourceLayer: string | null;
  createdAt?: Date;
  updatedAt?: Date;
}

/** One `trait_scores` row in `behavioral_traits` shape: trait→traitName, score→traitValue, occurrences→evidenceCount. */
export function mapTraitScoreRow(row: TraitScoreRow): BehavioralTraitRow {
  return {
    userId: row.userId,
    traitName: row.trait,
    traitValue: row.score,
    confidence: row.confidence,
    evidenceCount: row.occurrences,
    sourceLayer: BRAIN_FEEDBACK_SOURCE,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/**
 * The rows the migration inserts: brain feedback traits only, and never one that
 * already exists for that user in `behavioral_traits` (same rule as ON CONFLICT DO NOTHING).
 */
export function planTraitCopy(
  traitScores: TraitScoreRow[],
  existing: Array<Pick<BehavioralTraitRow, "userId" | "traitName">>,
): BehavioralTraitRow[] {
  const taken = new Set(existing.map((r) => `${r.userId}\u0000${r.traitName}`));
  const copyable = new Set<string>(BRAIN_FEEDBACK_TRAITS);
  return traitScores
    .filter((r) => copyable.has(r.trait) && !taken.has(`${r.userId}\u0000${r.trait}`))
    .map(mapTraitScoreRow);
}

/** A `behavioral_traits` row in the `{ trait, score, confidence }` shape the prompts read. */
export function toTraitView(row: Pick<BehavioralTraitRow, "traitName" | "traitValue"> & { confidence?: number | null }) {
  return { trait: row.traitName, score: row.traitValue, confidence: row.confidence ?? null };
}
