/**
 * Layer 4 — adaptive interface defaults (R12).
 *
 * The /persona "Adaptive interface" card saves preferences. These helpers turn the
 * saved output length into a draft length and the saved mode into the default mode
 * for /cognitive Decide. Pure: no database access.
 */

export type DraftLength = "short" | "medium" | "long";
export type CognitiveMode = "operator" | "founder" | "architect";

/** Word targets for each saved length. */
export const LENGTH_WORDS: Record<DraftLength, number> = { short: 60, medium: 120, long: 220 };

/**
 * Explicit platform caps, mirroring PLATFORM_CONSTRAINTS in output/generator.ts:
 * LinkedIn "max 250 words", X "each post under 280 characters" (about 6 characters
 * per word, counting the space). Platforms without a stated cap are not limited here.
 */
const PLATFORM_LENGTH_CAPS: Partial<Record<string, { words?: number; chars?: number }>> = {
  linkedin: { words: 250 },
  x: { chars: 280 },
};

const CHARS_PER_WORD = 6;

export function resolveDraftLength(preferred: string | null | undefined, platform: string) {
  const name: DraftLength = preferred === "short" || preferred === "medium" || preferred === "long" ? preferred : "medium";
  const base = LENGTH_WORDS[name];
  const cap = PLATFORM_LENGTH_CAPS[platform];
  let words = base;
  if (cap?.words) words = Math.min(words, cap.words);
  if (cap?.chars) words = Math.min(words, Math.floor(cap.chars / CHARS_PER_WORD));
  return { preferred: name, words, capped: words < base };
}

export function resolveDefaultMode(preferred: string | null | undefined): CognitiveMode {
  return preferred === "founder" || preferred === "architect" ? preferred : "operator";
}
