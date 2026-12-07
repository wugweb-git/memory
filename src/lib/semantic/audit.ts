/**
 * Removes self-test rows. Every write made by the L2.5 self-test carries a `TEST_AUDIT_` test run id,
 * so PROD reads never see it. Only these prefixed rows are ever touched.
 */
import { postgres as prisma } from '@/lib/db/postgres';

export const AUDIT_PREFIX = 'TEST_AUDIT_';

export interface AuditRowCounts {
  memory_packet: number;
  entity: number;
  entity_alias: number;
  relationship: number;
  pending_edge: number;
  semantic_object: number;
}

const ZERO: AuditRowCounts = { memory_packet: 0, entity: 0, entity_alias: 0, relationship: 0, pending_edge: 0, semantic_object: 0 };

type Scope = { test_run_id: string | { startsWith: string } };

const auditAll: Scope = { test_run_id: { startsWith: AUDIT_PREFIX } };
const auditOne = (id: string): Scope => ({ test_run_id: id });

/** Counts the rows a clean-up would remove, without removing them. */
export async function countAuditRows(scope: Scope = auditAll): Promise<AuditRowCounts> {
  return {
    memory_packet: await prisma.memoryPacket.count({ where: scope }),
    entity: await prisma.entity.count({ where: scope }),
    entity_alias: await prisma.entityAlias.count({ where: scope }),
    relationship: await prisma.relationship.count({ where: scope }),
    pending_edge: await prisma.pendingEdge.count({ where: scope }),
    semantic_object: await prisma.semanticObject.count({ where: scope }),
  };
}

/** Removes the rows in scope: graph rows first, then the packets and their children. */
export async function deleteAuditRows(scope: Scope = auditAll): Promise<AuditRowCounts> {
  const counts = { ...ZERO };
  counts.semantic_object = (await prisma.semanticObject.deleteMany({ where: scope })).count;
  counts.pending_edge = (await prisma.pendingEdge.deleteMany({ where: scope })).count;
  counts.relationship = (await prisma.relationship.deleteMany({ where: scope })).count;
  counts.entity_alias = (await prisma.entityAlias.deleteMany({ where: scope })).count;
  counts.entity = (await prisma.entity.deleteMany({ where: scope })).count;

  const packets = await prisma.memoryPacket.findMany({ where: scope, select: { id: true } });
  const ids = packets.map((p) => p.id);
  if (ids.length > 0) {
    await prisma.embedding.deleteMany({ where: { packet_id: { in: ids } } });
    await prisma.signal.deleteMany({ where: { packet_id: { in: ids } } });
    await prisma.activityStream.deleteMany({ where: { packet_id: { in: ids } } });
    await prisma.packetRetryQueue.deleteMany({ where: { packet_id: { in: ids } } });
  }
  counts.memory_packet = (await prisma.memoryPacket.deleteMany({ where: scope })).count;
  return counts;
}

/** Deletes everything one self-test run wrote, and only that run. Errors are logged, never thrown. */
export async function clearAuditScope(auditId: string): Promise<void> {
  if (!auditId.startsWith(AUDIT_PREFIX)) return;
  try {
    await deleteAuditRows(auditOne(auditId));
  } catch (err: any) {
    console.error('[AUDIT] scope cleanup failed:', err?.message ?? err);
  }
}
