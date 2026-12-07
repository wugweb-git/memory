/**
 * Voice skill bridge: the snapshot the wugweb-voice skill imports
 * (`scripts/persona.mjs import`), served by GET /api/persona/skill-export.
 *
 * What leaves the app: counts, measures, voice words, trait numbers, timeline
 * entries and rule text. What never leaves: any text the owner wrote, the
 * summary of him as a person (`bioSummary`), `strengths` and `decisionStyle`.
 * Stored content columns are never selected here, so raw text is not even read.
 *
 * Read-only. `buildSkillExport` is pure; `loadSkillExport` takes an injectable db.
 */

import { modeConfidenceLevel, MIN_EXAMPLES_FOR_MEDIUM, type VoiceConfidenceLevel } from './confidenceStandard';
import { VOICE_MODE_KEYS, type VoiceModeKey } from './modes';
import { countModeExamples, PLATFORM_TO_MODE, type ModeExampleCounts, type StoredPiece } from './modeMapping';
import { FIXED_VOICE_RULES } from './fixedRules';

export const SKILL_EXPORT_SOURCE = 'Identity Prism skill export';
export const SKILL_EXPORT_TIMELINE_LIMIT = 50;
const TRAIT_LIMIT = 50;
const PIECE_LIMIT = 5000;
const VOICE_WORD_LIMIT = 12;

/**
 * Traits about how the owner decides, not how he writes. Left out at the source
 * (owner, 2026-12-07): the skill holds style only.
 */
export const EXCLUDED_DECISION_TRAITS: readonly string[] = ['execution_focus', 'analytical_depth'];

/** Words a model wrote about the owner's voice: a candidate for his review, never a sample or a rule. */
export const SYNTHESIS_VOICE_LABEL = {
  source: 'model' as const,
  standing: 'candidate' as const,
  note: 'Words a model wrote about his writing, not words he wrote. A candidate for the owner to accept or reject; never a sample and never a rule.',
};

/** Why every mode reads 0 today (owner accepted, 2026-12-07). */
export const MODE_COUNTS_NOTE =
  'Counts stay at 0 until the app keeps a record of each piece he wrote himself, with its kind. Every stored output today is a generated draft, so none counts as an example.';

/** `OutputLog.personaSnapshot.source` written by the output generator. */
const GENERATOR_SNAPSHOT_SOURCE = 'L4_active';

export interface SkillExportSnapshot {
  capturedAt: string;
  source: string;
  style: {
    /** The persona's existing overall figure, unchanged. Not the confidence of any kind of piece. */
    confidenceScore: number | null;
    writingStyle: {
      avgSentenceLength: number | null;
      paragraphCount: number | null;
      punctuationDensity: number | null;
      sentenceCount: number | null;
      usesBullets: boolean | null;
    };
    communicationStyle: {
      directness: number | null;
      formality: number | null;
      passiveLikelihood: number | null;
      urgency: number | null;
      synthesis: { voice: string; source: 'model'; standing: 'candidate'; note: string };
    };
  };
  traits: Array<{ traitName: string; traitValue: number; confidence: number; evidenceCount: number }>;
  timeline: Array<{ createdAt: string; reason: string; confidenceDelta: number | null }>;
  modes: Array<{ key: VoiceModeKey; examples: number; level: VoiceConfidenceLevel }>;
  feedback: { accepted: number; rejected: number; ignored: number; lastAt: string | null };
  /** Names the two confidence figures so neither is read as the other. */
  confidence: {
    overallPersonaScore: { value: number | null; field: 'style.confidenceScore'; note: string };
    perMode: { field: 'modes[].level'; standard: string; date: string };
  };
  /** What sat behind the mode counts, and what was left out and why. */
  modeEvidence: {
    mappedField: 'OutputLog.platform';
    mapping: Record<string, VoiceModeKey>;
    verifiedHumanSignal: 'OutputFingerprint.verifiedHuman';
    piecesSeen: number;
    unmapped: number;
    excluded: ModeExampleCounts['excluded'];
    note: string;
  };
  rules: Array<{ id: string; text: string }>;
}

