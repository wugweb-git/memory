/**
 * Layer 4 — persona block for drafts, written as plain instructions.
 *
 * Drafts used to receive raw JSON and decimals ("directness": 0.42). The model
 * follows instructions better than numbers, so each measure is mapped to a
 * sentence through the bands below. Pure module: no database imports, so the
 * block can be tested directly. resolvePersona (persona.ts) loads the rows.
 *
 * Bands (a measure at or above the threshold gets the instruction):
 *   directness        >= 0.6   "Lead with the action. Use imperative verbs."
 *   formality         >= 0.5   "Keep the register formal."
 *   passiveLikelihood >= 0.5   "Use active voice."
 *   avgSentenceLength <= 14    "Keep sentences under 15 words."
 *   avgSentenceLength >= 22    "Break long sentences into two."
 *   usesBullets                "Prefer short bulleted lists for steps."
 *   abstraction level >= 0.5   "Name the system or pattern before the detail."
 *   analyticalDepth   >= 0.6   "Show the reasoning behind a claim."
 *   executionFocus    >= 0.6   "End on the next action."
 */

import { latestPatternsByType, type PatternRow } from "../persona/pattern-cleanup";

export { latestPatternsByType };

export interface PersonaBlockInput {
  profile: { displayName?: string | null; communicationStyle?: unknown; writingStyle?: unknown; decisionStyle?: unknown } | null;
  patterns: Array<PatternRow & { patternValue?: unknown }>;
  traits: Array<{ traitName: string; traitValue: number; confidence: number }>;
}

type Rec = Record<string, unknown>;

const MAX_BIO = 240;
const MAX_VOICE = 120;
const MAX_STRENGTH = 40;

const obj = (v: unknown): Rec => (v && typeof v === "object" && !Array.isArray(v) ? (v as Rec) : {});
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const clip = (v: unknown, max: number): string | null => {
  if (typeof v !== "string") return null;
  const t = v.replace(/\s+/g, " ").trim();
  return t ? t.slice(0, max).trim() : null;
};
const endSentence = (s: string) => s.replace(/[.\s]+$/, "");

// IP8: the three voice lines below are candidates, not owner rulings (registry APP-01 to APP-03,
// src/lib/persona/voice/ruleRegistry.ts). They are the empty-persona fallback only: a persona present
// emits its own instructions and the fixed voice rules block, never these lines.
const BASE_BLOCK = `BASE PERSONALITY:
Tone: Professional, punchy, high-signal, zero fluff.
Format: Short sentences. Max 2 sentences per paragraph. Structured with clean dividers.
Guardrails: Do not use generic motivational quotes, passive voice, corporate buzzwords.`;

function structureRule(s: Rec): string[] {
  const out: string[] = [];
  const avg = num(s.avgSentenceLength);
  if (avg !== null && avg <= 14) out.push("Keep sentences under 15 words.");
  if (avg !== null && avg >= 22) out.push("Break long sentences into two.");
  if (s.usesBullets === true) out.push("Prefer short bulleted lists for steps.");
  return out;
}

function toneRule(t: Rec): string[] {
  const out: string[] = [];
  const direct = num(t.directness);
  if (direct !== null && direct >= 0.6) out.push("Lead with the action. Use imperative verbs.");
  const formal = num(t.formality);
  if (formal !== null && formal >= 0.5) out.push("Keep the register formal.");
  const passive = num(t.passiveLikelihood);
  if (passive !== null && passive >= 0.5) out.push("Use active voice.");
  return out;
}

function abstractionRule(a: Rec): string[] {
  const level = num(a.level);
  return level !== null && level >= 0.5 ? ["Name the system or pattern before the detail."] : [];
}

function traitRules(traits: PersonaBlockInput["traits"]): string[] {
  const out: string[] = [];
  const score = (name: string) => {
    const t = traits.find((x) => x.traitName === name && x.confidence >= 0.5);
    return t ? t.traitValue : null;
  };
  const depth = score("analytical_depth");
  if (depth !== null && depth >= 0.6) out.push("Show the reasoning behind a claim.");
  const exec = score("execution_focus");
  if (exec !== null && exec >= 0.6) out.push("End on the next action.");
  return out;
}

export function buildPersonaBlock(input: PersonaBlockInput): string {
  const { profile, traits } = input;
  const patterns = latestPatternsByType(input.patterns);

  if (!profile && patterns.length === 0 && traits.length === 0) return BASE_BLOCK;

  const comm = obj(profile?.communicationStyle);
  const writing = obj(profile?.writingStyle);
  const decision = obj(profile?.decisionStyle);
  const synthesis = obj(comm.synthesis);

  // Newest pattern row wins over the stored profile value for the same measure.
  const patternValue = (type: string) => obj(patterns.find((p) => p.patternType === type)?.patternValue);
  const structure = { ...writing, ...patternValue("structure") };
  const tone = { ...comm, ...patternValue("tone") };
  const abstraction = patternValue("abstraction");

  const lines: string[] = ["DIGITAL TWIN PROFILE"];

  const name = clip(profile?.displayName, 80);
  if (name) lines.push(`Display name: ${name}.`);

  const voice = clip(synthesis.voice, MAX_VOICE);
  if (voice) lines.push(`Write like someone who is: ${endSentence(voice)}.`);

  const bio = clip(writing.bioSummary, MAX_BIO);
  if (bio) lines.push(`Background: ${bio}`);

  const strengths = Array.isArray(synthesis.strengths)
    ? synthesis.strengths.map((s) => clip(s, MAX_STRENGTH)).filter((s): s is string => !!s).slice(0, 3)
    : [];
  if (strengths.length) lines.push(`Strengths to lean on: ${strengths.join("; ")}.`);

  const lens = Array.isArray(decision.positioningKeywords)
    ? decision.positioningKeywords.map((k) => clip(k, 30)).filter((k): k is string => !!k).slice(0, 2)
    : [];
  if (lens.length) lines.push(`Decision lens: ${lens.join(", ")}.`);

  // Writing rules: at most one bullet per pattern type, plus one for traits.
  const bullets: string[] = [];
  const structureLine = structureRule(structure).join(" ");
  if (structureLine) bullets.push(`- ${structureLine}`);
  const toneLine = toneRule(tone).join(" ");
  if (toneLine) bullets.push(`- ${toneLine}`);
  const abstractionLine = abstractionRule(abstraction).join(" ");
  if (abstractionLine) bullets.push(`- ${abstractionLine}`);
  const traitLine = traitRules(traits).join(" ");
  if (traitLine) bullets.push(`- ${traitLine}`);
  if (bullets.length) lines.push("Writing rules:", ...bullets);

  // IP8: with a persona present, only the persona's own instructions are emitted. The guardrail and
  // format lines (APP-02, APP-03) are candidates and live in BASE_BLOCK as the empty-persona fallback.
  return lines.join("\n");
}
