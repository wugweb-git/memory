import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import {
  BRAIN_FEEDBACK_SOURCE,
  BRAIN_FEEDBACK_TRAITS,
  mapTraitScoreRow,
  planTraitCopy,
  toTraitView,
} from '../../src/lib/persona/trait-store.ts';
import { writeModeTraitFeedback, type TraitStoreDb } from '../../src/lib/intelligence/evolver.ts';
import { buildStyleHints, mergeHintTraits } from '../../src/lib/persona/styleHints.ts';
import { passesEvidenceGate, sourceGateWeight, WEAK_EVIDENCE_FLOOR } from '../../src/lib/persona/confidence.ts';
import { evolvePersonaField } from '../../src/lib/persona/evolution.ts';
import { CONFIDENCE_FLOOR, decideEvolution } from '../../src/jobs/persona-evolution.ts';

const ROOT = join(import.meta.dirname, '..', '..');
const MIGRATION = join(ROOT, 'prisma/postgres/migrations/20261207120000_trait_store_one_table/migration.sql');

// R12 · migration mapping
describe('R12 trait store migration mapping', () => {
  const at = new Date('2026-11-01T00:00:00Z');

  it('maps a trait_scores row onto behavioral_traits columns', () => {
    assert.deepEqual(
      mapTraitScoreRow({ userId: 'u1', trait: 'momentum', score: 0.65, confidence: 0.5, occurrences: 7, createdAt: at, updatedAt: at }),
      { userId: 'u1', traitName: 'momentum', traitValue: 0.65, confidence: 0.5, evidenceCount: 7, sourceLayer: 'brain_feedback', createdAt: at, updatedAt: at },
    );
  });

  it('copies only the four brain feedback traits and never overwrites an existing row', () => {
    const rows = planTraitCopy(
      [
        { userId: 'u1', trait: 'founder_drive', score: 0.6, confidence: 0.5, occurrences: 3 },
        { userId: 'u1', trait: 'system_thinking', score: 0.4, confidence: 0.5, occurrences: 2 },
        { userId: 'u1', trait: 'momentum', score: 0.55, confidence: 0.5, occurrences: 1 },
        { userId: 'u1', trait: 'alignment_feedback', score: 0.2, confidence: 0.5, occurrences: 9 },
        { userId: 'u1', trait: 'analytical', score: 0.8, confidence: 0.5, occurrences: 1 },
        { userId: 'u2', trait: 'alignment_feedback', score: 0.3, confidence: 0.5, occurrences: 1 },
      ],
      [{ userId: 'u1', traitName: 'alignment_feedback' }],
    );
    assert.deepEqual(
      rows.map((r) => `${r.userId}:${r.traitName}`),
      ['u1:founder_drive', 'u1:system_thinking', 'u1:momentum', 'u2:alignment_feedback'],
    );
    assert.ok(rows.every((r) => r.sourceLayer === BRAIN_FEEDBACK_SOURCE));
  });

  it('the SQL copies the same four traits, is additive and re-runnable', () => {
    const sql = readFileSync(MIGRATION, 'utf8');
    const body = sql.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');
    for (const t of BRAIN_FEEDBACK_TRAITS) assert.match(body, new RegExp(`'${t}'`));
    assert.match(body, /INSERT INTO "behavioral_traits"/);
    assert.match(body, /FROM "trait_scores"/);
    assert.match(body, /ON CONFLICT \("userId", "traitName"\) DO NOTHING/);
    assert.match(body, /'brain_feedback'/);
    assert.doesNotMatch(body, /\b(DROP|DELETE|TRUNCATE|ALTER|UPDATE)\b/i);
  });
});

