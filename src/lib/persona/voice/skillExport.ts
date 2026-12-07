/**
 * Voice skill bridge: the snapshot the wugweb-voice skill imports
 * (`scripts/persona.mjs import`), served by GET /api/persona/skill-export.
 *
 * What leaves the app: counts, measures, voice words, trait numbers, timeline
 * entries and rule text. What never leaves: any text the owner wrote, the
 * summary of him as a person (`bioSummary`), `strengths` and `decisionStyle`.
 * Stored content columns are never selected here, so raw text is not even read.
 *
 * Mode counts come from the voice ledger (`voice_samples`, IP5) and the stored
 * blind tests (`voice_blind_tests`, IP10); see `ledger.ts`.
 *
 * Read-only. `buildSkillExport` is pure; `loadSkillExport` takes an injectable db.
 */

import { MIN_BLIND_TEST_ITEMS, MIN_EXAMPLE_WORDS, MIN_EXAMPLES_FOR_MEDIUM, type StoredBlindTest, type VoiceConfidenceLevel } from './confidenceStandard';
import { type VoiceModeKey } from './modes';
import { countLedger, modeConfidences, type BlindTestRow, type LedgerRow, type ModeLedgerCounts } from './ledger';
import { FIXED_VOICE_RULES } from './fixedRules';

export const SKILL_EXPORT_SOURCE = 'Identity Prism skill export';
export const SKILL_EXPORT_TIMELINE_LIMIT = 50;
const TRAIT_LIMIT = 50;
const LEDGER_LIMIT = 5000;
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

/** What the mode counts rest on. */
export const MODE_COUNTS_NOTE =
  `Counted from the voice ledger: pieces the owner pasted or marked as his own. A piece counts when it is in use, unedited, not derived from another piece, passed the AI-text gate and has at least ${MIN_EXAMPLE_WORDS} words. Held-back pieces are kept for the blind test and never counted. Generated drafts are never in the ledger.`;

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
  modes: Array<{
    key: VoiceModeKey;
    examples: number;
    level: VoiceConfidenceLevel;
    heldBack: number;
    countedWords: number;
    lastBlindTest: StoredBlindTest | null;
  }>;
  feedback: { accepted: number; rejected: number; ignored: number; lastAt: string | null };
  /** Names the two confidence figures so neither is read as the other. */
  confidence: {
    overallPersonaScore: { value: number | null; field: 'style.confidenceScore'; note: string };
    perMode: { field: 'modes[].level'; standard: string; date: string };
  };
  /** What sat behind the mode counts, and what was left out and why. */
  modeEvidence: {
    source: 'voice_samples';
    blindTests: 'voice_blind_tests';
    gate: 'persona/fingerprint.scoreAiContamination';
    rowsSeen: number;
    unknownMode: number;
    excluded: Record<VoiceModeKey, ModeLedgerCounts['excluded']>;
    note: string;
  };
  rules: Array<{ id: string; text: string }>;
}

export interface SkillExportInput {
  now: Date;
  profile: { confidenceScore?: number | null; writingStyle?: unknown; communicationStyle?: unknown } | null;
  traits: Array<{ traitName?: unknown; traitValue?: unknown; confidence?: unknown; evidenceCount?: unknown }>;
  timeline: Array<{ createdAt?: unknown; reason?: unknown; confidenceDelta?: unknown }>;
  /** Ledger rows, without text. */
  ledger: LedgerRow[];
  blindTests: BlindTestRow[];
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
  const counts = countLedger(input.ledger);
  const perMode = modeConfidences(input.ledger, input.blindTests);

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
    // High only after a stored blind test pass for that mode (IP10).
    modes: perMode.map((m) => ({
      key: m.key,
      examples: m.examples,
      level: m.level,
      heldBack: m.heldBack,
      countedWords: m.countedWords,
      lastBlindTest: m.lastBlindTest,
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
        standard: `Shared confidence standard: per kind of piece; low under ${MIN_EXAMPLES_FOR_MEDIUM} counted examples, medium at ${MIN_EXAMPLES_FOR_MEDIUM} or more, high only after a stored blind test where the drafts were not detected at ${MIN_BLIND_TEST_ITEMS} or more items.`,
        date: capturedAt,
      },
    },
    modeEvidence: {
      source: 'voice_samples',
      blindTests: 'voice_blind_tests',
      gate: 'persona/fingerprint.scoreAiContamination',
      rowsSeen: counts.rowsSeen,
      unknownMode: counts.unknownMode,
      excluded: Object.fromEntries(perMode.map((m) => [m.key, m.excluded])) as Record<VoiceModeKey, ModeLedgerCounts['excluded']>,
      note: MODE_COUNTS_NOTE,
    },
    rules: FIXED_VOICE_RULES.map((r) => ({ id: r.id, text: r.text })),
  };
}

/** Columns counting reads. Never `content`. */
export const LEDGER_COUNT_SELECT = {
  id: true,
  mode: true,
  editStatus: true,
  status: true,
  wordCount: true,
  derived: true,
  gateFlagged: true,
} as const;

/** Minimal slice of the Prisma client the export needs (injectable for tests). */
export interface SkillExportDb {
  personaProfile: { findUnique(args: any): Promise<any> };
  behavioralTrait: { findMany(args: any): Promise<any[]> };
  personaEvolutionLog: { findMany(args: any): Promise<any[]> };
  voiceSample: { findMany(args: any): Promise<any[]> };
  voiceBlindTest: { findMany(args: any): Promise<any[]> };
  feedbackMemory: { groupBy(args: any): Promise<any[]>; findFirst(args: any): Promise<any> };
}

async function resolveDb(db?: SkillExportDb): Promise<SkillExportDb> {
  if (db) return db;
  const mod = await import('@/lib/db/postgres');
  return mod.postgres as unknown as SkillExportDb;
}

export async function loadSkillExport(
  userId: string,
  opts: { db?: SkillExportDb; now?: Date } = {},
): Promise<SkillExportSnapshot> {
  const db = await resolveDb(opts.db);
  const [profile, traits, timeline, ledger, blindTests, feedbackGroups, lastFeedback] = await Promise.all([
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
    // `content` is deliberately not selected: the text never leaves the app.
    db.voiceSample.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: LEDGER_LIMIT,
      select: LEDGER_COUNT_SELECT,
    }),
    db.voiceBlindTest.findMany({
      where: { userId },
      orderBy: { testedAt: 'desc' },
      take: LEDGER_LIMIT,
      select: { mode: true, testedAt: true, items: true, result: true },
    }),
    // `notes` is deliberately not read.
    db.feedbackMemory.groupBy({ by: ['feedbackType'], where: { userId }, _count: { _all: true } }),
    db.feedbackMemory.findFirst({ where: { userId }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } }),
  ]);

  return buildSkillExport({
    now: opts.now ?? new Date(),
    profile,
    traits,
    timeline,
    ledger,
    blindTests,
    feedback: {
      groups: feedbackGroups.map((g: any) => ({ feedbackType: g.feedbackType, count: g._count?._all ?? g._count })),
      lastAt: lastFeedback?.createdAt ?? null,
    },
  });
}
