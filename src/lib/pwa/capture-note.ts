/**
 * Note capture for /buffer: pure helpers with no browser imports, so they can be unit tested.
 * A typed or spoken note is saved in one call; the caller decides what to show from the outcome.
 */
import { BUFFER_FULL_STATUS, type CaptureOutcome, type EnqueueInput } from './capture-queue';

export type NoteInputMode = 'typed' | 'voice';
export type CaptureFn = (input: EnqueueInput) => Promise<CaptureOutcome>;

/** Builds the /api/blob body for a note. Typed notes and voice notes keep their own type. */
export function buildNotePayload(text: string, mode: NoteInputMode, now: number = Date.now()) {
  const content = text.trim();
  const when = new Date(now).toISOString();
  if (mode === 'voice') {
    const words = content.split(' ');
    return {
      type: 'voice_note',
      source: 'voice_ingestion',
      raw_payload: {
        content,
        what: content.split('.')[0]?.trim() || content.slice(0, 60),
        when,
        why: words.length > 8 ? `${words.slice(0, 8).join(' ')}…` : content,
        how: 'Voice capture via Speech API',
      },
      trace_json: { origin: 'voice_ingestion', input_mode: 'voice', ingestion_path: 'buffer/voice', received_at: when },
    };
  }
  return {
    type: 'note',
    source: 'buffer_note',
    raw_payload: { content, when },
    trace_json: { origin: 'buffer_note', input_mode: 'typed', ingestion_path: 'buffer/note', received_at: when },
  };
}

/** Saves one note in a single capture call. Blank text is not captured and returns null. */
export async function saveNote(
  text: string,
  capture: CaptureFn,
  mode: NoteInputMode = 'typed',
  now: number = Date.now(),
): Promise<CaptureOutcome | null> {
  if (!text.trim()) return null;
  return capture({ body: buildNotePayload(text, mode, now) });
}

/** The message shown when the buffer refuses a note. Only real statuses reach here. */
export function captureErrorMessage(status: number): string {
  if (status === 401 || status === 403) return 'Your session has ended. Sign in, then save the note again.';
  if (status === BUFFER_FULL_STATUS) return 'Buffer full';
  if ([400, 404, 405, 410, 413, 415, 422].includes(status)) return 'The buffer rejected this note. Check it and try again.';
  return 'Could not save the note. Try again.';
}
