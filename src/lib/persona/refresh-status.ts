/**
 * Layer 4 — Daily refresh status (pure: no database).
 *
 * The daily job (src/jobs/persona-evolution.ts) writes one status row per run into
 * persona_evolution_logs: changedField "refresh_status", reason "daily_refresh",
 * newValue { outcome, at, lastEvidenceAt }. /persona shows the newest one above the timeline.
 *
 * Evidence markers ("evidence_marker", reason "scheduled_evolution:<hash>") are still written
 * only on successful updates. They drive the no-new-evidence check and the decay clock.
 */

export const REFRESH_FIELD = "refresh_status";
export const REFRESH_REASON = "daily_refresh";

export type RefreshOutcome =
  | "updated"
  | "no_new_evidence"
  | "weak_evidence"
  | "insufficient_source_text"
  | "ai_contamination_detected"
  | "error";

export interface RefreshStatus {
  outcome: RefreshOutcome;
  /** ISO time of the run. */
  at: string;
  /** ISO time of the newest evidence marker (last successful update), or null. */
  lastEvidenceAt: string | null;
}

const dateOf = (iso: string) => new Date(iso).toLocaleDateString();

/** The line shown above the timeline. Sentence case; no raw tags. */
export function refreshLabel(status: RefreshStatus | null): string {
  if (!status) return "No daily refresh has run yet";
  switch (status.outcome) {
    case "updated":
      return `Updated on ${dateOf(status.at)}`;
    case "no_new_evidence":
      return status.lastEvidenceAt
        ? `Skipped: no new writing since ${dateOf(status.lastEvidenceAt)}`
        : "Skipped: no new writing since the last update";
    case "ai_contamination_detected":
      return "Skipped: text looked AI-written";
    case "insufficient_source_text":
      return "Skipped: not enough writing yet";
    case "weak_evidence":
      return "Skipped: not enough evidence yet";
    case "error":
      return `Failed on ${dateOf(status.at)}, will retry tomorrow`;
  }
}
