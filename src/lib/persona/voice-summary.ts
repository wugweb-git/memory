/**
 * Layer 4 — Voice summary (pure: no database, no network).
 *
 * The optional LLM voice summary written during a rebuild. It is charged to the
 * background "summary" daily budget (runJobGuarded in rebuild.ts). When the budget
 * is spent the call makes no request, and the heuristic persona still stands on its own.
 */

/** Background budget: the summary runs in the daily job, not in an interactive call. */
export const VOICE_SUMMARY_JOB = "summary" as const;

export interface VoiceSummaryInput {
  tone: Record<string, number>;
  structure: Record<string, unknown>;
  traits: Array<{ traitName: string; traitValue: number }>;
  topSignals: string[];
  sample: string;
}

export function buildVoicePrompt(input: VoiceSummaryInput): string {
  return `Analyze this person's communication evidence and return ONLY a JSON object
(no markdown fences) shaped as {"summary": string, "voice": string, "strengths": string[]}.
- "summary": 1-2 sentences describing how they communicate and decide.
- "voice": 3-6 adjectives, comma-separated.
- "strengths": up to 3 short phrases.

Tone metrics (0-1): ${JSON.stringify(input.tone)}
Writing structure: ${JSON.stringify(input.structure)}
Behavioral traits: ${JSON.stringify(input.traits)}
Dominant signal types: ${input.topSignals.join(", ") || "none yet"}
Writing sample (truncated):
"""${input.sample.slice(0, 1500)}"""`;
}

/** Parse the model's answer. Returns null when there is no JSON object in it. */
export function parseVoiceSummary(raw: string): Record<string, unknown> | null {
  const jsonText = raw.replace(/```json?|```/g, "").trim();
  const start = jsonText.indexOf("{");
  const end = jsonText.lastIndexOf("}");
  if (start === -1 || end === -1 || end < start) return null;
  try {
    return JSON.parse(jsonText.slice(start, end + 1)) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/** Result of the guarded call, reduced to what matters here. A skipped call made no request. */
export function voiceSummaryFromResult(result: { skipped: boolean; text?: string }): Record<string, unknown> | null {
  if (result.skipped || !result.text) return null;
  return parseVoiceSummary(result.text);
}
