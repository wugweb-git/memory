import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  buildIntakeBody,
  EMPTY_INTAKE,
  INTAKE_EDIT_STATUSES,
  INTAKE_MAX_SOURCE_CHARS,
  INTAKE_MAX_TEXT_CHARS,
  intakeResultMessage,
  type IntakeFields,
} from '../../src/lib/persona/voice/sampleIntake.ts';
import { EDIT_STATUSES, MAX_SAMPLE_CHARS, parseNewSample } from '../../src/lib/persona/voice/ledger.ts';
import { MIN_EXAMPLE_WORDS } from '../../src/lib/persona/voice/confidenceStandard.ts';
import { VOICE_MODES } from '../../src/lib/persona/voice/modes.ts';

const SECRET = 'A private sentence that must never be shown back to anyone at all.';
const good: IntakeFields = {
  text: `  ${SECRET}  `,
  mode: 'service-page',
  editStatus: 'unedited',
  source: '  service page:   Strategy ',
  writtenAt: '2026-11-01',
  heldBack: false,
  derived: false,
};

const entry = (over: Record<string, unknown> = {}) => ({
  id: 'x1',
  mode: 'service-page',
  editStatus: 'unedited',
  status: 'in_use',
  wordCount: 420,
  source: 'service page: Strategy',
  writtenAt: null,
  derived: false,
  gateFlagged: false,
  gateAiProbability: 0.1,
  createdAt: '2026-12-07T10:00:00.000Z',
  ...over,
});

describe('voice sample intake form', () => {
  it('keeps its edit statuses and limits equal to the ledger route', () => {
    assert.deepEqual(INTAKE_EDIT_STATUSES.map((s) => s.value), [...EDIT_STATUSES]);
    assert.equal(INTAKE_MAX_TEXT_CHARS, MAX_SAMPLE_CHARS);
    assert.equal(VOICE_MODES.length, 16);
  });

  it('builds a body the route accepts, with only the fields the route reads', () => {
    const built = buildIntakeBody(good);
    assert.ok(built.ok);
    assert.deepEqual(Object.keys(built.body).sort(), ['derived', 'editStatus', 'heldBack', 'mode', 'source', 'text', 'writtenAt']);
    assert.equal(built.body.source, 'service page: Strategy');
    const parsed = parseNewSample(built.body, new Date('2026-12-07T00:00:00Z'));
    assert.ok(parsed.ok);
    assert.equal(parsed.value.mode, 'service-page');
    assert.equal(parsed.value.heldBack, false);
  });

  it('leaves the date out when none is given, and passes the tick boxes through', () => {
    const built = buildIntakeBody({ ...good, writtenAt: '', heldBack: true, derived: true });
    assert.ok(built.ok);
    assert.equal('writtenAt' in built.body, false);
    assert.equal(built.body.heldBack, true);
    assert.equal(built.body.derived, true);
  });

  it('refuses an incomplete form with a plain sentence', () => {
    const err = (f: Partial<IntakeFields>) => {
      const b = buildIntakeBody({ ...good, ...f });
      assert.equal(b.ok, false);
      return b.ok ? '' : b.error;
    };
    assert.equal(err({ text: '   ' }), 'Paste the text you wrote.');
    assert.equal(err({ mode: '' }), 'Choose the kind of piece.');
    assert.equal(err({ mode: 'poem' }), 'Choose the kind of piece.');
    assert.equal(err({ editStatus: '' }), 'Say how it was written.');
    assert.equal(err({ source: ' ' }), 'Say where the original lives.');
    assert.match(err({ source: 'x'.repeat(INTAKE_MAX_SOURCE_CHARS + 1) }), /Keep the source under 300/);
    assert.match(err({ text: 'x'.repeat(INTAKE_MAX_TEXT_CHARS + 1) }), /Keep one piece under 50,000/);
    assert.equal(err({ writtenAt: 'yesterday' }), 'The date written is not a valid past date.');
    assert.equal(buildIntakeBody(EMPTY_INTAKE).ok, false);
  });

  it('says saved and counted for a counted example', () => {
    assert.deepEqual(intakeResultMessage(true, { status: 'added', entry: entry() }), {
      kind: 'ok',
      text: 'Saved and counted under Service page (420 words).',
    });
  });

  it('says why a saved piece is not counted, in the ledger order of reasons', () => {
    const text = (over: Record<string, unknown>) => intakeResultMessage(true, { status: 'added', entry: entry(over) }).text;
    assert.match(text({ status: 'held_back', gateFlagged: true }), /held back for the blind test/);
    assert.match(text({ editStatus: 'ai_assisted', gateFlagged: true }), /nobody edited/);
    assert.match(text({ editStatus: 'edited_by_others' }), /not counted/);
    assert.match(text({ gateFlagged: true, derived: true }), /AI-text check flagged it/);
    assert.match(text({ derived: true, wordCount: 3 }), /rework of a piece already filed/);
    assert.match(text({ wordCount: MIN_EXAMPLE_WORDS - 1 }), new RegExp(`at least ${MIN_EXAMPLE_WORDS} words`));
    assert.match(text({ wordCount: 1 }), /\(1 word\)/);
  });

  it('says a duplicate was not added', () => {
    const m = intakeResultMessage(true, { status: 'duplicate', entry: entry() });
    assert.equal(m.kind, 'ok');
    assert.match(m.text, /already filed under Service page, added 07\/12\/2026\. Nothing was added\./);
  });

  it('shows the route error as it is, and a plain line for the rest', () => {
    assert.deepEqual(intakeResultMessage(false, { error: 'Choose the kind of piece.' }), { kind: 'error', text: 'Choose the kind of piece.' });
    assert.match(intakeResultMessage(false, { error: 'internal_error' }).text, /could not be saved/);
    assert.match(intakeResultMessage(false, null).text, /could not be saved/);
    assert.match(intakeResultMessage(false, { error: 'unauthorized' }).text, /Only the owner/);
    assert.equal(intakeResultMessage(true, { status: 'added' }).kind, 'error');
    assert.equal(intakeResultMessage(true, 'nonsense').kind, 'error');
  });

  it('never puts the pasted text in a message', () => {
    const answers = [
      intakeResultMessage(true, { status: 'added', entry: entry({ content: SECRET }) }),
      intakeResultMessage(true, { status: 'duplicate', entry: entry({ content: SECRET }) }),
      intakeResultMessage(false, { error: 'internal_error', content: SECRET }),
    ];
    for (const a of answers) assert.equal(a.text.includes('private sentence'), false);
  });

  it('visible copy has no dashes and none of the banned filler words', () => {
    const banned = /pivotal|robust|seamless|meticulous|holistic|cutting-edge|leverage|empower|unlock|world-class|state-of-the-art|game-changing|revolutionary|best-in-class|next-generation|synergy/i;
    const form = readFileSync(join(process.cwd(), 'src/app/persona/VoiceSampleIntake.tsx'), 'utf8');
    const helper = readFileSync(join(process.cwd(), 'src/lib/persona/voice/sampleIntake.ts'), 'utf8');
    for (const src of [form, helper]) {
      assert.equal(/[–—]/.test(src), false);
      assert.equal(banned.test(src), false);
    }
    assert.match(form, /Paste only your own writing\. Typos are fine\. Leave out other people&apos;s words\./);
    assert.equal(/console\.|searchParams|\?text=/.test(form), false);
  });
});
