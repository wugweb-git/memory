/**
 * Voice ledger storage: the only code that writes `voice_samples` and
 * `voice_blind_tests`. Admin routes call it; nothing writes here automatically.
 *
 * Reads for the page and the export never select `content`.
 * Every function takes an injectable db for tests.
 */

import { LEDGER_COUNT_SELECT } from './skillExport';
import {
  countWords,
  gateVerdict,
  modeConfidences,
  sampleContentHash,
  type ModeConfidence,
  type NewBlindTestInput,
  type NewSampleInput,
  type SampleStatus,
} from './ledger';

export interface LedgerDb {
  voiceSample: {
    findMany(args: any): Promise<any[]>;
    findFirst(args: any): Promise<any>;
    create(args: any): Promise<any>;
    update(args: any): Promise<any>;
  };
  voiceBlindTest: { findMany(args: any): Promise<any[]>; create(args: any): Promise<any> };
}

async function resolveDb(db?: LedgerDb): Promise<LedgerDb> {
  if (db) return db;
  const mod = await import('@/lib/db/postgres');
  return mod.postgres as unknown as LedgerDb;
}

/** One ledger row as the page shows it. No text. */
export interface LedgerEntry {
  id: string;
  mode: string;
  editStatus: string;
  status: string;
  wordCount: number;
  source: string;
  writtenAt: string | null;
  derived: boolean;
  gateFlagged: boolean;
  gateAiProbability: number;
  createdAt: string;
}

const ENTRY_SELECT = {
  ...LEDGER_COUNT_SELECT,
  source: true,
  writtenAt: true,
  gateAiProbability: true,
  createdAt: true,
} as const;

const isoOrNull = (v: unknown): string | null => (v instanceof Date ? v.toISOString() : typeof v === 'string' ? v : null);

function toEntry(r: any): LedgerEntry {
  return {
    id: r.id,
    mode: r.mode,
    editStatus: r.editStatus,
    status: r.status,
    wordCount: r.wordCount,
    source: r.source,
    writtenAt: isoOrNull(r.writtenAt),
    derived: r.derived === true,
    gateFlagged: r.gateFlagged === true,
    gateAiProbability: typeof r.gateAiProbability === 'number' ? r.gateAiProbability : 0,
    createdAt: isoOrNull(r.createdAt) ?? '',
  };
}

export type AddSampleResult =
  | { status: 'added'; entry: LedgerEntry }
  | { status: 'duplicate'; entry: LedgerEntry };

/** IP5 + SK7: files one piece and stores the gate verdict with it. A flagged piece is kept, never counted. */
export async function addVoiceSample(userId: string, input: NewSampleInput, opts: { db?: LedgerDb } = {}): Promise<AddSampleResult> {
  const db = await resolveDb(opts.db);
  const contentHash = sampleContentHash(input.text);
  const existing = await db.voiceSample.findFirst({ where: { userId, contentHash }, select: ENTRY_SELECT });
  if (existing) return { status: 'duplicate', entry: toEntry(existing) };
  const verdict = gateVerdict(input.text);
  const created = await db.voiceSample.create({
    data: {
      userId,
      mode: input.mode,
      editStatus: input.editStatus,
      status: input.heldBack ? 'held_back' : 'in_use',
      wordCount: countWords(input.text),
      source: input.source,
      writtenAt: input.writtenAt,
      derived: input.derived,
      content: input.text,
      contentHash,
      gateAiProbability: verdict.aiProbability,
      gateFlagged: verdict.flagged,
    },
    select: ENTRY_SELECT,
  });
  return { status: 'added', entry: toEntry(created) };
}

/** Moves a piece between in use, held back and removed. Removing keeps the row with its date. */
export async function setVoiceSampleStatus(
  userId: string,
  id: string,
  status: SampleStatus,
  opts: { db?: LedgerDb; now?: Date } = {},
): Promise<LedgerEntry | null> {
  const db = await resolveDb(opts.db);
  const row = await db.voiceSample.findFirst({ where: { id, userId }, select: { id: true } });
  if (!row) return null;
  const updated = await db.voiceSample.update({
    where: { id },
    data: { status, removedAt: status === 'removed' ? (opts.now ?? new Date()) : null },
    select: ENTRY_SELECT,
  });
  return toEntry(updated);
}

/** IP10: stores one blind test result for a kind of piece. */
export async function recordBlindTest(userId: string, input: NewBlindTestInput, opts: { db?: LedgerDb } = {}) {
  const db = await resolveDb(opts.db);
  const created = await db.voiceBlindTest.create({
    data: { userId, mode: input.mode, testedAt: input.testedAt, items: input.items, result: input.result, notes: input.notes },
    select: { id: true, mode: true, testedAt: true, items: true, result: true },
  });
  return { ...created, testedAt: isoOrNull(created.testedAt) };
}

export interface VoiceConfidenceView {
  modes: ModeConfidence[];
  entries: LedgerEntry[];
}

const VIEW_LIMIT = 500;

/** C3: confidence per kind of piece, with the rows behind it. No text. */
export async function loadVoiceConfidence(userId: string, opts: { db?: LedgerDb } = {}): Promise<VoiceConfidenceView> {
  const db = await resolveDb(opts.db);
  const [rows, tests] = await Promise.all([
    db.voiceSample.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, take: VIEW_LIMIT, select: ENTRY_SELECT }),
    db.voiceBlindTest.findMany({
      where: { userId },
      orderBy: { testedAt: 'desc' },
      take: VIEW_LIMIT,
      select: { mode: true, testedAt: true, items: true, result: true },
    }),
  ]);
  return { modes: modeConfidences(rows, tests), entries: rows.map(toEntry) };
}
