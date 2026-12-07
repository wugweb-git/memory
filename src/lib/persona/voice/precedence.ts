/**
 * Voice skill bridge: a confirmed rule wins over persona style, in code.
 *
 * Owner ruling, 2026-12-07 (second set, "Yes, confirmed rule wins in code"): when a
 * confirmed voice rule covers a point, the persona's own line on that point is left
 * out of the prompt, so the two can never contradict. Before this the prompt only
 * said the fixed rules "outrank any style preference" and nothing enforced it.
 *
 * The map below is explicit and small on purpose: one point, one rule ID. A point is
 * covered only when its rule is in FIXED_VOICE_RULES and the fixed rules block is on
 * (`VOICE_FIXED_RULES`). With the block off nothing is covered and every prompt is
 * exactly what it was.
 *
 * Owner ruling, 2026-12-07 (second set, "Hold them until I rule"): the voice words a
 * model wrote about him (`synthesis.voice`) stay on the persona page and in the skill
 * export as candidates, and are left out of draft prompts and chat hints until he
 * rules on them. PERSONA_VOICE_WORDS_IN_PROMPTS is that one switch.
 *
 * Pure, no I/O beyond the one env var fixedRules.ts already reads.
 */

import { FIXED_VOICE_RULES, fixedVoiceRulesEnabled } from './fixedRules';

/** Off until the owner rules on the model-written voice words. Turn on only on his word. */
export const PERSONA_VOICE_WORDS_IN_PROMPTS = false;

/** A point a persona line can make, and the confirmed rule that covers it. */
export const PERSONA_POINT_RULES = {
  /** "Use active voice", "no passive voice". V-10 prefers active and allows passive where it fits. */
  activeVoice: 'V-10',
  /** "Keep sentences under 15 words", "SHORT sentences only". V-08: short, whole sentences. */
  sentenceLength: 'V-08',
  /** "Plain words", "simple language". V-09: plain English, written for one reader. */
  plainWords: 'V-09',
  /** "No jargon", "no corporate buzzwords". V-12 allows trade terms the audience warrants. */
  jargon: 'V-12',
  /** "No fluff", "zero filler". V-05: no filler words. */
  filler: 'V-05',
  /** "No motivational quotes". V-16: no motivational or guru language. */
  motivational: 'V-16',
} as const;

export type PersonaPoint = keyof typeof PERSONA_POINT_RULES;

export const NO_POINTS: ReadonlySet<PersonaPoint> = new Set<PersonaPoint>();

/** The points a confirmed rule covers right now. Empty when the fixed rules block is off. */
export function coveredPoints(env: Record<string, string | undefined> = process.env): ReadonlySet<PersonaPoint> {
  if (!fixedVoiceRulesEnabled(env)) return NO_POINTS;
  const confirmed = new Set<string>(FIXED_VOICE_RULES.map((r) => r.id));
  const out = new Set<PersonaPoint>();
  for (const [point, ruleId] of Object.entries(PERSONA_POINT_RULES) as Array<[PersonaPoint, string]>) {
    if (confirmed.has(ruleId)) out.add(point);
  }
  return out;
}

const DESCRIPTOR_POINTS: Array<[PersonaPoint, RegExp]> = [
  ['activeVoice', /\b(active|passive) voice\b/i],
  ['sentenceLength', /\b(short|shorter|long|longer|brief) sentences?\b|\bsentence length\b/i],
  ['plainWords', /\bplain (words?|english|language)\b|\bsimple (words?|language)\b/i],
  ['jargon', /\bjargon\b|\bbuzzwords?\b/i],
  ['filler', /\bfluff\b|\bfiller\b/i],
  ['motivational', /\bmotivational\b|\bguru\b/i],
];

/** The point a free-text style descriptor makes, or null when it makes none of the mapped points. */
export function descriptorPoint(text: string): PersonaPoint | null {
  for (const [point, re] of DESCRIPTOR_POINTS) if (re.test(text)) return point;
  return null;
}

/** True when the descriptor's point is covered by a confirmed rule and so must be left out. */
export function isCoveredDescriptor(text: string, covered: ReadonlySet<PersonaPoint>): boolean {
  const point = descriptorPoint(text);
  return point !== null && covered.has(point);
}
