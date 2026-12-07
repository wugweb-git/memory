/**
 * Real delete for a memory packet (M2 R4). A packet owns rows in other tables that
 * have no foreign key, so deleting only the packet row used to leave vectors, signals
 * and activity behind. This removes every child row and the packet in one transaction,
 * then sweeps any orphans left by earlier deletes.
 */

export interface PacketDeleteClient {
  embedding: { deleteMany: (args: any) => Promise<{ count: number }> };
  signal: { deleteMany: (args: any) => Promise<{ count: number }> };
  activityStream: { deleteMany: (args: any) => Promise<{ count: number }> };
  packetRetryQueue: { deleteMany: (args: any) => Promise<{ count: number }> };
  document: { deleteMany: (args: any) => Promise<{ count: number }> };
  semanticObject: { deleteMany: (args: any) => Promise<{ count: number }> };
  memoryPacket: { deleteMany: (args: any) => Promise<{ count: number }> };
  $transaction: <T>(fn: (tx: any) => Promise<T>) => Promise<T>;
  $executeRaw: (strings: TemplateStringsArray, ...values: unknown[]) => Promise<number>;
}

export interface PacketDeleteResult {
  deleted: boolean;
  removed: Record<string, number>;
}

/** Delete a packet and every row keyed to it. Children go first; the packet row goes last. */
export async function deletePacketCascade(db: PacketDeleteClient, packetId: string): Promise<PacketDeleteResult> {
  return db.$transaction(async (tx) => {
    const where = { packet_id: packetId };
    const removed: Record<string, number> = {};
    removed.embedding = (await tx.embedding.deleteMany({ where })).count;
    removed.signal = (await tx.signal.deleteMany({ where })).count;
    removed.activityStream = (await tx.activityStream.deleteMany({ where })).count;
    removed.packetRetryQueue = (await tx.packetRetryQueue.deleteMany({ where })).count;
    removed.document = (await tx.document.deleteMany({ where })).count;
    removed.semanticObject = (await tx.semanticObject.deleteMany({ where })).count;
    const packet = await tx.memoryPacket.deleteMany({ where: { id: packetId } });
    return { deleted: packet.count > 0, removed };
  });
}

/**
 * Remove child rows whose packet no longer exists. Each statement is a constant
 * tagged template (no interpolated identifiers). Returns the total rows swept.
 */
export async function sweepOrphanedPacketRows(db: PacketDeleteClient): Promise<{ total: number }> {
  const counts = await Promise.all([
    db.$executeRaw`DELETE FROM embeddings WHERE packet_id NOT IN (SELECT id FROM memory_packets)`,
    db.$executeRaw`DELETE FROM signals WHERE packet_id NOT IN (SELECT id FROM memory_packets)`,
    db.$executeRaw`DELETE FROM activity_stream WHERE packet_id NOT IN (SELECT id FROM memory_packets)`,
    db.$executeRaw`DELETE FROM documents WHERE packet_id NOT IN (SELECT id FROM memory_packets)`,
    db.$executeRaw`DELETE FROM packet_retry_queue WHERE packet_id NOT IN (SELECT id FROM memory_packets)`,
    db.$executeRaw`DELETE FROM semantic_objects WHERE packet_id NOT IN (SELECT id FROM memory_packets)`,
  ]);
  return { total: counts.reduce((n, c) => n + (Number(c) || 0), 0) };
}
