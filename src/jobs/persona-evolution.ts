/**
 * Layer 4 — Persona Evolution Job
 * Daily, conservative re-derivation of the persona from REAL human text
 * (the public profile; generated drafts are counted, never read), via rebuildPersona (which applies the
 * AI-contamination gate and the confidence-gated, logged evolvePersonaField).
 *
 * Safety rules:
 *  - never derive text from styleVector / numbers;
 *  - no new evidence (same evidence hash as the last run) => touch nothing except weekly decay;
 *  - gate failure (too little text, contamination, weak evidence) => write no persona change;
 *  - an evidence marker (persona_evolution_logs, changedField "evidence_marker") is written on each
 *    successful update, so the job is idempotent;
 *  - every run writes one status row (changedField "refresh_status") so /persona can show the last
 *    result, including skips (see persona/refresh-status.ts);
 *  - a run with new evidence (persona updated, or the voice ledger changed) stores one skill-export
 *    snapshot; a run with none stores nothing (A5 / SK8, persona/voice/snapshots.ts).
 */
import { createHash } from "node:crypto";
import { postgres } from "@/lib/db/postgres";
import { IDENTITY_CONFIG } from "@/config/identity";
import { collectProfileRebuildText } from "@/lib/persona/rebuild-source";
import { isVerifiedHuman } from "@/lib/persona/fingerprint";
import { rebuildPersona } from "@/lib/persona/rebuild";
import { buildRebuildText } from "@/lib/persona/rebuild-text";
import { applyWeeklyDecay } from "@/lib/persona/evolution";
import { sourceGateWeight, WEAK_EVIDENCE_FLOOR } from "@/lib/persona/confidence";
import { REFRESH_FIELD, REFRESH_REASON, type RefreshOutcome, type RefreshStatus } from "@/lib/persona/refresh-status";
import { storeEvolutionSnapshot, type SnapshotDecision } from "@/lib/persona/voice/snapshots";

export const MIN_SOURCE_TEXT = 40; // matches rebuild.ts gate
export const CONFIDENCE_FLOOR = WEAK_EVIDENCE_FLOOR; // R8: the same gate as evolvePersonaField
export const MARKER_FIELD = "evidence_marker";
export const MARKER_PREFIX = "scheduled_evolution:";

export type EvolutionDecision =
  | { action: "run" }
  | { action: "skip"; reason: "insufficient_source_text" | "no_new_evidence" | "weak_evidence" | "ai_contamination_detected" };

const clamp = (n: number, min = 0, max = 1) => Math.max(min, Math.min(max, n));

/** Same formula rebuildPersona uses for its confidence weight. */
export function evidenceStrength(outputs: number, decisions: number): number {
  return clamp(0.45 + outputs * 0.03 + decisions * 0.02);
}

export function hashEvidence(text: string): string {
  return createHash("sha256").update(text).digest("hex").slice(0, 32);
}

/** Pure decision: should the job rebuild/evolve the persona? */
export function decideEvolution(input: {
  textLength: number;
  hash: string;
  lastHash: string | null;
  strength: number;
  verifiedHuman: boolean;
}): EvolutionDecision {
  if (input.textLength < MIN_SOURCE_TEXT) return { action: "skip", reason: "insufficient_source_text" };
  if (input.lastHash !== null && input.lastHash === input.hash) return { action: "skip", reason: "no_new_evidence" };
  if (input.strength < CONFIDENCE_FLOOR) return { action: "skip", reason: "weak_evidence" };
  if (!input.verifiedHuman) return { action: "skip", reason: "ai_contamination_detected" };
  return { action: "run" };
}

export interface PersonaEvolutionResult {
  ok: boolean;
  job: "persona-evolution";
  usersProcessed: number;
  evolutionsApplied: number;
  skipped?: string;
  /** Weekly decay applied on a no-new-evidence day (steps 0 when nothing was due). */
  decay?: { steps: number; delta: number };
  /** Whether this run stored a skill-export snapshot, and why. Absent on an errored run. */
  snapshot?: SnapshotDecision | { store: false; reason: "snapshot_failed" };
  errors: string[];
}

