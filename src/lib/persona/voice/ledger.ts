/**
 * Voice ledger (Module 6, section 10A): one record per piece of the owner's own writing.
 *
 *  - IP5: kind (mode), edit status, word count, source, date and status per piece.
 *  - SK7: every supplied piece goes through the existing AI-text gate
 *    (`scoreAiContamination` in persona/fingerprint.ts). A flagged piece is kept
 *    but never counted.
 *  - IP10: blind test results per mode; "high" needs a stored pass.
 *
 * Counting follows the wugweb-voice skill (`references/corpus.md`): a piece counts
 * only when it is in use, unedited, not derived from another piece, and long enough
 * to be an example. Held-back pieces are reported apart and never counted.
 *
 * Pure, no I/O. The text itself is input to the gate only; nothing here returns it.
 */

import { createHash } from 'node:crypto';
import { scoreAiContamination } from '../fingerprint';
import { MIN_EXAMPLE_WORDS, modeConfidenceLevel, type StoredBlindTest, type VoiceConfidenceLevel } from './confidenceStandard';
import { isVoiceModeKey, VOICE_MODE_KEYS, type VoiceModeKey } from './modes';

export const EDIT_STATUSES = ['unedited', 'edited_by_others', 'ai_assisted'] as const;
export type EditStatus = (typeof EDIT_STATUSES)[number];

export const SAMPLE_STATUSES = ['in_use', 'held_back', 'removed'] as const;
export type SampleStatus = (typeof SAMPLE_STATUSES)[number];

export const BLIND_TEST_RESULTS = ['detected', 'not_detected'] as const;
export type BlindTestResult = (typeof BLIND_TEST_RESULTS)[number];

/** Longest piece accepted in one paste. */
export const MAX_SAMPLE_CHARS = 50_000;
const MAX_SOURCE_CHARS = 300;
const MAX_NOTES_CHARS = 1_000;

export const isEditStatus = (v: unknown): v is EditStatus => typeof v === 'string' && (EDIT_STATUSES as readonly string[]).includes(v);
export const isSampleStatus = (v: unknown): v is SampleStatus => typeof v === 'string' && (SAMPLE_STATUSES as readonly string[]).includes(v);
export const isBlindTestResult = (v: unknown): v is BlindTestResult =>
  typeof v === 'string' && (BLIND_TEST_RESULTS as readonly string[]).includes(v);

export function countWords(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}

/** Same text, same hash, whatever the spacing: one writing event is never filed twice. */
export function sampleContentHash(text: string): string {
  return createHash('sha256').update(text.replace(/\s+/g, ' ').trim()).digest('hex');
}

export interface GateVerdict {
  aiProbability: number;
  /** True when the gate thinks a model wrote it. Such a piece is kept, never counted. */
  flagged: boolean;
}

/** SK7: the app's existing AI-text gate, unchanged. */
export function gateVerdict(text: string): GateVerdict {
  const r = scoreAiContamination(text);
  return { aiProbability: r.aiProbability, flagged: !r.verifiedHuman };
}

// ─── Intake validation ──────────────────────────────────────────────────────

export interface NewSampleInput {
  text: string;
  mode: VoiceModeKey;
  editStatus: EditStatus;
  source: string;
  writtenAt: Date | null;
  heldBack: boolean;
  derived: boolean;
}

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

function parseDate(v: unknown, now: Date): Date | null | 'invalid' {
  if (v == null || v === '') return null;
  if (typeof v !== 'string') return 'invalid';
  const d = new Date(v);
  if (!Number.isFinite(d.getTime()) || d.getTime() > now.getTime() + 86_400_000) return 'invalid';
  return d;
}

