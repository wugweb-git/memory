'use client';

import React, { useEffect, useState } from 'react';
import { Card, Skeleton } from '@/components/ui/primitives';

/* Owner view of layer 2 (signals and patterns). Reads three existing endpoints; no new API. */

interface PatternRow {
  type: string;
  window_type: string;
  confidence: number;
  signal_count: number;
  last_detected: string;
  metadata: { insight?: string | null } | null;
}

interface SignalRow {
  type: string;
  timestamp: string;
  packet_id: string;
  metadata: { is_primary?: boolean } | null;
}

interface ProcessingDistribution {
  processing_distribution?: Array<{ processing_status: string; _count: number | { _all: number } }>;
}

/** /api/memory/stats wraps the shared stats under memory_stats. */
interface StatsResponse {
  memory_stats?: ProcessingDistribution;
}

interface Loaded {
  stats: Record<string, number> | null;
  patterns: PatternRow[] | null;
  signals: SignalRow[] | null;
  lastRefresh: string | null;
}

const WEEK_MS = 7 * 86_400_000;

/** Packets per processing status, from the memory stats distribution. */
export function processingCounts(stats: ProcessingDistribution | null | undefined): Record<string, number> {
  const out: Record<string, number> = {};
  for (const row of stats?.processing_distribution ?? []) {
    const n = typeof row._count === 'number' ? row._count : Number(row._count?._all ?? 0);
    out[row.processing_status] = (out[row.processing_status] ?? 0) + n;
  }
  return out;
}

/** Share of this week's packets by primary signal type, from the newest signals. */
export function weeklyTypeShares(signals: SignalRow[], now: number): Array<{ type: string; count: number; share: number }> {
  const primary = signals.filter((s) => s.metadata?.is_primary === true && now - new Date(s.timestamp).getTime() <= WEEK_MS);
  const counts = new Map<string, number>();
  for (const s of primary) counts.set(s.type, (counts.get(s.type) ?? 0) + 1);
  const total = primary.length;
  return [...counts.entries()]
    .map(([type, count]) => ({ type, count, share: total ? count / total : 0 }))
    .sort((a, b) => b.count - a.count || a.type.localeCompare(b.type))
    .slice(0, 4);
}

async function getJson<T>(url: string): Promise<T | null> {
  try {
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

export function SignalsBlock() {
  const [loaded, setLoaded] = useState<Loaded | null>(null);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      getJson<StatsResponse>('/api/memory/stats'),
      getJson<{ patterns: PatternRow[]; last_refresh: string | null }>('/api/processing/intelligence'),
      getJson<SignalRow[]>('/api/processing/signals'),
    ]).then(([stats, intel, signals]) => {
      if (cancelled) return;
      setLoaded({
        stats: stats?.memory_stats ? processingCounts(stats.memory_stats) : null,
        patterns: intel?.patterns ?? null,
        signals: Array.isArray(signals) ? signals : null,
        lastRefresh: intel?.last_refresh ?? null,
      });
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const headingId = 'console-signals';
  const shares = loaded?.signals ? weeklyTypeShares(loaded.signals, Date.now()) : [];
  const insights = (loaded?.patterns ?? [])
    .filter((p) => p.window_type === '7d' && typeof p.metadata?.insight === 'string')
    .sort((a, b) => b.confidence - a.confidence)
    .slice(0, 3);
  const failed = loaded?.stats?.failed ?? 0;
  const inFlight = loaded?.stats?.processing ?? 0;
  const pending = loaded?.stats?.pending ?? 0;

  return (
    <section aria-labelledby={headingId} className="mb-6">
      <h2 id={headingId} className="mb-3 px-1 text-base font-semibold text-text-primary">Signals and patterns</h2>
      <Card className="space-y-5 p-4">
        {loaded === null ? (
          <div role="status" aria-label="Loading signals and patterns" className="space-y-3"><Skeleton className="h-16" /><Skeleton className="h-16" /></div>
        ) : (
          <>
            <div>
              <h3 className="mb-2 text-sm font-semibold text-text-secondary">Layer 2 status</h3>
              {loaded.stats === null ? (
                <p className="text-sm text-text-tertiary">Status unavailable right now.</p>
              ) : (
                <dl className="grid grid-cols-3 gap-4">
                  <div>
                    <dt className="text-sm text-text-secondary">Waiting</dt>
                    <dd className="text-xl font-semibold tabular-nums text-text-primary">{pending}</dd>
                  </div>
                  <div>
                    <dt className="text-sm text-text-secondary">In progress or stuck</dt>
                    <dd className="text-xl font-semibold tabular-nums text-text-primary">{inFlight}</dd>
                  </div>
                  <div>
                    <dt className="text-sm text-text-secondary">Failed</dt>
                    <dd className={`text-xl font-semibold tabular-nums ${failed > 0 ? 'text-danger' : 'text-text-primary'}`}>{failed}</dd>
                  </div>
                </dl>
              )}
            </div>

            <div>
              <h3 className="mb-2 text-sm font-semibold text-text-secondary">Primary signal types this week</h3>
              {loaded.signals === null ? (
                <p className="text-sm text-text-tertiary">Signals unavailable right now.</p>
              ) : shares.length === 0 ? (
                <p className="text-sm text-text-tertiary">No signals from the last 7 days yet.</p>
              ) : (
                <ul aria-label="Primary signal types this week" className="space-y-1">
                  {shares.map((s) => (
                    <li key={s.type} className="flex items-center justify-between text-sm">
                      <span className="text-text-primary">{s.type.replace(/_/g, ' ')}</span>
                      <span className="font-mono text-text-tertiary">{s.count} packets, {Math.round(s.share * 100)}%</span>
                    </li>
                  ))}
                </ul>
              )}
              <p className="mt-2 text-xs text-text-tertiary">Counted from the 50 newest signals.</p>
            </div>

            <div>
              <h3 className="mb-2 text-sm font-semibold text-text-secondary">Patterns, last 7 days</h3>
              {loaded.patterns === null ? (
                <p className="text-sm text-text-tertiary">Patterns unavailable right now.</p>
              ) : insights.length === 0 ? (
                <p className="text-sm text-text-tertiary">No pattern yet. One needs at least 10 packets in the window.</p>
              ) : (
                <ul aria-label="Pattern sentences, last 7 days" className="list-disc space-y-1 pl-5 text-sm text-text-primary">
                  {insights.map((p) => (
                    <li key={p.type}>{p.metadata?.insight}</li>
                  ))}
                </ul>
              )}
              {loaded.lastRefresh && (
                <p className="mt-2 text-xs text-text-tertiary">
                  Last pattern refresh: {new Date(loaded.lastRefresh).toLocaleString()}
                </p>
              )}
            </div>
          </>
        )}
      </Card>
    </section>
  );
}
