/**
 * Layer 4 — style pass settings for a draft (R7).
 *
 * The generator passes the persona's real confidence and directness into the style
 * pass. Memo keeps its previous settings exactly (fixed confidence, no directness
 * trim), so its output does not change.
 */

import type { StyleEnforcementInput } from "@/lib/persona/types";

export interface DraftPersonaSignal {
  confidence: number;
  directness: number | null;
}

export function draftStyleFor(
  platform: string,
  persona: DraftPersonaSignal,
): Omit<StyleEnforcementInput, "content"> {
  if (platform === "memo") {
    return { confidence: 0.75, style: { verbosity: "short", structure: "bulleted" } };
  }
  return {
    confidence: persona.confidence,
    style: {
      verbosity: "medium",
      structure: "hybrid",
      ...(persona.directness !== null ? { directness: persona.directness } : {}),
    },
  };
}

/**
 * The length line added to the generation prompt. Memo keeps its prompt exactly as
 * before, so it gets no length line.
 */
export function lengthRuleFor(platform: string, words: number): string {
  if (platform === "memo") return "";
  return `    7. Length: no more than ${words} words.`;
}

/** Plain sentence for one entry in the style pass's change list. */
export function describeStyleChange(change: string): string {
  if (change === "collapsed_whitespace") return "Collapsed extra blank lines.";
  if (change === "converted_to_bullets") return "Converted to bullets.";
  if (change === "trimmed_filler_phrases") return "Trimmed filler phrases.";
  const cut = change.match(/^truncated_from_(\d+)_to_6_lines$/);
  if (cut) return `Shortened from ${cut[1]} lines to 6.`;
  const passive = change.match(/^flagged_(\d+)_passive_constructions$/);
  if (passive) {
    const n = Number(passive[1]);
    return `Flagged ${n} passive construction${n === 1 ? "" : "s"}. Not rewritten.`;
  }
  const plain = change.replace(/_/g, " ");
  return `${plain.charAt(0).toUpperCase()}${plain.slice(1)}.`;
}