/** Checks a paste from the owner. Errors are short sentences the page can show as they are. */
export function parseNewSample(body: unknown, now = new Date()): Parsed<NewSampleInput> {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const text = typeof b.text === 'string' ? b.text.trim() : '';
  if (!text) return { ok: false, error: 'Paste the text you wrote.' };
  if (text.length > MAX_SAMPLE_CHARS) return { ok: false, error: `Keep one piece under ${MAX_SAMPLE_CHARS.toLocaleString('en-GB')} characters.` };
  if (!isVoiceModeKey(b.mode)) return { ok: false, error: 'Choose the kind of piece.' };
  if (!isEditStatus(b.editStatus)) return { ok: false, error: 'Say who edited it.' };
  const source = typeof b.source === 'string' ? b.source.replace(/\s+/g, ' ').trim() : '';
  if (!source) return { ok: false, error: 'Say where the original lives.' };
  if (source.length > MAX_SOURCE_CHARS) return { ok: false, error: `Keep the source under ${MAX_SOURCE_CHARS} characters.` };
  const writtenAt = parseDate(b.writtenAt, now);
  if (writtenAt === 'invalid') return { ok: false, error: 'The date written is not a valid past date.' };
  return {
    ok: true,
    value: { text, mode: b.mode, editStatus: b.editStatus, source, writtenAt, heldBack: b.heldBack === true, derived: b.derived === true },
  };
}

export interface NewBlindTestInput {
  mode: VoiceModeKey;
  testedAt: Date;
  items: number;
  result: BlindTestResult;
  notes: string | null;
}

export function parseNewBlindTest(body: unknown, now = new Date()): Parsed<NewBlindTestInput> {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  if (!isVoiceModeKey(b.mode)) return { ok: false, error: 'Choose the kind of piece.' };
  const items = typeof b.items === 'number' ? b.items : Number.NaN;
  if (!Number.isInteger(items) || items < 1 || items > 1000) return { ok: false, error: 'Give the number of items as a whole number.' };
  if (!isBlindTestResult(b.result)) return { ok: false, error: 'Give the result: detected or not detected.' };
  const testedAt = parseDate(b.testedAt, now);
  if (testedAt === 'invalid') return { ok: false, error: 'The test date is not a valid past date.' };
  const notes = typeof b.notes === 'string' && b.notes.trim() ? b.notes.trim().slice(0, MAX_NOTES_CHARS) : null;
  return { ok: true, value: { mode: b.mode, testedAt: testedAt ?? now, items, result: b.result, notes } };
}

// ─── Counting ──────────────────────────────────────────────────────────────

/** The fields of a ledger row that counting reads. No text. */
export interface LedgerRow {
  id?: string;
  mode: string;
  editStatus: string;
  status: string;
  wordCount: number;
  derived: boolean;
  gateFlagged: boolean;
  updatedAt?: Date | string | null;
}

export type ExclusionReason = 'removed' | 'notUnedited' | 'gateFlagged' | 'derived' | 'tooShort' | 'unknownMode';

export interface ModeLedgerCounts {
  /** Counted examples: in use, unedited, not derived, gate passed, long enough. */
  examples: number;
  /** Held back for the blind test; never counted. */
  heldBack: number;
  /** Words in the counted examples. */
  countedWords: number;
  excluded: Record<Exclude<ExclusionReason, 'unknownMode'>, number>;
}

export interface LedgerCounts {
  modes: Record<VoiceModeKey, ModeLedgerCounts>;
  /** Rows whose mode is not one of the sixteen keys. Counted toward nothing. */
  unknownMode: number;
  rowsSeen: number;
}

function emptyMode(): ModeLedgerCounts {
  return { examples: 0, heldBack: 0, countedWords: 0, excluded: { removed: 0, notUnedited: 0, gateFlagged: 0, derived: 0, tooShort: 0 } };
}

/** Why a row does not count, or null when it counts. Held back is not an exclusion; it is its own bucket. */
export function exclusionReason(row: LedgerRow): ExclusionReason | 'heldBack' | null {
  if (!isVoiceModeKey(row.mode)) return 'unknownMode';
  if (row.status === 'removed') return 'removed';
  if (row.status === 'held_back') return 'heldBack';
  if (row.status !== 'in_use') return 'removed';
  if (row.editStatus !== 'unedited') return 'notUnedited';
  if (row.gateFlagged) return 'gateFlagged';
  if (row.derived) return 'derived';
  if (!(row.wordCount >= MIN_EXAMPLE_WORDS)) return 'tooShort';
  return null;
}

