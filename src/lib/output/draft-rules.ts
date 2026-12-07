/**
 * The generator's own RULES list for a draft, as a pure function.
 *
 * Owner ruling, 2026-12-07 ("Yes, confirmed rule wins in code"): a generator line on a
 * point a confirmed voice rule covers is left out, so the prompt cannot say "SHORT
 * sentences only" beside V-08 or "NO FLUFF" beside V-05. The map of point to rule is
 * in src/lib/persona/voice/precedence.ts. With nothing covered the list is word for
 * word what the generator sent before.
 */

import { NO_POINTS, type PersonaPoint } from "../persona/voice/precedence";

interface DraftRule {
  text: string;
  /** The point this line makes, when a confirmed voice rule can cover it. */
  point?: PersonaPoint;
}

const DRAFT_RULES: DraftRule[] = [
  { text: "Adopt the user's voice PERFECTLY." },
  { text: "SHORT sentences only.", point: "sentenceLength" },
  { text: 'NO FLUFF. NO generic "hooks" or corporate "In today\'s world" intros.', point: "filler" },
  { text: "DIRECT, high-signal tone." },
  { text: "The output must be ready to publish immediately." },
];

/** The numbered rule lines, platform rule last. Lines on a covered point are left out. */
export function draftRuleLines(platformRule: string, covered: ReadonlySet<PersonaPoint> = NO_POINTS): string[] {
  return [...DRAFT_RULES.filter((r) => !r.point || !covered.has(r.point)).map((r) => r.text), `Platform Rules: ${platformRule}`]
    .map((text, i) => `${i + 1}. ${text}`);
}

/**
 * The whole RULES block for the prompt: the numbered lines, then the length line
 * (draft-style.ts writes it as rule 7) renumbered to follow them. Indented as before.
 */
export function draftRulesBlock(platformRule: string, lengthLine: string, covered: ReadonlySet<PersonaPoint> = NO_POINTS): string {
  const lines = draftRuleLines(platformRule, covered).map((l) => `    ${l}`);
  const length = lengthLine.replace(/^(\s*)7\./, `$1${lines.length + 1}.`);
  return [...lines, length].join("\n");
}
