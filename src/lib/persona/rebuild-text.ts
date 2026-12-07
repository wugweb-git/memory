/**
 * Builds the text the persona learns from (pure, no I/O).
 *
 * Only human-written text goes in: text the owner pasted and their public
 * profile. Generated drafts (output logs) are deliberately left out: the LLM
 * wrote them, so learning from them would teach the persona the model's style
 * and trip the AI-contamination gate. Drafts still count towards evidence
 * strength, but their text is never read.
 */
export const REBUILD_TEXT_MAX = 16_000;

export function buildRebuildText(input: { pastedText?: string | null; profileText?: string | null }): string {
  return [input.pastedText?.trim(), input.profileText?.trim()]
    .filter((s): s is string => Boolean(s))
    .join('\n\n')
    .slice(0, REBUILD_TEXT_MAX);
}