export function countLedger(rows: readonly LedgerRow[]): LedgerCounts {
  const modes = Object.fromEntries(VOICE_MODE_KEYS.map((k) => [k, emptyMode()])) as Record<VoiceModeKey, ModeLedgerCounts>;
  let unknownMode = 0;
  for (const row of rows) {
    const reason = exclusionReason(row);
    if (reason === 'unknownMode') {
      unknownMode += 1;
      continue;
    }
    const m = modes[row.mode as VoiceModeKey];
    if (reason === null) {
      m.examples += 1;
      m.countedWords += row.wordCount;
    } else if (reason === 'heldBack') m.heldBack += 1;
    else m.excluded[reason] += 1;
  }
  return { modes, unknownMode, rowsSeen: rows.length };
}

// ─── Blind tests ───────────────────────────────────────────────────────────

export interface BlindTestRow {
  mode: string;
  testedAt: Date | string;
  items: number;
  result: string;
}

/** The latest stored blind test per mode (a later result replaces an earlier one). */
export function latestBlindTests(rows: readonly BlindTestRow[]): Partial<Record<VoiceModeKey, StoredBlindTest>> {
  const out: Partial<Record<VoiceModeKey, StoredBlindTest>> = {};
  for (const r of rows) {
    if (!isVoiceModeKey(r.mode) || !isBlindTestResult(r.result)) continue;
    const at = r.testedAt instanceof Date ? r.testedAt : new Date(r.testedAt);
    if (!Number.isFinite(at.getTime())) continue;
    const prev = out[r.mode];
    if (!prev || new Date(prev.testedAt).getTime() < at.getTime()) {
      out[r.mode] = { testedAt: at.toISOString(), items: r.items, result: r.result };
    }
  }
  return out;
}

// ─── Per-mode confidence (C3 and the export) ───────────────────────────────

export interface ModeConfidence {
  key: VoiceModeKey;
  level: VoiceConfidenceLevel;
  examples: number;
  heldBack: number;
  countedWords: number;
  excluded: ModeLedgerCounts['excluded'];
  lastBlindTest: StoredBlindTest | null;
}

export function modeConfidences(rows: readonly LedgerRow[], tests: readonly BlindTestRow[]): ModeConfidence[] {
  const counts = countLedger(rows);
  const latest = latestBlindTests(tests);
  return VOICE_MODE_KEYS.map((key) => {
    const c = counts.modes[key];
    const lastBlindTest = latest[key] ?? null;
    return {
      key,
      level: modeConfidenceLevel(c.examples, { lastBlindTest }),
      examples: c.examples,
      heldBack: c.heldBack,
      countedWords: c.countedWords,
      excluded: c.excluded,
      lastBlindTest,
    };
  });
}

/**
 * Fingerprint of the evidence behind the counts: which rows exist, how each is
 * filed, and which blind tests are stored. Changes when a piece is added, removed,
 * re-filed or re-gated, or a test is recorded; not when time passes.
 */
export function ledgerEvidenceKey(rows: readonly LedgerRow[], tests: readonly BlindTestRow[]): string {
  const r = rows
    .map((x) => [x.id ?? '', x.mode, x.editStatus, x.status, x.wordCount, x.derived ? 1 : 0, x.gateFlagged ? 1 : 0].join('|'))
    .sort();
  const t = tests
    .map((x) => [x.mode, new Date(x.testedAt).toISOString(), x.items, x.result].join('|'))
    .sort();
  return createHash('sha256').update(JSON.stringify({ r, t })).digest('hex').slice(0, 32);
}

/** Evidence key of an empty ledger with no tests. */
export const EMPTY_EVIDENCE_KEY = ledgerEvidenceKey([], []);
