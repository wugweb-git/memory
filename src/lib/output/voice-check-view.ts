/**
 * Voice check, as shown on the draft screen.
 *
 * Reads the summary the generator stored beside a draft
 * (`personaSnapshot.voiceCheck`) and turns it into plain lines for display.
 * Pure and defensive: the stored value is untyped JSON, older drafts have none,
 * and nothing here throws. It reports only. It never changes a draft.
 */

import type { VoiceCheckSummary } from "@/lib/persona/voice/reportOnly";

export type { VoiceCheckSummary };

export interface VoiceCheckReasonView {
  key: string;
  /** For example "Line 3" (empty when the line is unknown). */
  where: string;
  rule: string;
  found: string;
  proposed: string | null;
}

export interface VoiceCheckView {
  state: "pass" | "fail" | "not-run" | "missing";
  headline: string;
  detail: string | null;
  reasons: VoiceCheckReasonView[];
  /** Set when more breaks were counted than are listed. */
  more: string | null;
  /** Candidate words found. Questions for the owner, never failures. */
  questions: string | null;
}

const MAX_TEXT = 200;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function count(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0;
}

function text(v: unknown): string {
  return typeof v === "string" ? v.slice(0, MAX_TEXT) : "";
}

/**
 * The stored summary from a draft's persona snapshot, or null when there is
 * none or it is not in a shape this screen can trust.
 */
export function readVoiceCheck(personaSnapshot: unknown): VoiceCheckSummary | null {
  try {
    if (!isRecord(personaSnapshot)) return null;
    return normaliseVoiceCheck(personaSnapshot.voiceCheck);
  } catch {
    return null;
  }
}

/** Same check for a summary that arrives on its own (the generate response). */
export function normaliseVoiceCheck(raw: unknown): VoiceCheckSummary | null {
  try {
    if (!isRecord(raw)) return null;
    const result = raw.result;
    if (result !== "pass" && result !== "fail" && result !== "not-run") return null;
    const reasons = (Array.isArray(raw.reasons) ? raw.reasons : [])
      .filter(isRecord)
      .map((r) => {
        const proposed = text(r.proposed);
        return {
          line: count(r.line),
          rule: text(r.rule),
          found: text(r.found),
          ...(proposed ? { proposed } : {}),
        };
      })
      .filter((r) => r.rule || r.found);
    const note = text(raw.note);
    return {
      mode: "report-only",
      result,
      reasons,
      reasonCount: Math.max(count(raw.reasonCount), reasons.length),
      questionCount: count(raw.questionCount),
      ...(note ? { note } : {}),
    };
  } catch {
    return null;
  }
}

function notRunDetail(note: string | undefined): string {
  if (note === "switched off") return "The voice check is switched off.";
  if (note === "no text") return "There was no text to check.";
  return "The check could not run on this draft.";
}

/** Plain lines for the "Voice check" block. Accepts anything; never throws. */
export function voiceCheckView(raw: unknown): VoiceCheckView {
  const summary = normaliseVoiceCheck(raw);
  if (!summary) {
    return {
      state: "missing",
      headline: "Not checked (made before the voice check existed)",
      detail: null,
      reasons: [],
      more: null,
      questions: null,
    };
  }
  if (summary.result === "not-run") {
    return { state: "not-run", headline: "Not checked", detail: notRunDetail(summary.note), reasons: [], more: null, questions: null };
  }

  const n = summary.questionCount;
  const questions =
    n === 0 ? "No candidate words found." : `${n} candidate word${n === 1 ? "" : "s"} found. These are questions, not rule breaks.`;

  if (summary.result === "pass") {
    return {
      state: "pass",
      headline: "No rule broken",
      detail: "The check found nothing. It looks for a fixed set of mechanical rules, so this is not proof the draft is on voice.",
      reasons: [],
      more: null,
      questions,
    };
  }

  const total = summary.reasonCount;
  const reasons = summary.reasons.map((r, i) => ({
    key: `${i}-${r.line}-${r.rule}`,
    where: r.line > 0 ? `Line ${r.line}` : "",
    rule: r.rule || "Rule not named",
    found: r.found,
    proposed: r.proposed ?? null,
  }));
  return {
    state: "fail",
    headline:
      total === 0 ? "Rule breaks found (count not recorded)" : total === 1 ? "1 rule break found" : `${total} rule breaks found`,
    detail: "Nothing was changed. Fix the draft yourself if you agree.",
    reasons,
    more: total > reasons.length ? `Showing the first ${reasons.length} of ${total}.` : null,
    questions,
  };
}

/** One short line for the drafts list. */
export function voiceCheckLine(raw: unknown): string {
  return `Voice check: ${voiceCheckView(raw).headline.replace(/^./, (c) => c.toLowerCase())}`;
}
