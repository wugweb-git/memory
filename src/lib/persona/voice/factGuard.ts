/**
 * Facts first (IP7).
 *
 * Before a style pass, list every number, quoted string and scope word (all, every,
 * only, never, always, none, no one). After the pass, compare the lists. An edit
 * that changes or drops one is refused: the pass returns the text as it was.
 * A voice rule never beats a fact (wugweb-voice SKILL.md, the voice check, step 1).
 *
 * The patterns match `scripts/check.mjs` in the skill, so the app and the skill
 * list the same facts. Pure, no I/O.
 */

export type FactKind = 'number' | 'quote' | 'scope word';

export interface Fact {
  kind: FactKind;
  text: string;
}

const NUMBER = /(?:[£$€₹]\s?)?\b\d(?:[\d,.]*\d)?(?:\s?%|\s?percent\b|(?:x|k|mb|gb|px|ms)\b)?/gi;
const QUOTE = /[“"]([^”"]{2,})[”"]/g;
const SCOPE = /\b(all|every|only|never|always|none|no one)\b/gi;

/** Every fact in a text, in the order it appears. */
export function listFacts(text: string): Fact[] {
  const facts: Fact[] = [];
  const src = String(text ?? '');
  for (const m of src.matchAll(NUMBER)) facts.push({ kind: 'number', text: m[0].trim() });
  for (const m of src.matchAll(QUOTE)) facts.push({ kind: 'quote', text: m[1] });
  for (const m of src.matchAll(SCOPE)) facts.push({ kind: 'scope word', text: m[0].toLowerCase() });
  return facts;
}

const keyOf = (f: Fact) => `${f.kind}\u0000${f.text.toLowerCase()}`;

function counts(facts: Fact[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const f of facts) out.set(keyOf(f), (out.get(keyOf(f)) ?? 0) + 1);
  return out;
}

export interface FactComparison {
  /** True only when every fact before is still there, the same number of times, and nothing new has been added. */
  ok: boolean;
  lost: Fact[];
  added: Fact[];
}

/** Compares the facts of a text before and after an edit. Multiset comparison: a repeated number counts each time. */
export function compareFacts(before: string, after: string): FactComparison {
  const b = listFacts(before);
  const a = listFacts(after);
  const cb = counts(b);
  const ca = counts(a);
  const lost: Fact[] = [];
  const added: Fact[] = [];
  for (const [k, n] of cb) {
    const short = n - (ca.get(k) ?? 0);
    if (short > 0) lost.push(...b.filter((f) => keyOf(f) === k).slice(0, short));
  }
  for (const [k, n] of ca) {
    const extra = n - (cb.get(k) ?? 0);
    if (extra > 0) added.push(...a.filter((f) => keyOf(f) === k).slice(0, extra));
  }
  return { ok: lost.length === 0 && added.length === 0, lost, added };
}
