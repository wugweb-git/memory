/**
 * Voice skill bridge: take the overall persona confidence out of a stored export.
 *
 * Owner ruling, 2026-12-07 ("Clear the figure in old rows"): snapshots stored before
 * the export stopped handing over the overall figure still hold it. This removes
 * exactly three things from one stored snapshot and touches nothing else:
 *
 *   style.confidenceScore
 *   confidence.overallPersonaScore
 *   confidenceDelta on each timeline entry
 *
 * Pure, no I/O. The input is never changed; a new value is returned. Running it on
 * its own output removes nothing, so the script that uses it can be run twice.
 * Used by scripts/clear-snapshot-overall-confidence.ts, which the owner runs.
 */

export interface ScrubCounts {
  styleConfidenceScore: number;
  overallPersonaScore: number;
  timelineConfidenceDelta: number;
}

export interface ScrubResult {
  /** The snapshot without the three things. The same reference as the input when nothing was held. */
  snapshot: unknown;
  /** True when at least one key was removed. */
  changed: boolean;
  removed: ScrubCounts;
}

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => !!v && typeof v === 'object' && !Array.isArray(v);

export function emptyScrubCounts(): ScrubCounts {
  return { styleConfidenceScore: 0, overallPersonaScore: 0, timelineConfidenceDelta: 0 };
}

function without(obj: Rec, key: string): Rec {
  const out: Rec = {};
  for (const k of Object.keys(obj)) if (k !== key) out[k] = obj[k];
  return out;
}

export function scrubOverallConfidence(snapshot: unknown): ScrubResult {
  const removed = emptyScrubCounts();
  if (!isRec(snapshot)) return { snapshot, changed: false, removed };
  let out: Rec = snapshot;

  if (isRec(out.style) && 'confidenceScore' in out.style) {
    out = { ...out, style: without(out.style, 'confidenceScore') };
    removed.styleConfidenceScore = 1;
  }
  if (isRec(out.confidence) && 'overallPersonaScore' in out.confidence) {
    out = { ...out, confidence: without(out.confidence, 'overallPersonaScore') };
    removed.overallPersonaScore = 1;
  }
  if (Array.isArray(out.timeline)) {
    let hits = 0;
    const timeline = out.timeline.map((e) => {
      if (isRec(e) && 'confidenceDelta' in e) {
        hits += 1;
        return without(e, 'confidenceDelta');
      }
      return e;
    });
    if (hits > 0) {
      out = { ...out, timeline };
      removed.timelineConfidenceDelta = hits;
    }
  }

  const changed = out !== snapshot;
  return { snapshot: out, changed, removed };
}

/** Adds one row's counts to a running total, for the script's summary. */
export function addScrubCounts(total: ScrubCounts, row: ScrubCounts): ScrubCounts {
  return {
    styleConfidenceScore: total.styleConfidenceScore + row.styleConfidenceScore,
    overallPersonaScore: total.overallPersonaScore + row.overallPersonaScore,
    timelineConfidenceDelta: total.timelineConfidenceDelta + row.timelineConfidenceDelta,
  };
}
