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

/**
 * Items a blind test needs before its result can lift a mode to high: five real and
 * five generated pieces (wugweb-voice `references/blind-test.md`, design step 1).
 * A starting point; the owner has not yet set the number.
 */
export const MIN_BLIND_TEST_ITEMS = 10;

/** A blind test as stored in the app (`voice_blind_tests`). */
export interface StoredBlindTest {
  testedAt: string;
  items: number;
  /** "not_detected" is the pass: judges could not pick the drafts at this many items. */
  result: 'detected' | 'not_detected';
}

/** True only for a stored result where the drafts were not detected at enough items. */
export function isBlindTestPass(test: StoredBlindTest | null | undefined): boolean {
  return (
    !!test &&
    test.result === 'not_detected' &&
    Number.isInteger(test.items) &&
    test.items >= MIN_BLIND_TEST_ITEMS &&
    Number.isFinite(new Date(test.testedAt).getTime())
  );
}

/**
 * Level of one mode from its counted examples. High needs, as well, a stored blind
 * test for that mode whose latest result is a pass; nothing else can claim one.
 */
export function modeConfidenceLevel(
  examples: number,
  opts: { lastBlindTest?: StoredBlindTest | null } = {},
): VoiceConfidenceLevel {
  if (countOf(examples) < MIN_EXAMPLES_FOR_MEDIUM) return 'low';
  return isBlindTestPass(opts.lastBlindTest) ? 'high' : 'medium';
}

/**
 * Level of a single trait or measure from the examples behind it. Same
 * thresholds; never high, because a trait cannot pass a blind test on its own.
 */
export function traitConfidenceLevel(evidenceCount: number): Exclude<VoiceConfidenceLevel, 'high'> {
  return countOf(evidenceCount) < MIN_EXAMPLES_FOR_MEDIUM ? 'low' : 'medium';
}
