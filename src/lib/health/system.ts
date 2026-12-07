import { postgres as prisma } from '@/lib/db/postgres';
import { integrationsFromSources } from '@/lib/integrations/from-sources';
import { loadMemoryStats } from '@/lib/stats/memory-stats';
import { getBlobStats } from '@/lib/blobLayer';
import { TRACKED_JOBS, summarizeJobRuns } from '@/lib/health/jobs-last-run';
import { FALLBACK_WINDOW_DAYS, isSelfTestSource, l3FromLastDecide, layerHealth, semanticFallbackRule } from '@/lib/health/layers';
import { STALE_LOCK_MS } from '@/lib/memory/stage-retry';

export async function buildSystemHealth(now = new Date()) {
  const fallbackSince = new Date(now.getTime() - FALLBACK_WINDOW_DAYS * 24 * 60 * 60 * 1000);
  const staleCutoff = new Date(now.getTime() - STALE_LOCK_MS);
  const [
    memoryStats,
    terminalFailures,
    activeLocks,
    staleLocks,
    semanticFallbacks,
    semanticWindowTotal,
    semanticWindowFallbacks,
    l2Stuck,
    l2Failed,
    blob,
    entityIsolation,
    systemSettings,
    sources,
    jobRuns,
  ] = await Promise.all([
    loadMemoryStats(),
    prisma.memoryPacket.count({ where: { attempt_count: { gte: 3 } } }),
    prisma.memoryPacket.count({ where: { processing_lock: true } }),
    prisma.memoryPacket.count({
      where: {
        processing_lock: true,
        locked_at: { lt: staleCutoff },
      },
    }),
    // All-time count. Shown for information only: it never goes down, so it no longer drives the status.
    prisma.semanticObject.count({ where: { fallback: true } }),
    prisma.semanticObject.count({ where: { timestamp: { gte: fallbackSince } } }),
    prisma.semanticObject.count({ where: { timestamp: { gte: fallbackSince }, fallback: true } }),
    prisma.memoryPacket.count({ where: { processing_status: 'processing', locked_at: { lt: staleCutoff } } }),
    prisma.memoryPacket.count({ where: { processing_status: 'failed' } }),
    // A failed buffer read must not break the health payload: L0 then reports the gap.
    getBlobStats().catch(() => null),
    prisma.entity.groupBy({
      by: ['processing_state'],
      _count: true,
    }),
    prisma.systemSettings.findFirst(),
    prisma.source.findMany(),
    // Latest run per scheduled job (one query per job: cheap, uses the eventType+createdAt index).
    // A failed lookup must not break the health payload.
    Promise.all(
      TRACKED_JOBS.map((j) =>
        prisma.executionAuditLog
          .findFirst({ where: { eventType: j.eventType }, orderBy: { createdAt: 'desc' }, select: { eventType: true, status: true, createdAt: true } })
          .catch(() => null),
      ),
    ),
  ]);

  // Self-test connectors are not real sources, so they are left out of integrations and of L0's sync time.
  const realSources = sources.filter((s) => !isSelfTestSource(s.name));
  // Connectors record their sync time in scheduler_state (`connector:<id>` -> lastSyncAt), not in
  // `sources.last_sync`, so read both and take the latest.
  const connectorRows = await prisma.schedulerState
    .findMany({ where: { key: { startsWith: 'connector:' } }, select: { value: true } })
    .catch(() => [] as Array<{ value: unknown }>);
  const syncTimes: Date[] = [
    ...realSources.map((s) => s.last_sync).filter((d): d is Date => d instanceof Date),
    ...connectorRows
      .map((r) => (r.value as { lastSyncAt?: string | null } | null)?.lastSyncAt)
      .filter((v): v is string => typeof v === 'string')
      .map((v) => new Date(v))
      .filter((d) => !Number.isNaN(d.getTime())),
  ];
  const lastSourceSync = syncTimes.reduce<Date | null>((latest, d) => (!latest || d > latest ? d : latest), null);
  // Only Decide writes decision logs, so the newest row is the last Decide run (M5 R13).
  const lastDecide = await prisma.decisionLog
    .findFirst({ orderBy: { createdAt: 'desc' }, select: { createdAt: true } })
    .catch(() => null);

  const totalPackets = memoryStats.total;
  const failedJobs = memoryStats.processing_failed;
  const processingStats = memoryStats.processing_distribution;
  let status: 'LOCKED' | 'DEGRADED' | 'BROKEN' = 'LOCKED';
  const failRate = totalPackets > 0 ? failedJobs / totalPackets : 0;
  const embeddedCount = memoryStats.embedded;
  const syncDensityPct = totalPackets > 0 ? Math.round((embeddedCount / totalPackets) * 100) : 0;
  const logicStabilityPct = Math.round((1 - failRate) * 100);
  const lockPressure = activeLocks > 5 ? 'high' : 'normal';
  const fallback = semanticFallbackRule(semanticWindowFallbacks, semanticWindowTotal);

  if (failRate > 0.1 || terminalFailures > 5 || staleLocks > 2) {
    status = 'BROKEN';
  } else if (failRate > 0.02 || activeLocks > 10 || fallback.degraded) {
    status = 'DEGRADED';
  }

  const settingsValue = (systemSettings?.value as Record<string, unknown>) || {};
  if (settingsValue.system_status === 'maintenance') status = 'BROKEN';

  const ingestionLayers = layerHealth({
    now,
    bufferUsagePercent: blob ? blob.usage_percent : null,
    lastSourceSync,
    memory: {
      total: memoryStats.total,
      embedded: memoryStats.embedded,
      not_embeddable: memoryStats.not_embeddable,
      backlog: memoryStats.backlog,
      failed: memoryStats.failed,
    },
    l2: { stuck: l2Stuck, failed: l2Failed },
  });
  const layers = { ...ingestionLayers, L3: l3FromLastDecide(lastDecide?.createdAt ?? null, now) };

  return {
    status,
    core_integrity: status === 'LOCKED' ? 'PASSED' : 'VERIFY',
    /** Per-layer status and reason. Each layer is judged on its own data. */
    layers,
    metrics: {
      total_memory_packets: totalPackets,
      terminal_failures: terminalFailures,
      failed_jobs: failedJobs,
      active_locks: activeLocks,
      stale_locks: staleLocks,
      semantic_fallbacks: semanticFallbacks,
      semantic_fallbacks_7d: semanticWindowFallbacks,
      semantic_objects_7d: semanticWindowTotal,
      semantic_fallback_share_7d: fallback.share,
      processing_distribution: processingStats,
      memory_stats: memoryStats,
      entity_isolation_state: entityIsolation,
      lock_pressure: lockPressure,
      fail_rate: Number(failRate.toFixed(4)),
      sync_density_pct: syncDensityPct,
      logic_stability_pct: logicStabilityPct,
    },
    integrations: integrationsFromSources(realSources),
    jobs_last_run: summarizeJobRuns(jobRuns.filter((r): r is NonNullable<typeof r> => r !== null)),
    governance: {
      semantic_enabled: settingsValue.semantic_enabled ?? true,
      rag_enabled: settingsValue.rag_enabled ?? true,
      version: 'v1.1.0-hardened-distributed',
    },
    timestamp: now.toISOString(),
  };
}