/** A5: best effort. A failed snapshot never fails the run; an errored run stores none. */
export async function snapshotAfterRun(
  userId: string,
  outcome: RefreshOutcome,
  store: (userId: string, outcome: string) => Promise<SnapshotDecision> = storeEvolutionSnapshot,
): Promise<PersonaEvolutionResult["snapshot"]> {
  if (outcome === "error") return undefined;
  try {
    return await store(userId, outcome);
  } catch {
    return { store: false, reason: "snapshot_failed" };
  }
}

async function recordRefresh(userId: string, status: RefreshStatus): Promise<void> {
  // Best effort: a failed status write must not fail the job.
  await postgres.personaEvolutionLog
    .create({
      data: {
        userId,
        changedField: REFRESH_FIELD,
        newValue: status as unknown as any,
        reason: REFRESH_REASON,
        confidenceDelta: 0,
      },
    })
    .catch(() => {});
}

export async function runPersonaEvolutionJob(): Promise<PersonaEvolutionResult> {
  const errors: string[] = [];
  let usersProcessed = 0;
  let evolutionsApplied = 0;
  let skipped: string | undefined;
  let decay: { steps: number; delta: number } | undefined;
  let outcome: RefreshOutcome = "error";
  let lastEvidenceAt: string | null = null;
  const userId = IDENTITY_CONFIG.DEFAULT_USER_ID; // single-owner system
  const now = new Date();

  try {
    const [profileText, outputs, decisionCount, last] = await Promise.all([
      collectProfileRebuildText(IDENTITY_CONFIG.HANDLE),
      postgres.outputLog.findMany({
        where: { userId },
        orderBy: { createdAt: "desc" },
        take: 10,
        select: { id: true },
      }),
      postgres.decisionLog.count(),
      postgres.personaEvolutionLog.findFirst({
        where: { userId, changedField: MARKER_FIELD },
        orderBy: { createdAt: "desc" },
      }),
    ]);

    usersProcessed = 1;
    lastEvidenceAt = last?.createdAt ? last.createdAt.toISOString() : null;
    // Same human-only text rebuildPersona learns from (drafts are counted, never read).
    const text = buildRebuildText({ profileText });
    const hash = hashEvidence(text);
    const lastReason = last?.reason ?? null;
    const lastHash = lastReason && lastReason.startsWith(MARKER_PREFIX) ? lastReason.slice(MARKER_PREFIX.length) : null;
    const strength = sourceGateWeight(text.length); // R8: the gate measures the source text

    // Cheap checks first; only pay for the contamination lookup if they pass.
    const pre = decideEvolution({ textLength: text.length, hash, lastHash, strength, verifiedHuman: true });
    if (pre.action === "skip") {
      skipped = pre.reason;
      outcome = pre.reason;
      // No new evidence: confidence decays one step per elapsed week (own log row, floor 0.3).
      if (pre.reason === "no_new_evidence" && last) {
        decay = await applyWeeklyDecay({ userId, lastEvidenceAt: last.createdAt });
      }
    } else {
      const verified = await isVerifiedHuman({ userId, text });
      const decision = decideEvolution({ textLength: text.length, hash, lastHash, strength, verifiedHuman: verified });
      if (decision.action === "skip") {
        skipped = decision.reason;
        outcome = decision.reason;
      } else {
        const res = await rebuildPersona({ userId, username: IDENTITY_CONFIG.HANDLE });
        if (res.status === "ok") {
          evolutionsApplied = 1;
          outcome = "updated";
          lastEvidenceAt = now.toISOString();
          await postgres.personaEvolutionLog.create({
            data: {
              userId,
              changedField: MARKER_FIELD,
              oldValue: lastHash ? ({ hash: lastHash } as any) : undefined,
              newValue: { hash, sourceLength: res.sourceLength } as any,
              reason: `${MARKER_PREFIX}${hash}`,
              confidenceDelta: 0,
            },
          });
        } else {
          skipped = res.reason; // blocked by rebuild's own gates; nothing written
          outcome = res.reason as RefreshOutcome;
        }
      }
    }
  } catch (err) {
    errors.push(`Job error: ${(err as Error).message}`);
    outcome = "error";
  }

  await recordRefresh(userId, { outcome, at: now.toISOString(), lastEvidenceAt });
  const snapshot = await snapshotAfterRun(userId, outcome);

  return { ok: errors.length === 0, job: "persona-evolution", usersProcessed, evolutionsApplied, skipped, decay, snapshot, errors };
}