// R12 · store switch
describe('R12 store switch: brain feedback writes behavioral_traits', () => {
  function fakeDb(start: Record<string, number> = {}) {
    const rows = new Map<string, { traitValue: number; evidenceCount: number; sourceLayer?: string }>(
      Object.entries(start).map(([k, v]) => [k, { traitValue: v, evidenceCount: 1 }]),
    );
    const db: TraitStoreDb = {
      behavioralTrait: {
        async findUnique({ where }) {
          return rows.get(where.userId_traitName.traitName) ?? null;
        },
        async upsert({ where, update, create }) {
          const name = where.userId_traitName.traitName;
          const prev = rows.get(name);
          if (prev) rows.set(name, { ...prev, traitValue: update.traitValue, evidenceCount: prev.evidenceCount + update.evidenceCount.increment });
          else rows.set(name, { traitValue: create.traitValue, evidenceCount: create.evidenceCount, sourceLayer: create.sourceLayer });
          return null;
        },
      },
    };
    return { db, rows };
  }

  it('creates a new trait at the baseline step, tagged brain_feedback', async () => {
    const { db, rows } = fakeDb();
    const out = await writeModeTraitFeedback(db, { userId: 'u1', mode: 'founder', feedbackType: 'accepted' });
    assert.equal(out?.traitName, 'founder_drive');
    assert.equal(rows.get('founder_drive')?.traitValue, 0.55);
    assert.equal(rows.get('founder_drive')?.sourceLayer, 'brain_feedback');
  });

  it('moves an existing (copied) trait and counts the evidence', async () => {
    const { db, rows } = fakeDb({ momentum: 0.05 });
    await writeModeTraitFeedback(db, { userId: 'u1', mode: 'operator', feedbackType: 'rejected' });
    assert.equal(rows.get('momentum')?.traitValue, 0);
    assert.equal(rows.get('momentum')?.evidenceCount, 2);
  });

  it('writes nothing for a mode without a trait', async () => {
    const { db, rows } = fakeDb();
    assert.equal(await writeModeTraitFeedback(db, { userId: 'u1', mode: 'unknown', feedbackType: 'accepted' }), null);
    assert.equal(rows.size, 0);
  });

  it('copied brain traits reach chat hints; alignment_feedback never does', () => {
    const traits = mergeHintTraits([
      { traitName: 'system_thinking', traitValue: 0.7, confidence: 0.5 },
      { traitName: 'alignment_feedback', traitValue: 0.9, confidence: 0.9 },
    ]);
    assert.deepEqual(traits.map((t) => t.trait), ['system_thinking']);
    const out = buildStyleHints({ confidenceScore: 0.9, traits });
    assert.match(out, /system thinking/);
    assert.doesNotMatch(out, /alignment/);
  });

  it('toTraitView gives the prompt shape', () => {
    assert.deepEqual(toTraitView({ traitName: 'momentum', traitValue: 0.4, confidence: 0.5 }), { trait: 'momentum', score: 0.4, confidence: 0.5 });
  });

  it('no code under src reads or writes trait_scores', () => {
    const hits: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (name === 'generated' || name === 'node_modules') continue;
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(ts|tsx)$/.test(name) && /\bpostgres\.traitScore\b|\btx\.traitScore\b|UPDATE\s+trait_scores|FROM\s+trait_scores/.test(readFileSync(p, 'utf8'))) hits.push(p);
      }
    };
    walk(join(ROOT, 'src'));
    assert.deepEqual(hits, []);
  });
});

// R8 · one evidence gate, tied to R4 confidence
describe('R8 evidence gate is live and shared', () => {
  it('evolvePersonaField and the daily job use the R4 floor', () => {
    assert.equal(CONFIDENCE_FLOOR, WEAK_EVIDENCE_FLOOR);
    assert.equal(passesEvidenceGate(WEAK_EVIDENCE_FLOOR), true);
    assert.equal(passesEvidenceGate(0.39), false);
    assert.equal(passesEvidenceGate(Number.NaN), false);
  });

  it('weak evidence is skipped: a 300 character source does not change the persona', async () => {
    const weight = sourceGateWeight(300);
    assert.ok(weight < WEAK_EVIDENCE_FLOOR);
    // The gate returns before any database call, so this resolves without a database.
    const out = await evolvePersonaField({
      userId: 'u1',
      field: 'writingStyle',
      nextValue: { verbosity: 0.9 },
      reason: 'test',
      confidenceWeight: weight,
    });
    assert.deepEqual(out, { field: 'writingStyle', nextConfidence: 0, merged: {}, delta: 0 });
  });

  it('the daily job skips weak evidence with its own reason', () => {
    const text = 'x'.repeat(300);
    assert.deepEqual(
      decideEvolution({ textLength: text.length, hash: 'a', lastHash: null, strength: sourceGateWeight(text.length), verifiedHuman: true }),
      { action: 'skip', reason: 'weak_evidence' },
    );
    assert.deepEqual(
      decideEvolution({ textLength: 600, hash: 'a', lastHash: null, strength: sourceGateWeight(600), verifiedHuman: true }),
      { action: 'run' },
    );
  });
});
