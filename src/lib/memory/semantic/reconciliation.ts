import { postgres } from "@/lib/db/postgres";
import crypto from 'crypto';
import { normalizeEntityName, nameKeys, normalizeEntityType } from "@/lib/semantic/dedup";

export interface ReconciliationResult {
  entityId: string;
  isNew: boolean;
  verified: boolean;
}

export interface ReconcileParams {
  name: string;
  type: string;
  confidence: number;
  testRunId: string;
  packetId: string;
  /** True when the sighting came from the rule-based fallback (never verifies). */
  fallback?: boolean;
}

/** An entity becomes verified only from AI sightings at this confidence or higher. */
export const VERIFY_CONFIDENCE = 0.7;
/** Number of distinct packets with an AI sighting needed to verify an entity. */
export const VERIFY_PACKETS = 2;

const hash = (input: string) => crypto.createHash('sha256').update(input).digest('hex');

/**
 * Reconciliation Engine (Layer 2.5 Hardened)
 * Logic: Exact Match -> Alias / Variant Match -> Create.
 * Every path counts a sighting once per packet. Only AI sightings at VERIFY_CONFIDENCE verify.
 */
export class ReconciliationEngine {

  /** Deterministic reconciliation. `db` is injectable so the rules can be tested without a database. */
  static async reconcile(params: ReconcileParams, db: any = postgres): Promise<ReconciliationResult> {
    const { name, testRunId, packetId } = params;
    const type = normalizeEntityType(params.type);
    const fallback = params.fallback === true;
    const confidence = Number(params.confidence) || 0;
    const aiVerifying = !fallback && confidence >= VERIFY_CONFIDENCE;
    const normalized = normalizeEntityName(name) || name.toLowerCase().trim();

    // 1. EXACT MATCH (normalized name + type + test run)
    const exact = await db.entity.findUnique({
      where: { normalized_name_type_test_run_id: { normalized_name: normalized, type, test_run_id: testRunId } },
    });
    if (exact) {
      return this.recordSighting(db, exact, { packetId, confidence, fallback, aiVerifying });
    }

    // 2. ALIAS, then VARIANT (a same-type entity whose normalized name is one of this name's keys)
    const keys = nameKeys(name);
    let matched: any = null;
    const aliasRows = await db.entityAlias.findMany({ where: { alias: { in: keys }, test_run_id: testRunId } });
    for (const alias of aliasRows) {
      const candidate = await db.entity.findFirst({ where: { id: alias.entity_id, type, test_run_id: testRunId } });
      if (candidate) { matched = candidate; break; }
    }
    if (!matched) {
      matched = await db.entity.findFirst({ where: { normalized_name: { in: keys }, type, test_run_id: testRunId } });
      if (matched) {
        // Remember the surface form so later lookups short-circuit.
        const surface = name.toLowerCase().trim();
        if (surface && surface !== matched.normalized_name) {
          const known = await db.entityAlias.findFirst({ where: { alias: surface, entity_id: matched.id, test_run_id: testRunId } });
          if (!known) {
            await db.entityAlias.create({ data: { entity_id: matched.id, alias: surface, confidence, test_run_id: testRunId } });
          }
        }
      }
    }
    if (matched) {
      return this.recordSighting(db, matched, { packetId, confidence, fallback, aiVerifying });
    }

    // 3. CREATE NEW (never verified on creation: verification needs a second packet)
    const created = await db.entity.create({
      data: {
        name,
        normalized_name: normalized,
        type,
        confidence,
        verified: false,
        fallback,
        source_type: fallback ? 'fallback' : 'llm',
        source_chunk_ids: [packetId],
        packet_ids: [packetId],
        occurrences: 1,
        dedup_hash: hash(`${normalized}_${type}`),
        test_run_id: testRunId,
        metadata: {
          source_count: 1,
          ai_packet_ids: aiVerifying ? [packetId] : [],
          last_seen_at: new Date(),
        },
      },
    });
    return { entityId: created.id, isNew: true, verified: false };
  }

  /** Adds one packet's sighting to an existing entity. A packet already seen adds nothing to counts. */
  private static async recordSighting(
    db: any,
    existing: any,
    s: { packetId: string; confidence: number; fallback: boolean; aiVerifying: boolean },
  ): Promise<ReconciliationResult> {
    const meta = (existing.metadata as any) || {};
    const packetIds: string[] = existing.packet_ids ?? [];
    const seen = packetIds.includes(s.packetId);
    const aiIds: string[] = Array.isArray(meta.ai_packet_ids)
      ? meta.ai_packet_ids
      : (existing.fallback ? [] : [...packetIds]);
    const nextAi = s.aiVerifying && !aiIds.includes(s.packetId) ? [...aiIds, s.packetId] : aiIds;
    const verified = nextAi.length >= VERIFY_PACKETS;
    const stillFallback = existing.fallback === true && s.fallback;
    const packetCount = seen ? packetIds.length : packetIds.length + 1;

    const updated = await db.entity.update({
      where: { id: existing.id },
      data: {
        occurrences: seen ? undefined : { increment: 1 },
        last_seen: new Date(),
        packet_ids: seen ? undefined : { push: s.packetId },
        source_chunk_ids: seen ? undefined : { push: s.packetId },
        confidence: s.fallback ? existing.confidence : Math.max(existing.confidence, s.confidence),
        fallback: stillFallback,
        source_type: stillFallback ? 'fallback' : 'llm',
        verified,
        metadata: {
          ...meta,
          source_count: packetCount,
          ai_packet_ids: nextAi,
          last_seen_at: new Date(),
        },
      },
    });
    return { entityId: updated.id, isNew: false, verified: updated.verified };
  }

