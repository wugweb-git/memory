/**
 * Numeric priority for packet sorting (M2 R13). Priorities are stored as text
 * (low | medium | high | critical); sorting that text alphabetically puts
 * "critical" after "low". Rank them numerically instead. Pure, client-safe.
 */

export const PRIORITY_RANK: Record<string, number> = { critical: 4, high: 3, medium: 2, low: 1 };

/** Unknown or missing priorities count as medium, the schema default. */
export function priorityRank(priority: unknown): number {
  return typeof priority === 'string' && priority in PRIORITY_RANK ? PRIORITY_RANK[priority] : PRIORITY_RANK.medium;
}

/** Highest priority first; ties go to the newest item, then keep input order. */
export function sortByPriority<T>(
  items: T[],
  getPriority: (item: T) => unknown,
  getTime: (item: T) => number,
): T[] {
  return items
    .map((item, index) => ({ item, index }))
    .sort((a, b) =>
      priorityRank(getPriority(b.item)) - priorityRank(getPriority(a.item))
      || getTime(b.item) - getTime(a.item)
      || a.index - b.index,
    )
    .map((x) => x.item);
}
