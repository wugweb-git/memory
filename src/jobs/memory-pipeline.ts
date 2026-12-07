/**
 * L1 (embedding) / L2 (processing) / L2.5 (semantic) pipeline — HTTP-triggered.
 *
 * This replaces the old `src/lib/memory/scheduler.ts`, which used `node-cron`
 * (`cron.schedule(...)` at module load). That approach cannot work on Vercel:
 * serverless functions are spun up per-request and frozen/killed right after,
 * so in-process timers never fire. It was also never imported anywhere, so it
 * never ran even once. Confirmed in prod: 34/34 memory packets stuck at
 * `embedding_status: 'pending'` forever, 0 ever embedded or processed.
 *
 * Fix: same batch logic, called from a real route (`/api/jobs/process`) that
 * Vercel Cron (or an external trigger) hits every N minutes.
 *
 * Retries: each stage has its own counter and next-retry time (see
 * src/lib/memory/stage-retry.ts). Error classes decide whether a failure is parked
 * (permanent) or retried later (retryable).
 */
import { postgres as prisma } from '@/lib/db/postgres';
import { processEmbedding } from '@/lib/memory/rag';
import { MAX_EMBED_ATTEMPTS } from '@/lib/memory/embeddings';
import { SettingsController } from '@/lib/memory/settings';
import { IntelligenceEngine } from '@/lib/processing/intelligence';
import { ProcessingEngine } from '@/lib/processing/engine';
import { SemanticEngine } from '@/lib/processing/semantic';
import {
  classifyPipelineError,
  staleStagePlan,
  stageNextRetryAt,
  STAGE_MAX_ATTEMPTS,
  type ErrorClass,
} from '@/lib/memory/stage-retry';

/** The process route allows 60s; keep the whole pass inside 50s and never start work that cannot finish. */
const PIPELINE_BUDGET_MS = 50_000;
const EMBED_MIN_REMAINING_MS = 12_000;
const SEMANTIC_MIN_REMAINING_MS = 25_000;
/** Fallback packets re-read by the model per run, when ingest budget is left (R10). */
const SEMANTIC_UPGRADES_PER_RUN = 3;
const L2_MIN_REMAINING_MS = 5_000;
const INTEL_MIN_REMAINING_MS = 4_000;

/** Rejects when the shared deadline passes so one stuck call cannot hold the whole function. */
function withDeadline<T>(work: Promise<T>, deadline: number, label: string): Promise<T> {
  if (!Number.isFinite(deadline)) return work;
  const ms = Math.max(1_000, deadline - Date.now());
  let timer: ReturnType<typeof setTimeout>;
  const cutoff = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`DEADLINE: ${label} exceeded the pipeline budget`)), ms);
  });
  return Promise.race([work, cutoff]).finally(() => clearTimeout(timer));
}

type Stage = 'embedding' | 'processing' | 'semantic';

/** Field names per stage on memory_packets. */
const STAGE = {
  embedding: { status: 'embedding_status', count: 'embedding_attempt_count', next: 'embedding_next_retry_at', max: MAX_EMBED_ATTEMPTS },
  processing: { status: 'processing_status', count: 'processing_attempt_count', next: 'processing_next_retry_at', max: STAGE_MAX_ATTEMPTS.processing },
  semantic: { status: 'semantic_status', count: 'semantic_attempt_count', next: 'semantic_next_retry_at', max: STAGE_MAX_ATTEMPTS.semantic },
} as const satisfies Record<Stage, { status: string; count: string; next: string; max: number }>;

/**
 * Data for a failed attempt at one stage. Permanent errors and exhausted attempts park the
 * row as `failed`. Retryable errors put it back to `pending` with a back-off.
 */
function stageFailureData(stage: Stage, attemptsSoFar: number, cls: ErrorClass, now: Date): Record<string, unknown> {
  const f = STAGE[stage];
  const attempts = attemptsSoFar + 1;
  const parked = cls.kind === 'permanent' || attempts >= f.max;
  return {
    [f.status]: parked ? 'failed' : 'pending',
    [f.count]: attempts,
    [f.next]: parked ? null : stageNextRetryAt(attempts, now),
    retry_classification: cls.classification,
    last_retried_at: now,
  };
}

/** Resets L2 or L2.5 rows stuck in processing for longer than STALE_LOCK_MS, and records `stale_lock`. */
async function resetStaleStage(stage: 'processing' | 'semantic', now: Date) {
  const plan = staleStagePlan(stage, now);
  const exhausted = await prisma.memoryPacket.updateMany({ where: plan.exhaust.where as any, data: plan.exhaust.data as any });
  const requeued = await prisma.memoryPacket.updateMany({ where: plan.requeue.where as any, data: plan.requeue.data as any });
  return { requeued: requeued.count, failed: exhausted.count };
}

