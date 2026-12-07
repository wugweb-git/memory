/**
 * Voice skill bridge: the shared confidence standard.
 *
 * One standard for how sure anything is about the owner's writing, shared with
 * the wugweb-voice skill (`references/confidence-standard.md`):
 *  - the unit is the kind of piece (mode), never one figure for everything;
 *  - low under three counted examples in the mode;
 *  - medium at three or more;
 *  - high only when the mode has also passed a blind test.
 *
 * A level never rises because time passed, a rebuild ran or another mode rose.
 * This module is separate from, and does not touch, the persona's existing
 * overall `confidenceScore`. Pure, no I/O.
 */

export type VoiceConfidenceLevel = 'low' | 'medium' | 'high';

/** Counted examples a mode needs before it leaves "low". */
export const MIN_EXAMPLES_FOR_MEDIUM = 3;

/** An example shorter than this is a weak hint, not an example. */
export const MIN_EXAMPLE_WORDS = 40;

function countOf(examples: number): number {
  return Number.isFinite(examples) && examples > 0 ? Math.floor(examples) : 0;
}

/** Level of one mode from its counted examples. High needs a passed blind test as well. */
export function modeConfidenceLevel(
  examples: number,
  opts: { blindTestPassed?: boolean } = {},
): VoiceConfidenceLevel {
  if (countOf(examples) < MIN_EXAMPLES_FOR_MEDIUM) return 'low';
  return opts.blindTestPassed === true ? 'high' : 'medium';
}

/**
 * Level of a single trait or measure from the examples behind it. Same
 * thresholds; never high, because a trait cannot pass a blind test on its own.
 */
export function traitConfidenceLevel(evidenceCount: number): Exclude<VoiceConfidenceLevel, 'high'> {
  return countOf(evidenceCount) < MIN_EXAMPLES_FOR_MEDIUM ? 'low' : 'medium';
}
