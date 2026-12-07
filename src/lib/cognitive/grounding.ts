/**
 * Grounding (L3, R7): does a recommendation name something from the context?
 *
 * Whole words only, 3 or more letters, and a stop-word list so that question
 * words and generic nouns ("what", "ways", "status") never count as evidence.
 * Pure: no model call, no database.
 */

/** Words that never ground a claim. Question words, function words and generic nouns. */
export const STOP_WORDS: ReadonlySet<string> = new Set([
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'these', 'those', 'are', 'was', 'were', 'has', 'have',
  'had', 'not', 'but', 'you', 'your', 'our', 'their', 'its', 'into', 'about', 'over', 'under', 'than', 'then',
  'them', 'they', 'will', 'would', 'should', 'could', 'can', 'may', 'might', 'must', 'shall', 'does', 'did',
  'doing', 'done', 'make', 'made', 'need', 'needs', 'want', 'like', 'just', 'also', 'very', 'more', 'most',
  'some', 'any', 'all', 'each', 'every', 'only', 'there', 'here', 'where', 'when', 'what', 'which', 'who',
  'whom', 'whose', 'how', 'why', 'get', 'got', 'put', 'take', 'try', 'use', 'using', 'one', 'two', 'out',
  'off', 'too', 'now', 'today', 'tomorrow', 'next', 'please', 'ways', 'way', 'thing', 'things', 'stuff',
  'status', 'super', 'item', 'items', 'data', 'info', 'other', 'others', 'new', 'old', 'good', 'best',
  'work', 'plan', 'step', 'steps', 'goal', 'goals',
]);

/** Lowercase letter/digit runs. Keeps only tokens of 3+ characters that are not stop words. */
export function tokenize(text: string): string[] {
  return (String(text ?? '').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])
    .filter((t) => t.length >= 3 && !STOP_WORDS.has(t));
}

/** Meaningful terms from entity names and signal types. */
export function groundingTerms(names: Array<string | null | undefined>): Set<string> {
  const terms = new Set<string>();
  for (const name of names) for (const t of tokenize(name ?? '')) terms.add(t);
  return terms;
}

/** True when at least one whole meaningful word of `text` is a grounding term. */
export function isGrounded(text: string, terms: ReadonlySet<string>): boolean {
  if (terms.size === 0) return false;
  return tokenize(text).some((t) => terms.has(t));
}