/** Clears processing locks stuck for >10 minutes, and hands back stuck stages. */
export async function clearStaleLocks(now = new Date()) {
  const staleThreshold = new Date(now.getTime() - 10 * 60 * 1000);
  // L2 and L2.5 first: their stuck rows are found by locked_at, which the generic lock clear below nulls.
  const staleProcessing = await resetStaleStage('processing', now);
  const staleSemantic = await resetStaleStage('semantic', now);
  const cleared = await prisma.memoryPacket.updateMany({
    where: { processing_lock: true, locked_at: { lt: staleThreshold } },
    data: { processing_lock: false, locked_at: null },
  });
  // A worker killed mid-embed leaves the packet in `processing`; hand it back to the queue.
  const stuck = await prisma.memoryPacket.updateMany({
    where: { embedding_status: 'processing', last_updated: { lt: staleThreshold } },
    data: { embedding_status: 'pending' },
  });
  return { cleared: cleared.count, resetProcessing: stuck.count, staleProcessing, staleSemantic };
}

/** Packets embedded per run. `EMBED_BATCH_SIZE` overrides; the deadline guard still stops a slow run early. */
export function embedBatchSize(env: NodeJS.ProcessEnv = process.env): number {
  const n = Number.parseInt(env.EMBED_BATCH_SIZE ?? '', 10);
  if (Number.isFinite(n) && n > 0) return Math.min(n, 100);
  return 24;
}

/** L1 — embeds pending memory packets (priority: fresh > backlog, capped batch). */
export async function runEmbeddingWorker(
  batchSize = embedBatchSize(),
  deadline = Infinity,
) {
  const config = await SettingsController.getSettings();
  if (!config.rag_enabled) return { skipped: 'rag_disabled', embedded: 0, failed: 0 };

  const now = new Date();
  const requeued = await requeueStaleFailed(now);

  const targets = await prisma.memoryPacket.findMany({
    where: {
      embedding_status: 'pending',
      status: 'active',
      is_embeddable: true,
      OR: [
        { embedding_attempt_count: 0 },
        { embedding_next_retry_at: { lte: now }, embedding_attempt_count: { lt: MAX_EMBED_ATTEMPTS } },
      ],
    },
    orderBy: [{ priority: 'desc' }, { ingestion_time: 'desc' }, { embedding_attempt_count: 'asc' }],
    take: batchSize,
  });

  let embedded = 0;
  let failed = 0;
  let deferred = 0;
  let stoppedEarly: string | null = null;
  for (const packet of targets) {
    // Stop starting new packets when the function budget is nearly spent; the rest wait for the next run.
    if (deadline - Date.now() < EMBED_MIN_REMAINING_MS) break;
    try {
      await withDeadline(processEmbedding(packet.id), deadline, `embedding ${packet.id}`);
      // processEmbedding records its own failures and does not throw; read the outcome back.
      const after = await prisma.memoryPacket.findUnique({
        where: { id: packet.id },
        select: { embedding_status: true },
      });
      const outcome = embedOutcome(after?.embedding_status);
      if (outcome === 'failed') failed += 1;
      else if (outcome === 'embedded') embedded += 1;
      else {
        // Put back to pending: a transient provider error (rate limit, quota, outage).
        // The next packet would hit the same wall and lose an attempt for nothing, so stop here.
        deferred += 1;
        stoppedEarly = 'provider_unavailable';
        break;
      }
    } catch (err: any) {
      failed += 1;
      await prisma.memoryPacket.update({
        where: { id: packet.id },
        data: stageFailureData('embedding', packet.embedding_attempt_count, classifyPipelineError(err), new Date()) as any,
      });
    }
  }
  return { scanned: targets.length, embedded, failed, deferred, stopped_early: stoppedEarly, requeued };
}

/** How one packet's embed attempt ended, read from its status afterwards. Only `embedded` is searchable. */
export function embedOutcome(status: string | null | undefined): 'embedded' | 'failed' | 'deferred' {
  if (status === 'embedded') return 'embedded';
  if (status === 'failed') return 'failed';
  return 'deferred';
}

/**
 * Packets that exhausted their attempts (e.g. while the embedding provider had no
 * quota) would otherwise stay `failed` forever. Give a few of them a fresh set of
 * attempts at most once per 24h each, so a fixed provider heals old rows without
 * hammering the free-tier cap on genuinely bad packets.
 */
