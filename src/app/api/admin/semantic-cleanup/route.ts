import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/security/auth';
import { postgres as prisma } from '@/lib/db/postgres';
import { countAuditRows, deleteAuditRows } from '@/lib/semantic/audit';

export const dynamic = 'force-dynamic';

/** Entities under this confidence are rule-based (fallback) and must not be verified. */
const FALLBACK_CEILING = 0.7;

/**
 * L2.5 CLEAN-UP (admin only). DRY RUN by default: POST without `?apply=true` only counts.
 *  1. Unverify entities below 0.7 (fallback words), flag them fallback, and unverify their relationships.
 *  2. Re-queue packets whose semantic object carries the "description" topic (the JSON-key artefact).
 *  3. Delete self-test rows (TEST_AUDIT_ scope).
 */
export async function POST(req: NextRequest) {
  const adminGate = requireAdmin(req);
  if (adminGate instanceof NextResponse) return adminGate;
  const apply = req.nextUrl.searchParams.get('apply') === 'true';

  const unverifyWhere = { confidence: { lt: FALLBACK_CEILING }, OR: [{ verified: true }, { fallback: false }] };
  const lowEntities = await prisma.entity.findMany({ where: unverifyWhere, select: { id: true, name: true, type: true, confidence: true, verified: true } });
  const lowIds = lowEntities.map((e) => e.id);
  const relWhere = { verified: true, OR: [{ from_entity_id: { in: lowIds } }, { to_entity_id: { in: lowIds } }] };
  const relCount = lowIds.length ? await prisma.relationship.count({ where: relWhere }) : 0;

  const descObjects = await prisma.semanticObject.findMany({
    where: { topics: { array_contains: [{ name: 'description' }] } },
    select: { packet_id: true },
  });
  const descPacketIds = Array.from(new Set(descObjects.map((o) => o.packet_id)));
  const audit = await countAuditRows();

  const plan = {
    unverify_entities: { count: lowIds.length, sample: lowEntities.slice(0, 10) },
    unverify_relationships: { count: relCount },
    requeue_description_packets: { count: descPacketIds.length, sample_packet_ids: descPacketIds.slice(0, 10) },
    delete_audit_rows: audit,
  };

  if (!apply) {
    return NextResponse.json({ dry_run: true, applied: false, plan, hint: 'POST with ?apply=true to make these changes.' });
  }

  const unverified = await prisma.entity.updateMany({
    where: { id: { in: lowIds } },
    data: { verified: false, fallback: true, source_type: 'fallback' },
  });
  const relsUnverified = lowIds.length
    ? await prisma.relationship.updateMany({ where: relWhere, data: { verified: false } })
    : { count: 0 };
  const requeued = descPacketIds.length
    ? await prisma.memoryPacket.updateMany({
        where: { id: { in: descPacketIds }, test_run_id: 'PROD' },
        data: { semantic_status: 'pending', semantic_attempt_count: 0, semantic_next_retry_at: null, retry_classification: null },
      })
    : { count: 0 };
  const deleted = await deleteAuditRows();

  return NextResponse.json({
    dry_run: false,
    applied: true,
    done: {
      entities_unverified: unverified.count,
      relationships_unverified: relsUnverified.count,
      packets_requeued: requeued.count,
      audit_rows_deleted: deleted,
    },
  });
}
