/**
 * L4 brain feedback — pure rules (no database).
 *
 * Each decision mode moves one trait:
 *   founder   → founder_drive
 *   architect → system_thinking
 *   operator  → momentum
 *
 * Score update (scores are 0..1):
 *   accepted: score + 0.05
 *   rejected: score − 0.10
 *   a trait that does not exist yet starts at TRAIT_BASELINE (0.5), then the step applies.
 *   Every result is clamped to 0..1 (read, modify, write with clamp).
 *   ignored: no change.
 */

export const TRAIT_BASELINE = 0.5;
export const ACCEPT_STEP = 0.05;
export const REJECT_STEP = 0.1;

const MODE_TRAIT: Record<string, string> = {
  founder: "founder_drive",
  architect: "system_thinking",
  operator: "momentum",
};

const clamp = (n: number, min = 0, max = 1) => Math.max(min, Math.min(max, n));

/** The trait a decision in this mode moves, or null when the mode has none. */
export function traitForMode(mode: string): string | null {
  return MODE_TRAIT[mode] ?? null;
}

/** New score after one feedback event. `current` is null when the trait row does not exist yet. */
export function applyTraitFeedback(input: {
  current: number | null;
  feedbackType: "accepted" | "rejected" | "ignored";
}): number {
  const base = input.current ?? TRAIT_BASELINE;
  if (input.feedbackType === "accepted") return clamp(base + ACCEPT_STEP);
  if (input.feedbackType === "rejected") return clamp(base - REJECT_STEP);
  return clamp(base);
}
