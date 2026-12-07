/**
 * Voice skill bridge: which kind of piece a stored piece is, and which pieces count.
 *
 * Mapping field: `OutputLog.platform` (the only stored per-piece field that says
 * what kind of piece a text is). Anything not listed lands in the `unmapped`
 * bucket, which is reported on its own and counts toward no mode.
 *
 * Counting follows the shared confidence standard
 * (`wugweb-voice/references/confidence-standard.md`): a piece is an example only
 * when the app already treats it as verified human (`OutputFingerprint.verifiedHuman`,
 * the app's own contamination verdict; no new detector here) AND it is not text a
 * model produced. Every `OutputLog` row is written by the output generator, so
 * today such rows are reported under `modelGenerated` and never as examples.
 *
 * Pure, no I/O.
 */

import { VOICE_MODE_KEYS, type VoiceModeKey } from './modes';

export const UNMAPPED_MODE = 'unmapped' as const;
export type MappedMode = VoiceModeKey | typeof UNMAPPED_MODE;

/** `OutputLog.platform` value -> mode key. Only unambiguous platforms are listed. */
export const PLATFORM_TO_MODE: Readonly<Record<string, VoiceModeKey>> = {
  linkedin: 'linkedin-post',
  portfolio: 'case-study',
  behance: 'captions',
  dribbble: 'captions',
};

/** Maps one stored piece to a mode key from its `platform` value. */
export function modeForPlatform(platform: unknown): MappedMode {
  if (typeof platform !== 'string') return UNMAPPED_MODE;
  const key = platform.trim().toLowerCase();
  return Object.prototype.hasOwnProperty.call(PLATFORM_TO_MODE, key) ? PLATFORM_TO_MODE[key] : UNMAPPED_MODE;
}

export interface StoredPiece {
  /** `OutputLog.platform`. */
  platform: string | null | undefined;
  /** The app's own verdict for this piece (`OutputFingerprint.verifiedHuman`). */
  verifiedHuman: boolean;
  /** True when a model wrote the piece (an output-generator draft). */
  modelGenerated: boolean;
}

export interface ModeExampleCounts {
  /** Counted examples per mode: verified human and not model-written. */
  examples: Record<VoiceModeKey, number>;
  /** Verified human, not model-written, but of no known kind. Counts toward no mode. */
  unmapped: number;
  /** Pieces that did not count, by reason. */
  excluded: {
    notVerifiedHuman: number;
    /** Passed the app's check but a model wrote them, so they are not examples. */
    modelGenerated: number;
    modelGeneratedByMode: Record<MappedMode, number>;
  };
  piecesSeen: number;
}

function zeroModes(): Record<VoiceModeKey, number> {
  return Object.fromEntries(VOICE_MODE_KEYS.map((k) => [k, 0])) as Record<VoiceModeKey, number>;
}

/** Counts examples per mode. Each piece is counted once, in one mode. */
export function countModeExamples(pieces: readonly StoredPiece[]): ModeExampleCounts {
  const out: ModeExampleCounts = {
    examples: zeroModes(),
    unmapped: 0,
    excluded: {
      notVerifiedHuman: 0,
      modelGenerated: 0,
      modelGeneratedByMode: { ...zeroModes(), [UNMAPPED_MODE]: 0 },
    },
    piecesSeen: pieces.length,
  };
  for (const piece of pieces) {
    if (piece.verifiedHuman !== true) {
      out.excluded.notVerifiedHuman += 1;
      continue;
    }
    const mode = modeForPlatform(piece.platform);
    if (piece.modelGenerated) {
      out.excluded.modelGenerated += 1;
      out.excluded.modelGeneratedByMode[mode] += 1;
      continue;
    }
    if (mode === UNMAPPED_MODE) out.unmapped += 1;
    else out.examples[mode] += 1;
  }
  return out;
}
