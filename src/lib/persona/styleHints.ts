/**
 * Pure builder for the short STYLE HINTS block appended to the chat system prompt.
 * No I/O here so it is unit-testable. Only confident (>= 0.4) fields are used.
 */
import { NO_POINTS, OWNER_ACCEPTED_VOICE_WORDS, acceptedVoiceWords, isCoveredDescriptor, type PersonaPoint } from './voice/precedence';

export const STYLE_HINT_MIN_CONFIDENCE = 0.4;
export const STYLE_HINT_MAX_CHARS = 600;

export interface StyleHintInput {
  confidenceScore?: number | null;
  communicationStyle?: unknown;
  writingStyle?: unknown;
  traits?: Array<{ trait: string; score: number; confidence?: number | null }>;
}

/** What the caller decides about the hints. Defaults leave every style descriptor in. */
export interface StyleHintOptions {
  /** Points a confirmed voice rule covers; a descriptor on one of them is left out. */
  covered?: ReadonlySet<PersonaPoint>;
  /** The voice words allowed into the hints. Defaults to OWNER_ACCEPTED_VOICE_WORDS (owner ruling R-017). */
  acceptedVoiceWords?: readonly string[];
}

/** Flatten a JSON style field into a few short plain-text descriptors (never a raw dump). */
function describeStyle(value: unknown, covered: ReadonlySet<PersonaPoint>, accepted: readonly string[]): string[] {
  const out: string[] = [];
  const push = (s: unknown) => {
    if (typeof s !== 'string') return;
    const t = s.replace(/\s+/g, ' ').trim();
    // A descriptor on a point a confirmed rule covers is left out (owner ruling, 2026-12-07).
    if (t && t.length <= 40 && /^[\p{L}\p{N} ,'\/&-]+$/u.test(t) && !isCoveredDescriptor(t, covered)) out.push(t);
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
      // Only the model-written voice words the owner accepted (R-017, 2026-12-07).
      acceptedVoiceWords(s.voice, accepted).slice(0, 4).forEach(push);
      if (Array.isArray(s.strengths)) s.strengths.slice(0, 2).forEach(push);
    }
    for (const k of ['tone', 'style', 'voice', 'formality', 'verbosity', 'keywords', 'traits']) {
      const v = obj[k];
      // A legacy top-level `voice` key is held to the same accepted list.
      if (k === 'voice') { acceptedVoiceWords(v, accepted).slice(0, 3).forEach(push); continue; }
      if (Array.isArray(v)) v.slice(0, 3).forEach(push);
      else push(v);
    }
  }
  return Array.from(new Set(out)).slice(0, 4);
}

/** Traits that describe the feedback loop, not a writing tendency; never shown as a hint. */
const NON_STYLE_TRAITS = new Set(['alignment_feedback']);

/**
 * Hint traits from `behavioral_traits`, the one trait store (R12): persona rebuild
 * traits and brain feedback traits alike. `alignment_feedback` is never a hint.
 */
export function mergeHintTraits(
  behavioral: Array<{ traitName: string; traitValue: number; confidence?: number | null }>,
): Array<{ trait: string; score: number; confidence?: number | null }> {
  const byName = new Map<string, { trait: string; score: number; confidence?: number | null }>();
  for (const b of behavioral) byName.set(b.traitName, { trait: b.traitName, score: b.traitValue, confidence: b.confidence });
  return Array.from(byName.values()).filter((t) => !NON_STYLE_TRAITS.has(t.trait));
}

export function buildStyleHints(input: StyleHintInput | null | undefined, opts: StyleHintOptions = {}): string {
  if (!input) return '';
  const covered = opts.covered ?? NO_POINTS;
  const accepted = opts.acceptedVoiceWords ?? OWNER_ACCEPTED_VOICE_WORDS;
  const profileConfident =
    typeof input.confidenceScore === 'number' && input.confidenceScore >= STYLE_HINT_MIN_CONFIDENCE;

  const comm = profileConfident ? describeStyle(input.communicationStyle, covered, accepted) : [];
  const writing = profileConfident ? describeStyle(input.writingStyle, covered, accepted) : [];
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
    .map((t) => t.trait.replace(/[_-]/g, ' '))
    .filter((t) => !isCoveredDescriptor(t, covered));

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