export async function requeueStaleFailed(now: Date, limit = 20): Promise<number> {
  const cutoff = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const stale = await prisma.memoryPacket.findMany({
    where: {
      embedding_status: 'failed',
      status: 'active',
      is_embeddable: true,
      OR: [{ last_retried_at: null }, { last_retried_at: { lt: cutoff } }],
    },
    select: { id: true },
    orderBy: { ingestion_time: 'desc' },
    take: limit,
  });
  if (stale.length === 0) return 0;
  const res = await prisma.memoryPacket.updateMany({
    where: { id: { in: stale.map((p) => p.id) }, embedding_status: 'failed' },
    data: { embedding_status: 'pending', embedding_attempt_count: 0, embedding_next_retry_at: null, last_retried_at: now },
  });
  return res.count;
}

/** L2 — interpretation processing for packets still pending. */
export async function runL2Processing(batchSize = 50, deadline = Infinity) {
  const now = new Date();
  const targets = await prisma.memoryPacket.findMany({
    where: {
      processing_status: 'pending',
      status: 'active',
      OR: [
        { processing_attempt_count: 0 },
        { processing_next_retry_at: { lte: now }, processing_attempt_count: { lt: STAGE.processing.max } },
      ],
    },
    orderBy: [{ priority: 'desc' }, { ingestion_time: 'desc' }],
    take: batchSize,
  });

  let completed = 0;
  let failed = 0;
  for (const packet of targets) {
    if (deadline - Date.now() < L2_MIN_REMAINING_MS) break;
    try {
      await prisma.memoryPacket.update({ where: { id: packet.id }, data: { processing_status: 'processing', locked_at: new Date() } });
      const result = await withDeadline(ProcessingEngine.processPacket(packet.id, { deadline }), deadline, `l2 ${packet.id}`);
      if (result.success) {
        await prisma.memoryPacket.update({
          where: { id: packet.id },
          data: { processing_status: 'complete', processing_attempt_count: 0, processing_next_retry_at: null, retry_classification: null },
        });
        completed += 1;
      } else {
        // An unsuccessful pass must not stay `processing`: it goes back to the queue with a back-off.
        failed += 1;
        const cls: ErrorClass = { kind: 'retryable', classification: 'unsuccessful' };
        await prisma.memoryPacket.update({
          where: { id: packet.id },
          data: stageFailureData('processing', packet.processing_attempt_count, cls, new Date()) as any,
        });
      }
    } catch (err: any) {
      failed += 1;
      await prisma.memoryPacket.update({
        where: { id: packet.id },
        data: stageFailureData('processing', packet.processing_attempt_count, classifyPipelineError(err), new Date()) as any,
      });
    }
  }
  return { scanned: targets.length, completed, failed };
}

/** L2.5 — semantic graph extraction for packets that finished L2. */
/** Injectable for tests. Production calls pass nothing and get the real database, settings and engine. */
export interface L25Deps {
  db?: any;
  settings?: { semantic_enabled: boolean };
  processSemantic?: typeof SemanticEngine.processSemantic;
}

