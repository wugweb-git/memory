/**
 * Gaps domain map (L3, R4 with M3 R5).
 * Signal categories are written by the L2 rules (processing/signals.ts). Gaps
 * compares them with the six professional domains through this map, so a
 * domain counts as covered when a real category feeds it.
 * Pure: no model call, no database.
 */

export const EXPECTED_DOMAINS = ['technical', 'leadership', 'product', 'communication', 'financial', 'creative'] as const;
export type Domain = (typeof EXPECTED_DOMAINS)[number];

/** Signal category → professional domain. Unmapped categories cover nothing. */
export const DOMAIN_MAP: Record<string, Domain> = {
  engineering: 'technical',
  research: 'technical',
  technical: 'technical',
  coordination: 'leadership',
  leadership: 'leadership',
  product: 'product',
  dialogue: 'communication',
  broadcast: 'communication',
  communication: 'communication',
  money: 'financial',
  financial: 'financial',
  authoring: 'creative',
  media: 'creative',
  creative: 'creative',
};

export function signalDomains(categories: Array<string | null | undefined>): { covered: Domain[]; missing: Domain[] } {
  const covered = new Set<Domain>();
  for (const c of categories) {
    const d = DOMAIN_MAP[String(c ?? '').toLowerCase()];
    if (d) covered.add(d);
  }
  return {
    covered: EXPECTED_DOMAINS.filter((d) => covered.has(d)),
    missing: EXPECTED_DOMAINS.filter((d) => !covered.has(d)),
  };
}
