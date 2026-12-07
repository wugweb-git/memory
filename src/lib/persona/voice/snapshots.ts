/**
 * A5 / SK8: one stored skill export at the end of each scheduled evolution run
 * that brought new evidence. A run with nothing new stores nothing.
 *
 * New evidence is either of:
 *  - the run updated the persona (outcome "updated"); or
 *  - the voice ledger or its blind tests changed since the last stored snapshot
 *    (a piece added, re-filed, removed, or a test recorded).
 *
 * The snapshot is the same JSON GET /api/persona/skill-export serves, so it
 * carries no text the owner wrote. Nothing is sent to the skill: the owner pulls.
 */

import { EMPTY_EVIDENCE_KEY, ledgerEvidenceKey } from './ledger';
import { LEDGER_COUNT_SELECT, loadSkillExport, type SkillExportDb } from './skillExport';

export type SnapshotTrigger = 'persona_updated' | 'ledger_changed';

export type SnapshotDecision = { store: true; trigger: SnapshotTrigger } | { store: false; reason: 'no_new_evidence' };

/** Pure: store a snapshot only when the run brought new evidence. */
export function decideSnapshot(input: { outcome: string; evidenceKey: string; lastEvidenceKey: string | null }): SnapshotDecision {
  if (input.outcome === 'updated') return { store: true, trigger: 'persona_updated' };
  const last = input.lastEvidenceKey ?? EMPTY_EVIDENCE_KEY;
  if (input.evidenceKey !== last) return { store: true, trigger: 'ledger_changed' };
  return { store: false, reason: 'no_new_evidence' };
}

export interface SnapshotDb extends SkillExportDb {
  voiceExportSnapshot: { findFirst(args: any): Promise<any>; create(args: any): Promise<any> };
}

async function resolveDb(db?: SnapshotDb): Promise<SnapshotDb> {
  if (db) return db;
  const mod = await import('@/lib/db/postgres');
  return mod.postgres as unknown as SnapshotDb;
}

export async function storeEvolutionSnapshot(
  userId: string,
  outcome: string,
  opts: { db?: SnapshotDb; now?: Date } = {},
): Promise<SnapshotDecision> {
  const db = await resolveDb(opts.db);
  const [rows, tests, last] = await Promise.all([
    db.voiceSample.findMany({ where: { userId }, select: LEDGER_COUNT_SELECT }),
    db.voiceBlindTest.findMany({ where: { userId }, select: { mode: true, testedAt: true, items: true, result: true } }),
    db.voiceExportSnapshot.findFirst({ where: { userId }, orderBy: { createdAt: 'desc' }, select: { evidenceKey: true } }),
  ]);
  const evidenceKey = ledgerEvidenceKey(rows, tests);
  const decision = decideSnapshot({ outcome, evidenceKey, lastEvidenceKey: last?.evidenceKey ?? null });
  if (!decision.store) return decision;
  const snapshot = await loadSkillExport(userId, { db, now: opts.now });
  await db.voiceExportSnapshot.create({
    data: { userId, evidenceKey, trigger: decision.trigger, snapshot: snapshot as unknown as object },
  });
  return decision;
}