export interface SkillExportInput {
  now: Date;
  profile: { confidenceScore?: number | null; writingStyle?: unknown; communicationStyle?: unknown } | null;
  traits: Array<{ traitName?: unknown; traitValue?: unknown; confidence?: unknown; evidenceCount?: unknown }>;
  timeline: Array<{ createdAt?: unknown; reason?: unknown; confidenceDelta?: unknown }>;
  pieces: StoredPiece[];
  feedback: { groups: Array<{ feedbackType?: unknown; count?: unknown }>; lastAt: Date | string | null };
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const iso = (v: unknown): string | null => {
  if (v == null) return null;
  const d = v instanceof Date ? v : new Date(String(v));
  return Number.isFinite(d.getTime()) ? d.toISOString() : null;
};

/** Voice words only: short single descriptors. Anything sentence-like is dropped. */
export function cleanVoiceWords(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value
    .split(',')
    .map((w) => w.replace(/\s+/g, ' ').trim())
    .filter((w) => /^[\p{L}\p{N}' -]{1,30}$/u.test(w) && w.split(' ').length <= 3)
    .slice(0, VOICE_WORD_LIMIT)
    .join(', ');
}

/** A timeline reason is a code-set label. The evidence hash after a colon is cut. */
function cleanReason(value: unknown): string {
  const label = String(value ?? '').split(':')[0].trim();
  return /^[\w .-]{1,60}$/.test(label) ? label : 'other';
}

export function tallyFeedback(input: SkillExportInput['feedback']): SkillExportSnapshot['feedback'] {
  const totals = { accepted: 0, rejected: 0, ignored: 0 };
  for (const g of input.groups) {
    const n = num(g.count) ?? 0;
    if (g.feedbackType === 'accepted' || g.feedbackType === 'rejected' || g.feedbackType === 'ignored') {
      totals[g.feedbackType] += n;
    }
  }
  return { ...totals, lastAt: iso(input.lastAt) };
}

export function buildSkillExport(input: SkillExportInput): SkillExportSnapshot {
  const capturedAt = input.now.toISOString().slice(0, 10);
  const ws = obj(input.profile?.writingStyle);
  const cs = obj(input.profile?.communicationStyle);
  const overall = input.profile ? num(input.profile.confidenceScore) : null;
  const counts = countModeExamples(input.pieces);

  return {
    capturedAt,
    source: SKILL_EXPORT_SOURCE,
    style: {
      confidenceScore: overall,
      writingStyle: {
        avgSentenceLength: num(ws.avgSentenceLength),
        paragraphCount: num(ws.paragraphCount),
        punctuationDensity: num(ws.punctuationDensity),
        sentenceCount: num(ws.sentenceCount),
        usesBullets: typeof ws.usesBullets === 'boolean' ? ws.usesBullets : null,
      },
      communicationStyle: {
        directness: num(cs.directness),
        formality: num(cs.formality),
        passiveLikelihood: num(cs.passiveLikelihood),
        urgency: num(cs.urgency),
        synthesis: { voice: cleanVoiceWords(obj(cs.synthesis).voice), ...SYNTHESIS_VOICE_LABEL },
      },
    },
    traits: input.traits
      .filter((t) => typeof t.traitName === 'string' && /^[\w-]{1,40}$/.test(t.traitName))
      .filter((t) => !EXCLUDED_DECISION_TRAITS.includes(t.traitName as string))
      .slice(0, TRAIT_LIMIT)
      .map((t) => ({
        traitName: t.traitName as string,
        traitValue: num(t.traitValue) ?? 0,
        confidence: num(t.confidence) ?? 0,
        evidenceCount: num(t.evidenceCount) ?? 0,
      })),
    timeline: input.timeline
      .map((e) => ({ createdAt: iso(e.createdAt), reason: cleanReason(e.reason), confidenceDelta: num(e.confidenceDelta) }))
      .filter((e): e is { createdAt: string; reason: string; confidenceDelta: number | null } => e.createdAt !== null)
      .slice(0, SKILL_EXPORT_TIMELINE_LIMIT),
    // No blind test is recorded in this app, so no mode can report "high" from here.
    modes: VOICE_MODE_KEYS.map((key) => ({
      key,
      examples: counts.examples[key],
      level: modeConfidenceLevel(counts.examples[key]),
    })),
    feedback: tallyFeedback(input.feedback),
    confidence: {
      overallPersonaScore: {
        value: overall,
        field: 'style.confidenceScore',
        note: 'The persona system\'s own overall figure, unchanged. It rises with rebuilds and is not the confidence of his voice for any kind of piece.',
      },
      perMode: {
        field: 'modes[].level',
        standard: `Shared confidence standard: per kind of piece; low under ${MIN_EXAMPLES_FOR_MEDIUM} counted examples, medium at ${MIN_EXAMPLES_FOR_MEDIUM} or more, high only after a blind test.`,
        date: capturedAt,
      },
    },
    modeEvidence: {
      mappedField: 'OutputLog.platform',
      mapping: { ...PLATFORM_TO_MODE },
      verifiedHumanSignal: 'OutputFingerprint.verifiedHuman',
      piecesSeen: counts.piecesSeen,
      unmapped: counts.unmapped,
      excluded: counts.excluded,
      note: MODE_COUNTS_NOTE,
    },
    rules: FIXED_VOICE_RULES.map((r) => ({ id: r.id, text: r.text })),
  };
}

/** Minimal slice of the Prisma client the export needs (injectable for tests). */
export interface SkillExportDb {
  personaProfile: { findUnique(args: any): Promise<any> };
  behavioralTrait: { findMany(args: any): Promise<any[]> };
  personaEvolutionLog: { findMany(args: any): Promise<any[]> };
  outputLog: { findMany(args: any): Promise<any[]> };
  outputFingerprint: { findMany(args: any): Promise<any[]> };
  feedbackMemory: { groupBy(args: any): Promise<any[]>; findFirst(args: any): Promise<any> };
}

async function resolveDb(db?: SkillExportDb): Promise<SkillExportDb> {
  if (db) return db;
  const mod = await import('@/lib/db/postgres');
  return mod.postgres as unknown as SkillExportDb;
}

/**
 * Turns output rows into pieces. The verdict is the current fingerprint row when it
 * still exists (the validation job may have re-scored it), else the verdict stored
 * with the output. A row with neither is not verified human.
 */
export function outputsToPieces(
  outputs: Array<{ platform?: unknown; decisionId?: unknown; personaSnapshot?: unknown }>,
  fingerprints: Array<{ id: string; verifiedHuman: boolean }>,
): StoredPiece[] {
  const current = new Map(fingerprints.map((f) => [f.id, f.verifiedHuman === true]));
  return outputs.map((o) => {
    const snapshot = obj(o.personaSnapshot);
    const fp = obj(snapshot.fingerprint);
    const id = typeof fp.id === 'string' ? fp.id : null;
    const verifiedHuman = id !== null && current.has(id) ? current.get(id) === true : fp.verifiedHuman === true;
    return {
      platform: typeof o.platform === 'string' ? o.platform : null,
      verifiedHuman,
      modelGenerated: Boolean(o.decisionId) || snapshot.source === GENERATOR_SNAPSHOT_SOURCE,
    };
  });
}

function fingerprintIds(outputs: Array<{ personaSnapshot?: unknown }>): string[] {
  const ids = new Set<string>();
  for (const o of outputs) {
    const id = obj(obj(o.personaSnapshot).fingerprint).id;
    if (typeof id === 'string' && id) ids.add(id);
  }
  return [...ids];
}

export async function loadSkillExport(
  userId: string,
  opts: { db?: SkillExportDb; now?: Date } = {},
): Promise<SkillExportSnapshot> {
  const db = await resolveDb(opts.db);
  const [profile, traits, timeline, outputs, feedbackGroups, lastFeedback] = await Promise.all([
    db.personaProfile.findUnique({
      where: { userId },
      select: { confidenceScore: true, writingStyle: true, communicationStyle: true },
    }),
    db.behavioralTrait.findMany({
      where: { userId, traitName: { notIn: [...EXCLUDED_DECISION_TRAITS] } },
      orderBy: { confidence: 'desc' },
      take: TRAIT_LIMIT,
      select: { traitName: true, traitValue: true, confidence: true, evidenceCount: true },
    }),
    db.personaEvolutionLog.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: SKILL_EXPORT_TIMELINE_LIMIT,
      select: { createdAt: true, reason: true, confidenceDelta: true },
    }),
    // `content` is deliberately not selected.
    db.outputLog.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: PIECE_LIMIT,
      select: { platform: true, decisionId: true, personaSnapshot: true },
    }),
    // `notes` is deliberately not read.
    db.feedbackMemory.groupBy({ by: ['feedbackType'], where: { userId }, _count: { _all: true } }),
    db.feedbackMemory.findFirst({ where: { userId }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } }),
  ]);

  const ids = fingerprintIds(outputs);
  const fingerprints = ids.length
    ? await db.outputFingerprint.findMany({ where: { userId, id: { in: ids } }, select: { id: true, verifiedHuman: true } })
    : [];

  return buildSkillExport({
    now: opts.now ?? new Date(),
    profile,
    traits,
    timeline,
    pieces: outputsToPieces(outputs, fingerprints),
    feedback: {
      groups: feedbackGroups.map((g: any) => ({ feedbackType: g.feedbackType, count: g._count?._all ?? g._count })),
      lastAt: lastFeedback?.createdAt ?? null,
    },
  });
}
