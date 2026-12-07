/**
 * Layer 4 — Rebuild groups (pure: no database).
 *
 * Every rebuild gets a rebuildId, and every persona_evolution_logs row it writes
 * carries it in `reason` as "persona_rebuild:<rebuildId>". No new column, so no
 * migration. Rows of one rebuild:
 *   - changedField "writingStyle" | "communicationStyle" | "decisionStyle" (oldValue = before)
 *   - changedField "confidence"  (confidenceDelta = the change the rebuild made)
 *   - changedField "trait:<name>" for each of the six traits
 *     (oldValue = { traitValue, confidence, evidenceCount } before, or { absent: true })
 *
 * Rolling back a rebuild writes rows with reason "rollback:<rebuildId>" so it can be
 * recognised and cannot be applied twice.
 */

export const REBUILD_REASON_PREFIX = "persona_rebuild:";
export const ROLLBACK_REASON_PREFIX = "rollback:";
export const TRAIT_FIELD_PREFIX = "trait:";
export const ROLLBACK_FIELDS = ["communicationStyle", "writingStyle", "decisionStyle"] as const;
export type StyleField = (typeof ROLLBACK_FIELDS)[number];

export interface LogRow {
  id: string;
  changedField: string | null;
  oldValue: unknown;
  newValue: unknown;
  reason: string | null;
  confidenceDelta: number | null;
  createdAt: Date | string | number;
}

export type TraitSnapshot = { traitValue: number; confidence: number; evidenceCount: number };

export const rebuildTag = (rebuildId: string) => `${REBUILD_REASON_PREFIX}${rebuildId}`;
export const rollbackTag = (rebuildId: string) => `${ROLLBACK_REASON_PREFIX}${rebuildId}`;

function idAfter(reason: string | null, prefix: string): string | null {
  if (!reason || !reason.startsWith(prefix)) return null;
  const id = reason.slice(prefix.length);
  return id.length > 0 ? id : null;
}

export const rebuildIdOf = (reason: string | null) => idAfter(reason, REBUILD_REASON_PREFIX);
export const rollbackIdOf = (reason: string | null) => idAfter(reason, ROLLBACK_REASON_PREFIX);

export type TimelineEntry =
  | { kind: "row"; row: LogRow }
  | { kind: "rebuild"; rebuildId: string; createdAt: LogRow["createdAt"]; rows: LogRow[] };

/**
 * Timeline entries in the order given (newest first). The rows of one rebuild are
 * shown as one entry, placed where its newest row first appears.
 */
export function groupTimeline(rows: LogRow[]): TimelineEntry[] {
  const entries: TimelineEntry[] = [];
  const byId = new Map<string, Extract<TimelineEntry, { kind: "rebuild" }>>();
  for (const row of rows) {
    const id = rebuildIdOf(row.reason);
    if (!id) {
      entries.push({ kind: "row", row });
      continue;
    }
    const existing = byId.get(id);
    if (existing) {
      existing.rows.push(row);
    } else {
      const entry = { kind: "rebuild" as const, rebuildId: id, createdAt: row.createdAt, rows: [row] };
      byId.set(id, entry);
      entries.push(entry);
    }
  }
  return entries;
}

export type RebuildRollbackPlan =
  | { ok: false; reason: "not_found" | "already_rolled_back" }
  | {
      ok: true;
      fields: Array<{ field: StyleField; value: Record<string, unknown> }>;
      /** Confidence change the rebuild made; the rollback subtracts it. */
      confidenceDelta: number;
      /** restore === null means the trait did not exist before the rebuild, so remove it. */
      traits: Array<{ traitName: string; restore: TraitSnapshot | null }>;
    };

const asRecord = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

/** Work out, from the log rows, what undoing one rebuild means. Pure; the database step applies it. */
export function planRebuildRollback(rebuildId: string, rows: LogRow[]): RebuildRollbackPlan {
  const group = rows.filter((r) => rebuildIdOf(r.reason) === rebuildId);
  if (group.length === 0) return { ok: false, reason: "not_found" };
  if (rows.some((r) => rollbackIdOf(r.reason) === rebuildId)) return { ok: false, reason: "already_rolled_back" };

  const fields: Array<{ field: StyleField; value: Record<string, unknown> }> = [];
  for (const field of ROLLBACK_FIELDS) {
    const row = group.find((r) => r.changedField === field);
    if (row) fields.push({ field, value: asRecord(row.oldValue) });
  }

  const confidenceRow = group.find((r) => r.changedField === "confidence");
  const confidenceDelta = confidenceRow?.confidenceDelta ?? 0;

  const traits = group
    .filter((r) => (r.changedField ?? "").startsWith(TRAIT_FIELD_PREFIX))
    .map((r) => {
      const traitName = (r.changedField as string).slice(TRAIT_FIELD_PREFIX.length);
      const before = asRecord(r.oldValue);
      if (before.absent === true) return { traitName, restore: null };
      return {
        traitName,
        restore: {
          traitValue: Number(before.traitValue ?? 0.5),
          confidence: Number(before.confidence ?? 0.5),
          evidenceCount: Number(before.evidenceCount ?? 0),
        },
      };
    });

  return { ok: true, fields, confidenceDelta, traits };
}

/** Reader-facing label for a log reason. Raw tags never reach the timeline. */
export function describeReason(reason: string | null): string {
  if (!reason) return "No reason recorded";
  if (reason.startsWith(REBUILD_REASON_PREFIX) || reason === "persona_rebuild") return "Rebuild";
  if (reason.startsWith(ROLLBACK_REASON_PREFIX) || reason === "rollback") return "Rolled back";
  if (reason.startsWith("scheduled_evolution:") || reason === "daily_refresh") return "Daily refresh";
  if (reason === "weekly_decay") return "Weekly decay (no new writing)";
  if (reason.startsWith("brain_feedback:")) return `Brain feedback: ${reason.slice("brain_feedback:".length)}`;
  return reason;
}