export async function runL25Processing(batchSize = 20, deadline = Infinity, deps: L25Deps = {}) {
  const db: any = deps.db ?? prisma;
  const processSemantic = deps.processSemantic ?? SemanticEngine.processSemantic.bind(SemanticEngine);
  const config = deps.settings ?? await SettingsController.getSettings();
  if (!config.semantic_enabled) return { skipped: 'semantic_disabled', completed: 0, failed: 0 };

  const now = new Date();
  const targets = await db.memoryPacket.findMany({
    where: {
      processing_status: 'complete',
      semantic_status: { in: ['pending', 'failed'] },
      status: 'active',
      OR: [
        { semantic_attempt_count: 0 },
        { semantic_next_retry_at: { lte: now }, semantic_attempt_count: { lt: STAGE.semantic.max } },
      ],
    },
    orderBy: [{ priority: 'desc' }, { ingestion_time: 'desc' }],
    take: batchSize,
  });

  let completed = 0;
  let failed = 0;
  for (const packet of targets) {
    // One semantic pass can use a full LLM chain budget, so only start one with enough time left.
    if (deadline - Date.now() < SEMANTIC_MIN_REMAINING_MS) break;
    try {
      await db.memoryPacket.update({ where: { id: packet.id }, data: { semantic_status: 'processing', locked_at: new Date() } });
      const result = await withDeadline(processSemantic(packet.id, { testRunId: 'PROD' }), deadline, `l25 ${packet.id}`);
      if (result.success === false) {
        // An unsuccessful pass is not a completed one. The row stays pending and waits its back-off.
        failed += 1;
        const attempts = packet.semantic_attempt_count + 1;
        await db.memoryPacket.update({
          where: { id: packet.id },
          data: {
            semantic_status: 'pending',
            semantic_attempt_count: attempts,
            semantic_next_retry_at: stageNextRetryAt(attempts, new Date()),
            retry_classification: 'unsuccessful',
            last_retried_at: new Date(),
          },
        });
        continue;
      }
      if (result.skipped) {
        // An empty packet has nothing to extract. It is recorded as skipped and never retried.
        await db.memoryPacket.update({
          where: { id: packet.id },
          data: { semantic_status: 'skipped', semantic_attempt_count: 0, semantic_next_retry_at: null, retry_classification: result.reason ?? null },
        });
        completed += 1;
        continue;
      }
      await db.memoryPacket.update({
        where: { id: packet.id },
        data: {
          semantic_status: result.fallback ? 'partial' : 'complete',
          semantic_attempt_count: 0,
          semantic_next_retry_at: null,
          // A fallback records why: `llm_unavailable` means the upgrade pass should try again later.
          retry_classification: result.fallback ? (result.reason ?? null) : null,
        },
      });
      completed += 1;
    } catch (err: any) {
      failed += 1;
      await db.memoryPacket.update({
        where: { id: packet.id },
        data: stageFailureData('semantic', packet.semantic_attempt_count, classifyPipelineError(err), new Date()) as any,
      });
    }
  }

  // R10 upgrade: fallback packets are re-read by the model while ingest budget is left. A budget skip
  // or rate limit (`llm_unavailable`) stops the pass; the packet keeps its fallback and waits.
  let upgraded = 0;
  const partials = await db.memoryPacket.findMany({
    where: { processing_status: 'complete', semantic_status: 'partial', status: 'active' },
    orderBy: [{ priority: 'desc' }, { ingestion_time: 'desc' }],
    take: SEMANTIC_UPGRADES_PER_RUN,
  });
  for (const packet of partials) {
    if (deadline - Date.now() < SEMANTIC_MIN_REMAINING_MS) break;
    let result: Awaited<ReturnType<typeof SemanticEngine.processSemantic>> | null = null;
    try {
      result = await withDeadline(
        processSemantic(packet.id, { testRunId: 'PROD', allowFallback: false }),
        deadline,
        `l25-upgrade ${packet.id}`,
      );
    } catch {
      break;
    }
    if (result.success && result.upgraded) {
      await db.memoryPacket.update({
        where: { id: packet.id },
        data: { semantic_status: 'complete', retry_classification: null },
      });
      upgraded += 1;
      continue;
    }
    if (result.reason === 'llm_unavailable') {
      await db.memoryPacket.update({ where: { id: packet.id }, data: { retry_classification: 'llm_unavailable' } });
      break;
    }
  }
  return { scanned: targets.length, completed, failed, upgraded };
}

/**
 * L2 — intelligence refresh: recomputes signal relative-intensity (30-day
 * baseline + time decay) and peak-activity patterns. Both are heuristic, with no
 * LLM calls, so they are cheap; only skipped when the budget is nearly spent.
 */
export async function runL2Intelligence(deadline = Infinity) {
  if (deadline - Date.now() < INTEL_MIN_REMAINING_MS) return { ran: false, skipped: 'deadline' as const };
  try {
    await withDeadline(IntelligenceEngine.scoringEngine('PROD', deadline), deadline, 'l2-intel-scoring');
    if (deadline - Date.now() >= INTEL_MIN_REMAINING_MS) {
      await withDeadline(IntelligenceEngine.detectPatterns('PROD'), deadline, 'l2-intel-patterns');
    }
    let insights = 0;
    if (deadline - Date.now() >= INTEL_MIN_REMAINING_MS) {
      insights = (await withDeadline(IntelligenceEngine.generatePatternInsights('PROD'), deadline, 'l2-intel-insights')).length;
    }
    return { ran: true, insights };
  } catch (err: any) {
    // ran:false + error so the failure is visible in the pipeline result instead of looking successful.
    return { ran: false, error: (err?.message as string | undefined) ?? 'unknown error' };
  }
}

/** Runs the full L1 -> L2 -> L2.5 pass once. Order matters: embedding doesn't
 *  block L2/L2.5 (independent state machines), but running L2 before L2.5 in
 *  the same pass lets a packet flow all the way through in one invocation. */
export async function runMemoryPipeline() {
  const deadline = Date.now() + PIPELINE_BUDGET_MS;
  const locks = await clearStaleLocks();
  const embedding = await runEmbeddingWorker(undefined, deadline);
  const l2 = await runL2Processing(undefined, deadline);
  const intelligence = await runL2Intelligence(deadline);
  const l25 = await runL25Processing(undefined, deadline);
  return { locks, embedding, l2, intelligence, l25, ranAt: new Date().toISOString() };
}
