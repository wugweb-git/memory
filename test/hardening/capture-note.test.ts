import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildNotePayload, saveNote, captureErrorMessage } from '../../src/lib/pwa/capture-note';
import type { CaptureOutcome, EnqueueInput } from '../../src/lib/pwa/capture-queue';

test('a typed note is saved in one capture call with the trimmed text', async () => {
  const calls: EnqueueInput[] = [];
  const capture = async (input: EnqueueInput): Promise<CaptureOutcome> => {
    calls.push(input);
    return { kind: 'sent', status: 201 };
  };
  const out = await saveNote('  Remember the dentist  ', capture);
  assert.equal(calls.length, 1, 'exactly one capture call, no review step');
  assert.equal(out?.kind, 'sent');
  const body = calls[0].body as { type: string; raw_payload: { content: string } };
  assert.equal(body.type, 'note');
  assert.equal(body.raw_payload.content, 'Remember the dentist');
});

test('an empty or blank note is not captured', async () => {
  let called = false;
  const capture = async (): Promise<CaptureOutcome> => {
    called = true;
    return { kind: 'sent', status: 201 };
  };
  assert.equal(await saveNote('   \n ', capture), null);
  assert.equal(called, false);
});

test('buildNotePayload keeps the input mode and the origin in the trace', () => {
  const typed = buildNotePayload('hello', 'typed', 0) as { trace_json: { input_mode: string } };
  assert.equal(typed.trace_json.input_mode, 'typed');
  const voice = buildNotePayload('hello', 'voice', 0) as { type: string; trace_json: { input_mode: string } };
  assert.equal(voice.type, 'voice_note');
  assert.equal(voice.trace_json.input_mode, 'voice');
});

test('captureErrorMessage tells the truth for each status', () => {
  assert.match(captureErrorMessage(401), /sign in/i);
  assert.match(captureErrorMessage(403), /sign in/i);
  assert.equal(captureErrorMessage(507), 'Buffer full');
  assert.match(captureErrorMessage(502), /try again/i);
  assert.match(captureErrorMessage(422), /rejected/i);
});