  /**
   * Removes one packet's contribution, so a re-run replaces it and nothing else:
   * its semantic object, its pending edges, its share of each entity, and its share of each relationship.
   * A relationship is deleted only when no other packet still supports it.
   */
  static async removePacketContribution(db: any, packetId: string, testRunId: string) {
    await db.semanticObject.deleteMany({ where: { packet_id: packetId, test_run_id: testRunId } });
    await db.pendingEdge.deleteMany({ where: { source_chunk_id: packetId, test_run_id: testRunId } });

    const rels = await db.relationship.findMany({ where: { source_chunk_ids: { has: packetId }, test_run_id: testRunId } });
    for (const rel of rels) {
      const remaining = (rel.source_chunk_ids as string[]).filter((id) => id !== packetId);
      if (remaining.length === 0) {
        await db.relationship.delete({ where: { id: rel.id } });
      } else {
        await db.relationship.update({ where: { id: rel.id }, data: { source_chunk_ids: { set: remaining } } });
      }
    }

    const entities = await db.entity.findMany({ where: { packet_ids: { has: packetId }, test_run_id: testRunId } });
    for (const ent of entities) {
      const remaining = (ent.packet_ids as string[]).filter((id) => id !== packetId);
      const meta = (ent.metadata as any) || {};
      const aiIds: string[] = Array.isArray(meta.ai_packet_ids) ? meta.ai_packet_ids : [];
      const nextAi = aiIds.filter((id) => id !== packetId);
      await db.entity.update({
        where: { id: ent.id },
        data: {
          packet_ids: { set: remaining },
          source_chunk_ids: { set: remaining },
          occurrences: Math.max(0, (ent.occurrences ?? 1) - 1),
          verified: nextAi.length >= VERIFY_PACKETS,
          metadata: { ...meta, source_count: remaining.length, ai_packet_ids: nextAi },
        },
      });
    }
  }

  /**
   * Promotes pending edges across packets: any parked edge whose two ends are now verified
   * becomes a verified relationship. Runs over the whole test run, not only one packet.
   */
  static async promotePendingEdges(testRunId: string, db: any = postgres) {
    const pending = await db.pendingEdge.findMany({ where: { test_run_id: testRunId }, take: 500 });
    for (const edge of pending) {
      const fromEnt = await this.findVerifiedEntity(edge.from_temp, testRunId, db);
      const toEnt = await this.findVerifiedEntity(edge.to_temp, testRunId, db);
      if (fromEnt && toEnt) {
        await upsertRelationship(db, {
          fromId: fromEnt.id,
          toId: toEnt.id,
          type: edge.type,
          confidence: edge.confidence,
          verified: true,
          packetId: edge.source_chunk_id,
          testRunId,
        });
        await db.pendingEdge.delete({ where: { id: edge.id } });
      }
    }
  }

  private static async findVerifiedEntity(name: string, testRunId: string, db: any) {
    const keys = nameKeys(name);
    const direct = await db.entity.findFirst({ where: { test_run_id: testRunId, verified: true, normalized_name: { in: keys } } });
    if (direct) return direct;
    const alias = await db.entityAlias.findFirst({ where: { alias: { in: keys }, test_run_id: testRunId } });
    if (!alias) return null;
    return db.entity.findFirst({ where: { id: alias.entity_id, test_run_id: testRunId, verified: true } });
  }
}

/** Creates a relationship, or adds the packet to an existing one (never twice). Shared by the engine and promotion. */
export async function upsertRelationship(
  db: any,
  r: { fromId: string; toId: string; type: string; confidence: number; verified: boolean; packetId: string; testRunId: string },
) {
  const dedupHash = hash(`${r.fromId}_${r.toId}_${r.type}`);
  const existing = await db.relationship.findFirst({ where: { dedup_hash: dedupHash, test_run_id: r.testRunId } });
  if (existing) {
    if (!(existing.source_chunk_ids as string[]).includes(r.packetId)) {
      await db.relationship.update({ where: { id: existing.id }, data: { source_chunk_ids: { push: r.packetId } } });
    }
    return;
  }
  await db.relationship.create({
    data: {
      from_entity_id: r.fromId,
      to_entity_id: r.toId,
      type: r.type,
      confidence: r.confidence,
      verified: r.verified,
      source_chunk_ids: [r.packetId],
      dedup_hash: dedupHash,
      test_run_id: r.testRunId,
      processing_state: 'complete',
    },
  });
}
