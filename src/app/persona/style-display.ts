/**
 * Pure display rules for the /persona style cards (Module 6, live problems L1 to L5).
 * The style fields mix 0-1 scores, counts, booleans and text; this decides how each
 * key is shown so counts never render as percentage bars and raw values never leak.
 */

export type StyleDisplay =
  | { kind: 'meter'; value: number }
  | { kind: 'text'; text: string }
  | { kind: 'hide' };

/** Keys that are counts, with the noun to show after the number. */
const COUNT_KEYS: Record<string, [singular: string, plural: string]> = {
  sampleCount: ['decision', 'decisions'],
  sentenceCount: ['sentence', 'sentences'],
  paragraphCount: ['paragraph', 'paragraphs'],
  evidenceCount: ['example', 'examples'],
  wordCount: ['word', 'words'],
};

/** Internal measures that mean nothing to the owner. */
const HIDDEN_KEYS = new Set(['punctuationDensity', 'passiveLikelihood']);

export function formatStyleEntry(key: string, value: unknown): StyleDisplay {
  if (value === null || value === undefined || value === '') return { kind: 'hide' };
  if (HIDDEN_KEYS.has(key)) return { kind: 'hide' };

  if (typeof value === 'boolean') return { kind: 'text', text: value ? 'Yes' : 'No' };

  if (typeof value === 'number' && Number.isFinite(value)) {
    const count = COUNT_KEYS[key];
    if (count) {
      const n = Math.round(value);
      return { kind: 'text', text: `${n} ${n === 1 ? count[0] : count[1]}` };
    }
    if (key === 'avgSentenceLength') {
      const n = Math.round(value);
      return { kind: 'text', text: `${n} ${n === 1 ? 'word' : 'words'}` };
    }
    if (value >= 0 && value <= 1) return { kind: 'meter', value };
    return { kind: 'text', text: String(Math.round(value * 10) / 10) };
  }

  return { kind: 'text', text: String(value) };
}

/** True when the writing card's bio summary repeats the communication summary (L3). */
export function isDuplicateSummary(writing: unknown, communication: unknown): boolean {
  const bio = (writing as Record<string, unknown> | null)?.bioSummary;
  const summary = ((communication as Record<string, unknown> | null)?.synthesis as Record<string, unknown> | undefined)?.summary;
  return typeof bio === 'string' && typeof summary === 'string' && bio.trim() === summary.trim();
}

/** Confidence wording for a learned trait (L5): plain, no false precision. */
export function traitConfidenceText(confidence: number, evidenceCount: number): string {
  const level = confidence >= 0.75 ? 'High' : confidence >= 0.5 ? 'Medium' : 'Low';
  return `${level} confidence, from ${evidenceCount} ${evidenceCount === 1 ? 'reading' : 'readings'}`;
}
