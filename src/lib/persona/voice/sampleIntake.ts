/**
 * Voice ledger intake form: the pure parts.
 *
 * The form on the persona page files one piece of the owner's own writing through
 * the admin-gated POST /api/persona/voice-ledger. This module builds the request
 * body from the form's fields and turns the route's answer into one plain sentence.
 *
 * Client safe: it imports only the kinds of piece and the confidence standard, never
 * the ledger module (which needs node:crypto). The edit statuses are repeated here
 * and a test keeps them equal to the ledger's own list.
 *
 * Pure, no I/O. Nothing here returns, logs or stores the pasted text beyond the body
 * it builds for the one request.
 */

import { MIN_EXAMPLE_WORDS } from './confidenceStandard';
import { isVoiceModeKey, VOICE_MODES } from './modes';

/** Same values, same order, as EDIT_STATUSES in ledger.ts. */
export const INTAKE_EDIT_STATUSES = [
  { value: 'unedited', label: 'I wrote it, and nobody edited it' },
  { value: 'edited_by_others', label: 'I wrote it, and someone else edited it' },
  { value: 'ai_assisted', label: 'It was drafted with AI' },
] as const;

export type IntakeEditStatus = (typeof INTAKE_EDIT_STATUSES)[number]['value'];

/** Same limits as the route's own check (ledger.ts). */
export const INTAKE_MAX_TEXT_CHARS = 50_000;
export const INTAKE_MAX_SOURCE_CHARS = 300;

export interface IntakeFields {
  text: string;
  mode: string;
  editStatus: string;
  source: string;
  /** yyyy-mm-dd from a date input, or empty when not given. */
  writtenAt: string;
  heldBack: boolean;
  derived: boolean;
}

export const EMPTY_INTAKE: IntakeFields = { text: '', mode: '', editStatus: '', source: '', writtenAt: '', heldBack: false, derived: false };

/** The body the route accepts, and nothing more. */
export interface IntakeBody {
  text: string;
  mode: string;
  editStatus: string;
  source: string;
  writtenAt?: string;
  heldBack: boolean;
  derived: boolean;
}

export type IntakeBuild = { ok: true; body: IntakeBody } | { ok: false; error: string };

const isEditStatus = (v: string): v is IntakeEditStatus => INTAKE_EDIT_STATUSES.some((s) => s.value === v);

/** Checks the form before sending, with the same sentences the route would answer. */
export function buildIntakeBody(fields: IntakeFields): IntakeBuild {
  const text = fields.text.trim();
  if (!text) return { ok: false, error: 'Paste the text you wrote.' };
  if (text.length > INTAKE_MAX_TEXT_CHARS) {
    return { ok: false, error: `Keep one piece under ${INTAKE_MAX_TEXT_CHARS.toLocaleString('en-GB')} characters.` };
  }
  if (!isVoiceModeKey(fields.mode)) return { ok: false, error: 'Choose the kind of piece.' };
  if (!isEditStatus(fields.editStatus)) return { ok: false, error: 'Say how it was written.' };
  const source = fields.source.replace(/\s+/g, ' ').trim();
  if (!source) return { ok: false, error: 'Say where the original lives.' };
  if (source.length > INTAKE_MAX_SOURCE_CHARS) return { ok: false, error: `Keep the source under ${INTAKE_MAX_SOURCE_CHARS} characters.` };
  const writtenAt = fields.writtenAt.trim();
  if (writtenAt && !/^\d{4}-\d{2}-\d{2}$/.test(writtenAt)) return { ok: false, error: 'The date written is not a valid past date.' };
  const body: IntakeBody = { text, mode: fields.mode, editStatus: fields.editStatus, source, heldBack: fields.heldBack, derived: fields.derived };
  if (writtenAt) body.writtenAt = writtenAt;
  return { ok: true, body };
}

export type IntakeMessage = { kind: 'ok' | 'error'; text: string };

const modeName = (key: unknown): string => VOICE_MODES.find((m) => m.key === key)?.name ?? 'an unknown kind';

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => !!v && typeof v === 'object' && !Array.isArray(v);

function words(n: unknown): string {
  const count = typeof n === 'number' && Number.isFinite(n) ? n : 0;
  return `${count.toLocaleString('en-GB')} ${count === 1 ? 'word' : 'words'}`;
}

function shortDate(iso: unknown): string {
  if (typeof iso !== 'string') return '';
  const d = new Date(iso);
  return Number.isFinite(d.getTime()) ? d.toLocaleDateString('en-GB') : '';
}

/**
 * One plain sentence for the route's answer. The order of reasons is the ledger's own
 * (held back, not unedited, flagged, derived, too short), so the sentence names the
 * reason the count itself uses. Never throws; never contains the pasted text.
 */
export function intakeResultMessage(httpOk: boolean, answer: unknown): IntakeMessage {
  const a = isRec(answer) ? answer : {};
  if (!httpOk) {
    const err = typeof a.error === 'string' ? a.error : '';
    if (!err || err === 'internal_error') return { kind: 'error', text: 'The piece could not be saved. Try again later.' };
    if (err === 'unauthorized' || err === 'forbidden') return { kind: 'error', text: 'Only the owner can add a piece. Sign in again and retry.' };
    return { kind: 'error', text: err };
  }
  const entry = isRec(a.entry) ? a.entry : null;
  if (!entry) return { kind: 'error', text: 'The piece may not have been saved: the answer was not understood. Check the counts above.' };
  const kind = modeName(entry.mode);
  if (a.status === 'duplicate') {
    const on = shortDate(entry.createdAt);
    return { kind: 'ok', text: `This piece is already filed under ${kind}${on ? `, added ${on}` : ''}. Nothing was added.` };
  }
  const size = words(entry.wordCount);
  if (entry.status === 'held_back') return { kind: 'ok', text: `Saved under ${kind} and held back for the blind test (${size}). Held-back pieces are not counted.` };
  if (entry.status === 'removed') return { kind: 'ok', text: `Saved under ${kind} as removed (${size}). It is not counted.` };
  if (entry.editStatus !== 'unedited') {
    return { kind: 'ok', text: `Saved under ${kind}, not counted (${size}). Only writing that you wrote and nobody edited counts as an example.` };
  }
  if (entry.gateFlagged === true) {
    return { kind: 'ok', text: `Saved under ${kind}, not counted (${size}). The AI-text check flagged it as likely written by a model.` };
  }
  if (entry.derived === true) return { kind: 'ok', text: `Saved under ${kind}, not counted (${size}). It is a rework of a piece already filed.` };
  if (!(typeof entry.wordCount === 'number' && entry.wordCount >= MIN_EXAMPLE_WORDS)) {
    return { kind: 'ok', text: `Saved under ${kind}, not counted (${size}). An example needs at least ${MIN_EXAMPLE_WORDS} words.` };
  }
  return { kind: 'ok', text: `Saved and counted under ${kind} (${size}).` };
}
