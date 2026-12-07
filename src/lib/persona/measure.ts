/**
 * Layer 4 — Persona measurement (pure: no database, no LLM).
 *
 * Measures HOW the owner writes, not HOW MUCH. Every count is turned into a
 * rate per 1,000 words, or into a share of sentence "units", so repeating a
 * text does not move a trait and a long text does not saturate one.
 *
 * Sample: up to MEASURE_SAMPLE_WORDS (1,500) words of whole paragraphs,
 * evenly strided across the text (see sampleForMeasure).
 *
 * Units: a sentence (split on . ! ?) or a list item (a line starting with
 * "-", "*", "•" or "1." / "1)"). Paragraphs are split on blank lines.
 *
 * FORMULAS (every result is clamped to 0..1)
 *
 *   words            = word count of the sample, list markers excluded
 *   units            = sentences + list items
 *   paragraphs       = blank-line separated blocks
 *   band(x, t, l)    = clamp((x - t) / (l - t))        (0 at t, 1 at l)
 *
 *   VERBOSITY (length of thought, banded; documented bands)
 *     wordsPerSentence  = words / units              terse ≤ 8,  long ≥ 30
 *     wordsPerParagraph = words / paragraphs         terse ≤ 20, long ≥ 120
 *     verbosity = 0.5 × band(wordsPerSentence, 8, 30)
 *               + 0.5 × band(wordsPerParagraph, 20, 120)
 *
 *   EXECUTION FOCUS (share of units that act)
 *     acting = units that are list items OR start with a word in ACTION_VERBS
 *     executionFocus = acting / units
 *
 *   ANALYTICAL DEPTH (reasoning share + clause density)
 *     reasoningShare = units containing a reasoning marker / units
 *       markers: because, so, therefore, hence, thus, consequently,
 *                which means, trade-off(s), "if … then"
 *     scoreA = min(1, reasoningShare / 0.25)
 *     clauseRate = clause markers per 1,000 words
 *       markers: which, that, while, although, unless, since, when, whereas,
 *                whether, because, and every comma
 *     scoreB = min(1, clauseRate / 100)
 *     analyticalDepth = 0.6 × scoreA + 0.4 × scoreB
 *
 *   CAPPED RATES (per 1,000 words, then capped)
 *     directness            = min(1, (imperative words + "!") per 1k / 40)
 *     urgency               = min(1, urgency words per 1k / 10)
 *     formality             = min(1, formal words per 1k / 5)
 *     abstractionPreference = min(1, abstraction words per 1k / 20)
 *     passiveLikelihood     = min(1, passive constructions per 1k / 30)
 *
 *   SHAPE (descriptive, not traits)
 *     avgSentenceLength = words / units
 *     sentenceCount     = units
 *     paragraphCount    = paragraphs
 *     usesBullets       = any list item in the sample
 *     punctuationDensity = punctuation characters / characters
 */

import type { BehavioralMarkers, ToneAnalysis, WritingStructure } from "./types";

export const MEASURE_SAMPLE_WORDS = 1500;

const clamp = (n: number, min = 0, max = 1) => Math.max(min, Math.min(max, n));
const band = (x: number, terse: number, long: number) => clamp((x - terse) / (long - terse));
const per1k = (count: number, words: number) => (words > 0 ? (count * 1000) / words : 0);

/** Verbs that open an action sentence ("Ship the fix", "Call the client"). */
const ACTION_VERBS = new Set([
  "add", "address", "agree", "ask", "book", "build", "call", "cancel", "check", "close", "confirm",
  "create", "cut", "decide", "delete", "deploy", "draft", "drop", "email", "fix", "finish", "hire",
  "keep", "launch", "log", "make", "merge", "move", "open", "pay", "pick", "pin", "plan", "post",
  "publish", "read", "refactor", "remove", "rename", "reply", "review", "run", "schedule", "send",
  "set", "ship", "share", "sign", "start", "stop", "submit", "test", "track", "update", "wire", "write",
]);

const LIST_MARKER = /^\s*([-*•]|\d+[.)])\s+/;
const REASONING = /\b(because|so|therefore|hence|thus|consequently|which means)\b|\btrade-?offs?\b|\bif\b[^.!?\n]*\bthen\b/i;
const CLAUSE_GLOBAL = /\b(which|that|while|although|unless|since|when|whereas|whether|because)\b|,/gi;
const IMPERATIVE_GLOBAL = /\b(must|do|ship|now|next|execute|build|launch|deploy|cut|drop)\b/gi;
const PASSIVE_GLOBAL = /\b(was|were|is|are|been|being)\s+\w+ed\b/gi;
const URGENCY_GLOBAL = /\b(urgent|asap|immediately|deadline|now|today|tomorrow)\b/gi;
const FORMAL_GLOBAL = /\b(regarding|furthermore|hereby|pursuant|notwithstanding)\b/gi;
const ABSTRACTION_GLOBAL = /\b(system|framework|architecture|strategy|model|pattern|abstraction|concept|paradigm)\b/gi;
const LIST_LINE = /(^|\n)\s*([-*•]|\d+[.)])\s+/m;

