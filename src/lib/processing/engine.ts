import { postgres as prisma } from '@/lib/db/postgres';
import { extractSignals } from './signals';
import { applySignalImportance } from './signal-importance';
import { MemoryPacket } from '../memory/types';
import { IDENTITY_CONFIG } from '@/config/identity';
import { scheduleCognitiveRun } from '@/lib/cognitive/signal-trigger';

/** The AI check needs at least this much time left in the pass to be worth starting. */
const MIN_AI_WINDOW_MS = 3_000;
/** Leave this much headroom under the deadline for the write that follows. */
const WRITE_RESERVE_MS = 1_500;
const MAX_AI_TIMEOUT_MS = 20_000;

type SignalRow = Awaited<ReturnType<typeof extractSignals>>[number];
type WriteClient = Pick<typeof prisma, 'signal' | 'activityStream'>;

export interface PersistInput {
  packetId: string;
  testRunId: string;
  signals: SignalRow[];
  source: string;
  eventTime: Date | string;
}

/**
 * R10: the whole write for one packet. Pass a transactional client so the delete of the old rows,
 * the signal rows and the activity rows commit together or not at all.
 */
export async function persistPacketSignals(client: WriteClient, input: PersistInput): Promise<number> {
  const { packetId, testRunId, signals, source, eventTime } = input;
  await client.signal.deleteMany({ where: { packet_id: packetId, test_run_id: testRunId } });
  await client.activityStream.deleteMany({ where: { packet_id: packetId, test_run_id: testRunId } });

  if (signals.length === 0) {
    // Neutral activity if no signals extracted
    await client.activityStream.create({
      data: {
        packet_id: packetId,
        activity_type: 'neutral',
        timestamp: new Date(eventTime as any),
        intensity: 0.1,
        source,
        test_run_id: testRunId,
        metadata: { note: 'NEUTRAL_ACTIVITY: No high-confidence signals extracted.' },
      },
    });
    return 0;
  }

  await client.signal.createMany({
    data: signals.map((s) => ({
      ...s,
      timestamp: new Date(s.timestamp),
      test_run_id: testRunId,
      processing_state: 'complete',
    })) as any,
  });

  await client.activityStream.createMany({
    data: signals.map((s) => ({
      packet_id: packetId,
      activity_type: s.type,
      timestamp: new Date(s.timestamp),
      intensity: s.intensity_absolute,
      source,
      test_run_id: testRunId,
      metadata: { ...s.metadata, category: s.category, confidence: s.confidence },
    })) as any,
  });
  return signals.length;
}

function isUniqueViolation(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: string }).code === 'P2002';
}

export class ProcessingEngine {
  /**
   * Pure Processor: Transforms a MemoryPacket into Signals and Activity entries.
   * Handles strict idempotency by replacing the packet's previous results in one transaction.
   */
  static async processPacket(
    packetId: string,
    options: { testRunId?: string; deadline?: number } = {},
  ): Promise<{ success: boolean; signalCount: number }> {
    const { testRunId = 'PROD', deadline = Infinity } = options;
    try {
      // 1. Fetch Packet
      const packet = await prisma.memoryPacket.findFirst({
        where: { id: packetId, test_run_id: testRunId }
      });
      if (!packet || packet.status !== 'active') {
        return { success: false, signalCount: 0 };
      }

      // 2. Extract Signals
      let signals = extractSignals(packet as any);

      // 3. Optional AI check (DECIDER_SIGNALS=1), capped to the time left in the pass.
      // It runs before the write so the transaction stays short.
      if (process.env.DECIDER_SIGNALS === '1') {
        const remainingMs = deadline - Date.now();
        if (remainingMs >= MIN_AI_WINDOW_MS) {
          const content = typeof packet.content === 'string' ? packet.content : JSON.stringify(packet.content);
          const timeoutMs = Math.min(MAX_AI_TIMEOUT_MS, remainingMs - WRITE_RESERVE_MS);
          signals = await applySignalImportance(content, signals, { timeoutMs });
        }
      }

      // 4. Persistence: one transaction per packet (R10).
      try {
        await prisma.$transaction(
          (tx) =>
            persistPacketSignals(tx, {
              packetId,
              testRunId,
              signals,
              source: packet.source,
              eventTime: packet.event_time as any,
            }),
          { timeout: 15_000 },
        );
      } catch (err) {
        // A concurrent run already wrote the same rows (the signal hash is unique per packet, rule and run).
        if (!isUniqueViolation(err)) throw err;
        return { success: true, signalCount: signals.length };
      }

      // Signal-spike trigger (opt-in via COGNITIVE_SIGNAL_TRIGGER=1). Scheduled with waitUntil so the
      // brain run never blocks L2 processing; deduped and capped inside, and never throws.
      if (signals.length > 0) {
        scheduleCognitiveRun({ userId: IDENTITY_CONFIG.DEFAULT_USER_ID, signals, testRunId });
      }

      return { success: true, signalCount: signals.length };
    } catch (err: any) {
      console.error('[ProcessingEngine] Core failure for %s:', String(packetId), err);
      throw err; // Let scheduler handle status update
    }
  }
}
