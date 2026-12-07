/**
 * One-off repair for intake packets written before the normalisation fix (M1 R1, M2 R3, M1 R3).
 *
 * Per call it handles at most `limit` rows (default 100), in this order:
 *  1. 12-style `accepted` packets: set to `active` and reset their stages to pending.
 *  2. Empty packets (`{"description":""}`): rebuild the content from their buffer item. The old
 *     content is kept in metadata, and the embedding, L2 and L2.5 stages go back to pending.
 *  3. Self-test packets (source `audit` in the PROD scope): remove them with their vectors and signals.
 *  4. Raw buffer items with no `expires_at`: set it to created_at + TTL.
 *
 * Dry run is the default. Nothing is written unless `apply` is true. Nothing is deleted except the
 * self-test packets, and those are only the rows the self-test wrote into PROD.
 */
import { postgres as prismaDefault } from '@/lib/db/postgres';
import { normalize, packetText } from './normalization';
import { intakeRawFor, expiresAtFor } from '../blobLayer';

export const BACKFILL_BATCH_LIMIT = 100;
/** The exact content the pre-fix normaliser wrote for GitHub and feed items. */
export const EMPTY_PACKET_CONTENT = { description: '' } as const;
const OWNER_ID = 'owner';

export interface BackfillCounts {
  accepted_to_active: number;
  empty_packets_rebuilt: number;
  empty_packets_no_source: number;
  selftest_packets_removed: number;
  expiry_backfilled: number;
}

export interface BackfillReport {
  mode: 'dry-run' | 'apply';
  batch_limit: number;
  counts: BackfillCounts;
  /** True when a category filled the batch, so another call will find more work. */
  more: boolean;
}

// Only the calls this module makes. Tests pass a small fake with the same shape.
export type BackfillDb = any;

export async function runIntakeBackfill(opts: {
  apply?: boolean;
  db?: BackfillDb;
  limit?: number;
} = {}): Promise<BackfillReport> {
  const apply = opts.apply === true;
  const db: BackfillDb = opts.db ?? prismaDefault;
  const limit = Math.max(1, Math.min(opts.limit ?? BACKFILL_BATCH_LIMIT, BACKFILL_BATCH_LIMIT));
  const counts: BackfillCounts = {
    accepted_to_active: 0,
    empty_packets_rebuilt: 0,
    empty_packets_no_source: 0,
    selftest_packets_removed: 0,
    expiry_backfilled: 0,
  };
  let more = false;
  let budget = limit;

  // 1. Packets stuck in `accepted` (not a valid status; they never got stages).
  const acceptedTake = budget;
  const accepted: Array<{ id: string }> = await db.memoryPacket.findMany({
    where: { status: 'accepted' },
    take: acceptedTake,
    select: { id: true },
  });
  budget -= accepted.length;
  if (accepted.length === acceptedTake) more = true;
  for (const p of accepted) {
    if (apply) {
      await db.memoryPacket.update({
        where: { id: p.id },
        data: { status: 'active', embedding_status: 'pending', processing_status: 'pending', semantic_status: 'pending' },
      });
    }
    counts.accepted_to_active++;
  }

  // 2. Empty packets, rebuilt from their buffer items.
  // Match the exact `{"description":""}` object. Skipped rows get a `backfill_skipped` key in their
  // content, so they no longer match and later calls move past them. (A `NOT metadata.path = true`
  // filter excluded every row: the missing key compares as NULL, and NOT NULL is still NULL.)
  const emptyTake = budget;
  const empties: Array<{ id: string; content: any; metadata: any; sensitivity: string }> = emptyTake > 0
    ? await db.memoryPacket.findMany({
        where: {
          status: { not: 'rejected' },
          content: { equals: EMPTY_PACKET_CONTENT },
        },
        take: emptyTake,
        select: { id: true, content: true, metadata: true, sensitivity: true },
      })
    : [];
  budget -= empties.length;
  if (empties.length === emptyTake) more = true;

  const blobIds = [...new Set(empties.map((p) => p.metadata?.promoted_from_blob_id).filter(Boolean))] as string[];
  const blobs: any[] = blobIds.length > 0
    ? await db.blobItem.findMany({ where: { id: { in: blobIds } } })
    : [];
  const blobById = new Map(blobs.map((b) => [b.id, b]));

  for (const p of empties) {
    const blob = blobById.get(p.metadata?.promoted_from_blob_id);
    const rebuilt = blob ? normalize(intakeRawFor(blob), OWNER_ID) : null;
    const text = rebuilt ? packetText(rebuilt.content) : '';
    if (!rebuilt || !text || p.sensitivity === 'restricted') {
      counts.empty_packets_no_source++;
      if (apply) {
        await db.memoryPacket.update({
          where: { id: p.id },
          data: { content: { description: '', backfill_skipped: true }, metadata: { ...(p.metadata ?? {}), backfill_skipped: true, backfill_reason: blob ? 'NO_TEXT_IN_BUFFER_ITEM' : 'NO_BUFFER_ITEM' } },
        });
      }
      continue;
    }
    counts.empty_packets_rebuilt++;
    if (apply) {
      await db.memoryPacket.update({
        where: { id: p.id },
        data: {
          content: rebuilt.content,
          is_embeddable: rebuilt.is_embeddable,
          metadata: {
            ...(p.metadata ?? {}),
            backfill: { previous_content: p.content, backfilled_at: new Date().toISOString() },
          },
          embedding_status: 'pending',
          processing_status: 'pending',
          semantic_status: 'pending',
        },
      });
    }
  }

  // 3. Self-test packets that reached production scope.
  const selftestTake = budget;
  const selftest: Array<{ id: string }> = selftestTake > 0
    ? await db.memoryPacket.findMany({
        where: { source: 'audit', test_run_id: 'PROD' },
        take: selftestTake,
        select: { id: true },
      })
    : [];
  budget -= selftest.length;
  if (selftest.length === selftestTake && selftestTake > 0) more = true;
  if (apply && selftest.length > 0) {
    const ids = selftest.map((p) => p.id);
    await db.embedding.deleteMany({ where: { packet_id: { in: ids } } });
    await db.signal.deleteMany({ where: { packet_id: { in: ids } } });
    await db.activityStream.deleteMany({ where: { packet_id: { in: ids } } });
    await db.packetRetryQueue.deleteMany({ where: { packet_id: { in: ids } } });
    await db.memoryPacket.deleteMany({ where: { id: { in: ids } } });
  }
  counts.selftest_packets_removed = selftest.length;

  // 4. Raw buffer items with no expiry date.
  const expiryTake = budget;
  const noExpiry: Array<{ id: string; created_at: Date }> = expiryTake > 0
    ? await db.blobItem.findMany({ where: { expires_at: null }, take: expiryTake, select: { id: true, created_at: true } })
    : [];
  if (noExpiry.length === expiryTake && expiryTake > 0) more = true;
  for (const b of noExpiry) {
    if (apply) {
      await db.blobItem.update({ where: { id: b.id }, data: { expires_at: expiresAtFor(new Date(b.created_at)) } });
    }
    counts.expiry_backfilled++;
  }

  return { mode: apply ? 'apply' : 'dry-run', batch_limit: limit, counts, more };
}
