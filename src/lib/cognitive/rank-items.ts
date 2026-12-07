/**
 * Rank reconciliation (L3, R9).
 * The model may rename, invent or drop items. The owner's list is the truth:
 * each input item appears exactly once. Ranked entries that match an input
 * item keep the model's reason; entries that match nothing are dropped; inputs
 * the model left out are appended at the end.
 * Pure: no model call, no database.
 */
import { tokenize } from './grounding';

export interface RankedEntry {
  item: string;
  rank: number;
  reason: string;
  signal_match: string;
}

/** Share of meaningful words; a renamed item keeps most of its words. */
const MATCH_THRESHOLD = 0.5;

function similarity(a: string, b: string): number {
  const wa = new Set(tokenize(a));
  const wb = new Set(tokenize(b));
  if (wa.size === 0 || wb.size === 0) return 0;
  let shared = 0;
  for (const w of wa) if (wb.has(w)) shared++;
  return shared / (wa.size + wb.size - shared);
}

export function reconcileRanking(inputItems: string[], ranked: unknown[]): RankedEntry[] {
  const unmatched = inputItems.map((text, index) => ({ text, index }));
  const picked: Array<{ index: number; reason: string; signal_match: string }> = [];

  for (const raw of Array.isArray(ranked) ? ranked : []) {
    const entry = (raw ?? {}) as Record<string, unknown>;
    const text = typeof entry.item === 'string' ? entry.item : '';
    if (!text || unmatched.length === 0) continue;

    let best = -1;
    let bestScore = 0;
    unmatched.forEach((u, i) => {
      const score = u.text.trim().toLowerCase() === text.trim().toLowerCase() ? 1 : similarity(u.text, text);
      if (score > bestScore) { bestScore = score; best = i; }
    });
    if (best < 0 || bestScore < MATCH_THRESHOLD) continue;

    const [hit] = unmatched.splice(best, 1);
    picked.push({
      index: hit.index,
      reason: typeof entry.reason === 'string' ? entry.reason : '',
      signal_match: typeof entry.signal_match === 'string' ? entry.signal_match : '',
    });
  }

  const out: RankedEntry[] = picked.map((p) => ({
    item: inputItems[p.index],
    rank: 0,
    reason: p.reason,
    signal_match: p.signal_match,
  }));
  for (const u of unmatched) {
    out.push({ item: u.text, rank: 0, reason: 'Not ranked by the model; kept at the end.', signal_match: '' });
  }
  return out.map((e, i) => ({ ...e, rank: i + 1 }));
}
