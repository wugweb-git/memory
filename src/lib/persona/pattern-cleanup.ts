/**
 * Layer 4 — communication pattern hygiene.
 *
 * Each persona rebuild appends one row per pattern type. Only the newest row per
 * type says anything current, so older rows are stale and are pruned by the
 * behavioral reconciliation job. Pure helpers here; the job does the I/O.
 */

export interface PatternRow {
  id?: string;
  patternType: string | null;
  createdAt?: Date;
}

function time(row: PatternRow): number {
  return row.createdAt ? row.createdAt.getTime() : 0;
}

/** Newest row per pattern type, newest first. A missing type is its own group. */
export function latestPatternsByType<T extends PatternRow>(rows: T[]): T[] {
  const sorted = [...rows].sort((a, b) => time(b) - time(a));
  const seen = new Set<string>();
  const out: T[] = [];
  for (const row of sorted) {
    const key = row.patternType ?? "";
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(row);
  }
  return out;
}

/** Ids of every row that is not the newest of its type. */
export function staleCommunicationPatternIds(rows: Array<Required<Pick<PatternRow, "id">> & PatternRow>): string[] {
  const keep = new Set(latestPatternsByType(rows).map((r) => r.id));
  return rows.filter((r) => !keep.has(r.id)).map((r) => r.id);
}
