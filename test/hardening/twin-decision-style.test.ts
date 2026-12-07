import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { loadSkillExport, type SkillExportDb } from '../../src/lib/persona/voice/skillExport.ts';
import { parseDecisionInput, summarizeDecisionStyle } from '../../src/lib/persona/decision-style/patterns.ts';
import { DECISION_KINDS, isDecisionKind } from '../../src/lib/persona/decision-style/kinds.ts';

// 10-DR1 / 10-DR4 · labelled decisions never leave the app as a skill export and
// never reach a writing prompt. These tests are the proof.

const ROOT = join(import.meta.dirname, '..', '..');
const SENTINEL = 'SENTINEL_DECISION_TITLE_7f3a';
const DECISION_REF = /labelledDecision|LabelledDecision|labelled_decisions|decision-style|decision_style|DECISION_KINDS/;

function filesUnder(rel: string): string[] {
  const abs = join(ROOT, rel);
  if (statSync(abs).isFile()) return [rel];
  return readdirSync(abs).flatMap((name) => filesUnder(join(rel, name)));
}

/** Every file a writing prompt or the skill export is built from. */
const WRITING_PATH = [
  'src/lib/output',
  'src/lib/persona/voice',
  'src/lib/persona/style.ts',
  'src/lib/persona/styleHints.ts',
  'src/lib/persona/styleHintsLoader.ts',
  'src/lib/persona/rebuild.ts',
  'src/lib/persona/rebuild-text.ts',
  'src/app/api/chat/route.ts',
  'src/app/api/persona/skill-export/route.ts',
];

describe('DR1 guard · never exported by the voice skill export', () => {
  it('loadSkillExport never reads labelled decisions and still builds', async () => {
    const decisionRows = [{ id: 'd1', title: SENTINEL, options: ['a', 'b'], choice: 'a', kind: 'client', decidedAt: new Date() }];
    let reads = 0;
    const db = {
      personaProfile: { findUnique: async () => ({ confidenceScore: 0.6, writingStyle: {}, communicationStyle: {} }) },
      behavioralTrait: { findMany: async () => [] },
      personaEvolutionLog: { findMany: async () => [] },
      outputLog: { findMany: async () => [] },
      outputFingerprint: { findMany: async () => [] },
      feedbackMemory: { groupBy: async () => [], findFirst: async () => null },
      // Voice ledger tables the export reads since the ledger merge (counts only, never content).
      voiceSample: { findMany: async () => [] },
      voiceBlindTest: { findMany: async () => [] },
      // A stand-in that would be read if the export ever touched it.
      labelledDecision: new Proxy({}, { get() { reads += 1; return async () => decisionRows; } }),
    } as unknown as SkillExportDb;

    const snapshot = await loadSkillExport('owner-test', { db, now: new Date('2026-12-07T00:00:00Z') });
    assert.equal(reads, 0, 'the export must not query labelled_decisions');
    assert.equal(JSON.stringify(snapshot).includes(SENTINEL), false);
  });

  it('the export builder and its route do not refer to labelled decisions', () => {
    for (const file of ['src/lib/persona/voice/skillExport.ts', 'src/app/api/persona/skill-export/route.ts']) {
      const src = readFileSync(join(ROOT, file), 'utf8');
      assert.equal(DECISION_REF.test(src), false, `${file} refers to decisions`);
    }
  });
});

describe('DR1 guard · never sent into a writing prompt', () => {
  it('no file on the writing path imports or names the decision-style module or table', () => {
    const offenders: string[] = [];
    for (const entry of WRITING_PATH) {
      for (const file of filesUnder(entry)) {
        if (!/\.(ts|tsx)$/.test(file)) continue;
        if (DECISION_REF.test(readFileSync(join(ROOT, file), 'utf8'))) offenders.push(relative(ROOT, join(ROOT, file)));
      }
    }
    assert.deepEqual(offenders, []);
  });

  it('the writing path reads no decision rows from the database', () => {
    // Only the decision route and the /persona page may read labelled decisions.
    const readers = filesUnder('src').filter((f) => /\.(ts|tsx)$/.test(f) && /labelledDecision/.test(readFileSync(join(ROOT, f), 'utf8')));
    for (const file of readers) {
      const ok = file.startsWith('src/app/api/persona/decisions/') || file.startsWith('src/lib/persona/decision-style/') || file === 'src/lib/db/postgres.ts' || file.startsWith('src/generated/');
      assert.ok(ok, `${file} reads labelled decisions; only the decision route may`);
    }
  });
});

describe('DR1 · labelled decision input', () => {
  const now = new Date('2026-12-07T12:00:00Z');
  const good = { title: 'Take the Acme retainer', options: ['Take it', 'Decline', 'Counter at 2x'], choice: 'Take it', kind: 'client', decidedAt: '2026-11-01' };

  it('accepts a complete record', () => {
    const r = parseDecisionInput(good, now);
    assert.equal(r.ok, true);
  });

  it('rejects a choice that is not one of the options, an unknown kind, and too few options', () => {
    assert.equal(parseDecisionInput({ ...good, choice: 'Other' }, now).ok, false);
    assert.equal(parseDecisionInput({ ...good, kind: 'mood' }, now).ok, false);
    assert.equal(parseDecisionInput({ ...good, options: ['Only one'], choice: 'Only one' }, now).ok, false);
    assert.equal(parseDecisionInput({ ...good, decidedAt: '2027-01-01' }, now).ok, false);
  });

  it('the kind list is a plain list the owner can change', () => {
    assert.ok(DECISION_KINDS.length >= 5);
    assert.equal(isDecisionKind('client'), true);
    assert.equal(isDecisionKind('nope'), false);
  });
});

describe('DR1 · decision-style summary', () => {
  const row = (kind: string, options: string[], choice: string) => ({ kind, options, choice });

  it('counts the labelled decisions behind each pattern and grades confidence by the shared standard', () => {
    const rows = [
      row('client', ['Take', 'Decline'], 'Take'),
      row('client', ['Take', 'Decline', 'Counter'], 'Take'),
      row('client', ['Take', 'Counter'], 'Counter'),
      row('technical', ['Postgres', 'Mongo'], 'Postgres'),
    ];
    const s = summarizeDecisionStyle(rows);
    assert.equal(s.total, 4);
    const share = s.patterns.find((p) => p.id === 'kind_share:client');
    assert.equal(share?.backedBy, 3);
    assert.equal(share?.level, 'medium');
    const take = s.patterns.find((p) => p.id === 'recurring_choice:client:take');
    assert.equal(take?.backedBy, 3);
    assert.match(take?.statement ?? '', /pick it 2 of 3 times/);
    const tech = s.patterns.find((p) => p.id === 'kind_share:technical');
    assert.equal(tech?.level, 'low');
    assert.equal(s.patterns.some((p) => p.level === 'high'), false, 'a trait never reaches high');
  });

  it('shows no pattern for an empty record', () => {
    assert.deepEqual(summarizeDecisionStyle([]), { total: 0, patterns: [] });
  });
});