const countWords = (text: string) => text.split(/\s+/).filter(Boolean).length;
const countMatches = (text: string, re: RegExp) => (text.match(re) || []).length;

/**
 * Up to MEASURE_SAMPLE_WORDS of whole paragraphs, taken at an even stride across
 * the text so the sample spans the start, middle and end. Deterministic.
 */
export function sampleForMeasure(text: string, maxWords = MEASURE_SAMPLE_WORDS): string {
  const trimmed = text.trim();
  const total = countWords(trimmed);
  if (total <= maxWords) return trimmed;

  const paragraphs = trimmed.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  const avg = total / paragraphs.length;
  const wanted = Math.max(1, Math.floor(maxWords / avg));
  // ceil, so the stride reaches the end of the text rather than stopping early.
  const stride = Math.max(1, Math.ceil(paragraphs.length / wanted));

  const picked: string[] = [];
  let used = 0;
  for (let i = 0; i < paragraphs.length; i += stride) {
    const n = countWords(paragraphs[i]);
    if (used + n > maxWords) break;
    picked.push(paragraphs[i]);
    used += n;
  }
  if (picked.length === 0) return trimmed.split(/\s+/).slice(0, maxWords).join(" ");
  return picked.join("\n\n");
}

interface Unit {
  text: string;
  isListItem: boolean;
}

function splitUnits(text: string): Unit[] {
  const units: Unit[] = [];
  for (const block of text.split(/\n\s*\n/)) {
    for (const line of block.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      if (LIST_MARKER.test(trimmed)) {
        units.push({ text: trimmed.replace(LIST_MARKER, "").trim(), isListItem: true });
        continue;
      }
      for (const s of trimmed.split(/[.!?]+/)) {
        if (s.trim()) units.push({ text: s.trim(), isListItem: false });
      }
    }
  }
  return units;
}

const startsWithActionVerb = (unit: string) => {
  const first = unit.split(/\s+/)[0]?.toLowerCase().replace(/[^a-z]/g, "") ?? "";
  return ACTION_VERBS.has(first);
};

/** Measure tone, shape and behavioural markers from a text. Pure. */
export function measureText(raw: string): {
  tone: ToneAnalysis;
  writingStructure: WritingStructure;
  behavioralMarkers: BehavioralMarkers;
} {
  const sample = sampleForMeasure(raw || "");
  // Count words without list markers so "- " is never a word.
  const plain = sample.replace(/^\s*([-*•]|\d+[.)])\s+/gm, "");
  const words = countWords(plain);
  const units = splitUnits(sample);
  const paragraphs = sample.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean).length;
  const unitCount = units.length;

  // Verbosity
  const wordsPerSentence = unitCount > 0 ? words / unitCount : 0;
  const wordsPerParagraph = paragraphs > 0 ? words / paragraphs : 0;
  const verbosity = clamp(
    0.5 * band(wordsPerSentence, 8, 30) + 0.5 * band(wordsPerParagraph, 20, 120),
  );

  // Execution focus: share of units that act (list items always act)
  const acting = units.filter((u) => u.isListItem || startsWithActionVerb(u.text)).length;
  const executionFocus = unitCount > 0 ? clamp(acting / unitCount) : 0;

  // Analytical depth
  const reasoningUnits = units.filter((u) => REASONING.test(u.text)).length;
  const reasoningShare = unitCount > 0 ? reasoningUnits / unitCount : 0;
  const clauseRate = per1k(countMatches(plain, CLAUSE_GLOBAL), words);
  const analyticalDepth = clamp(0.6 * clamp(reasoningShare / 0.25) + 0.4 * clamp(clauseRate / 100));

  // Capped per-1,000-word rates
  const exclamations = countMatches(plain, /!/g);
  const directness = clamp(per1k(countMatches(plain, IMPERATIVE_GLOBAL) + exclamations, words) / 40);
  const urgency = clamp(per1k(countMatches(plain, URGENCY_GLOBAL), words) / 10);
  const formality = clamp(per1k(countMatches(plain, FORMAL_GLOBAL), words) / 5);
  const passiveLikelihood = clamp(per1k(countMatches(plain, PASSIVE_GLOBAL), words) / 30);
  const abstractionPreference = clamp(per1k(countMatches(plain, ABSTRACTION_GLOBAL), words) / 20);

  const punctuation = countMatches(sample, /[,:;.!?]/g);

  return {
    tone: { directness, passiveLikelihood, urgency, formality },
    writingStructure: {
      avgSentenceLength: wordsPerSentence,
      usesBullets: LIST_LINE.test(sample),
      sentenceCount: unitCount,
      paragraphCount: paragraphs,
      punctuationDensity: sample.length > 0 ? punctuation / sample.length : 0,
    },
    behavioralMarkers: { executionFocus, analyticalDepth, verbosity, abstractionPreference },
  };
}
