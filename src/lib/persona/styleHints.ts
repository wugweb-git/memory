/**
 * Pure builder for the short STYLE HINTS block appended to the chat system prompt.
 * No I/O here so it is unit-testable. Only confident (>= 0.4) fields are used.
 */
export const STYLE_HINT_MIN_CONFIDENCE = 0.4;
export const STYLE_HINT_MAX_CHARS = 600;

export interface StyleHintInput {
  confidenceScore?: number | null;
  communicationStyle?: unknown;
  writingStyle?: unknown;
  traits?: Array<{ trait: string; score: number; confidence?: number | null }>;
}

/** Flatten a JSON style field into a few short plain-text descriptors (never a raw dump). */
function describeStyle(value: unknown): string[] {
  const out: string[] = [];
  const push = (s: unknown) => {
    if (typeof s !== 'string') return;
    const t = s.replace(/\s+/g, ' ').trim();
    if (t && t.length <= 40 && /^[\p{L}\p{N} ,'\/&-]+$/u.test(t)) out.push(t);
  };
  if (typeof value === 'string') push(value);
  else if (Array.isArray(value)) value.slice(0, 4).forEach(push);
  else if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    // The rebuild stores its learned voice under `synthesis` (rebuild.ts):
    // voice = comma-separated adjectives, strengths = short phrases. Read it first.
    const synthesis = obj.synthesis;
    if (synthesis && typeof synthesis === 'object') {
      const s = synthesis as Record<string, unknown>;
      if (typeof s.voice === 'string') s.voice.split(',').slice(0, 4).forEach(push);
      if (Array.isArray(s.strengths)) s.strengths.slice(0, 2).forEach(push);
    }
    for (const k of ['tone', 'style', 'voice', 'formality', 'verbosity', 'keywords', 'traits']) {
      const v = obj[k];
      if (Array.isArray(v)) v.slice(0, 3).forEach(push);
      else push(v);
    }
  }
  return Array.from(new Set(out)).slice(0, 4);
}

/** Traits that describe the feedback loop, not a writing tendency; never shown as a hint. */
const NON_STYLE_TRAITS = new Set(['alignment_feedback']);

/**
 * Merge the two trait stores the way the brain resolver does: `trait_scores`
 * (brain feedback) first, then `behavioral_traits` (persona rebuild) wins by name.
 */
export function mergeHintTraits(
  traitScores: Array<{ trait: string; score: number; confidence?: number | null }>,
  behavioral: Array<{ traitName: string; traitValue: number; confidence?: number | null }>,
): Array<{ trait: string; score: number; confidence?: number | null }> {
  const byName = new Map<string, { trait: string; score: number; confidence?: number | null }>();
  for (const t of traitScores) byName.set(t.trait, t);
  for (const b of behavioral) byName.set(b.traitName, { trait: b.traitName, score: b.traitValue, confidence: b.confidence });
  return Array.from(byName.values()).filter((t) => !NON_STYLE_TRAITS.has(t.trait));
}

export function buildStyleHints(input: StyleHintInput | null | undefined): string {
  if (!input) return '';
  const profileConfident =
    typeof input.confidenceScore === 'number' && input.confidenceScore >= STYLE_HINT_MIN_CONFIDENCE;

  const comm = profileConfident ? describeStyle(input.communicationStyle) : [];
  const writing = profileConfident ? describeStyle(input.writingStyle) : [];
  const traits = (input.traits ?? [])
    .filter(
      (t) =>
        t &&
        typeof t.trait === 'string' &&
        /^[\p{L}\p{N} _-]{1,30}$/u.test(t.trait) &&
        typeof t.confidence === 'number' &&
        t.confidence >= STYLE_HINT_MIN_CONFIDENCE,
    )
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
    .map((t) => t.trait.replace(/[_-]/g, ' '));

  const parts: string[] = [];
  if (comm.length) parts.push(`communication: ${comm.join(', ')}`);
  if (writing.length) parts.push(`writing: ${writing.join(', ')}`);
  if (traits.length) parts.push(`tendencies: ${traits.join(', ')}`);
  if (!parts.length) return '';

  const head =
    'STYLE HINTS (soft style preferences only; keep grounding answers in the context nodes; never state these as facts about the person): ';
  const block = `${head}${parts.join('; ')}.`;
  return block.length > STYLE_HINT_MAX_CHARS
    ? `${block.slice(0, STYLE_HINT_MAX_CHARS - 1).trimEnd()}…`
    : block;
}
