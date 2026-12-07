import { postgres as prisma } from '@/lib/db/postgres';
import { WindowType } from '../memory/types';

export interface DetectedPattern {
  type: string;
  confidence: number;
  consistency_score: number;
  metadata: Record<string, any>;
}

type SignalLike = { timestamp: Date | string; type?: string; source?: string };

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const MIN_PATTERN_SIGNALS = 10;
/** A peak hour must hold at least this share of packets (uniform over 24 hours is about 4%). */
export const PEAK_MIN_SHARE = 0.15;

/** Sources that are test fixtures, not the owner's life. Excluded from every pattern (R7, R13). */
const TEST_SOURCE_PATTERN = /test|rag_race/i;

export function isTestSource(source: string | null | undefined): boolean {
  return Boolean(source) && TEST_SOURCE_PATTERN.test(String(source));
}

/**
 * Start of a pattern window. "all" really is all time (R7: it used to start on today's date in 2020).
 */
export function windowStart(windowType: WindowType | string, now: Date = new Date()): Date {
  if (windowType === '7d') return new Date(now.getTime() - 7 * 86_400_000);
  if (windowType === '30d') return new Date(now.getTime() - 30 * 86_400_000);
  return new Date(0);
}

/**
 * R7: each packet counts once, through its primary signal (the first kept one), and test-named
 * sources are dropped. Rows without a primary flag are dropped rather than counted several times.
 */
export function countablePackets<T extends { source?: string | null; metadata?: any }>(signals: T[]): T[] {
  return signals.filter((s) => !isTestSource(s.source) && (s.metadata as any)?.is_primary === true);
}

function topEntry(counts: Record<string, number>): [string, number] | null {
  // Deterministic: highest count, ties broken alphabetically.
  const entries = Object.entries(counts).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return entries[0] ?? null;
}

/**
 * Pure pattern detection over a window of signals (UTC-based, deterministic).
 * Emits peak_activity_time, weekday_rhythm, source_concentration and
 * dominant_signal_type when each clears its own dispersion/support threshold.
 * Callers pass one row per packet (see countablePackets).
 */
export function computePatterns(signals: SignalLike[]): DetectedPattern[] {
  const total = signals.length;
  if (total < MIN_PATTERN_SIGNALS) return [];
  const out: DetectedPattern[] = [];

  // Peak activity hour (needs >=3 distinct hours and a top hour holding a real share).
  const hourCounts: Record<string, number> = {};
  signals.forEach((s) => {
    const h = String(new Date(s.timestamp).getUTCHours());
    hourCounts[h] = (hourCounts[h] || 0) + 1;
  });
  const hourKeys = Object.keys(hourCounts);
  if (hourKeys.length >= 3) {
    const peak = topEntry(hourCounts)!;
    const share = peak[1] / total;
    if (share >= PEAK_MIN_SHARE) {
      out.push({
        type: 'peak_activity_time',
        confidence: 0.8,
        consistency_score: Math.min(1.0, hourKeys.length / 12),
        metadata: { hour: Number(peak[0]), count: peak[1], share, timezone: 'UTC' },
      });
    }
  }

  // Weekday rhythm: a weekday carrying clearly more than the uniform 1/7 share.
  const dayCounts: Record<string, number> = {};
  signals.forEach((s) => {
    const d = String(new Date(s.timestamp).getUTCDay());
    dayCounts[d] = (dayCounts[d] || 0) + 1;
  });
  const dayKeys = Object.keys(dayCounts);
  if (dayKeys.length >= 2) {
    const peak = topEntry(dayCounts)!;
    const share = peak[1] / total;
    if (share >= 0.25) {
      out.push({
        type: 'weekday_rhythm',
        confidence: Math.min(0.9, 0.5 + share / 2),
        consistency_score: Math.min(1.0, dayKeys.length / 7),
        metadata: { weekday: Number(peak[0]), weekday_name: WEEKDAYS[Number(peak[0])], count: peak[1], share, timezone: 'UTC' },
      });
    }
  }

  // Source concentration: one source dominating the stream.
  const sourceCounts: Record<string, number> = {};
  signals.forEach((s) => {
    if (s.source) sourceCounts[s.source] = (sourceCounts[s.source] || 0) + 1;
  });
  const topSource = topEntry(sourceCounts);
  if (topSource && Object.keys(sourceCounts).length >= 2) {
    const share = topSource[1] / total;
    if (share >= 0.5) {
      out.push({
        type: 'source_concentration',
        confidence: Math.min(0.95, 0.5 + share / 2),
        consistency_score: share,
        metadata: { source: topSource[0], count: topSource[1], share, distinct_sources: Object.keys(sourceCounts).length },
      });
    }
  }

  // Dominant signal type.
  const typeCounts: Record<string, number> = {};
  signals.forEach((s) => {
    if (s.type) typeCounts[s.type] = (typeCounts[s.type] || 0) + 1;
  });
  const topType = topEntry(typeCounts);
  if (topType && Object.keys(typeCounts).length >= 2) {
    const share = topType[1] / total;
    if (share >= 0.4) {
      out.push({
        type: 'dominant_signal_type',
        confidence: Math.min(0.9, 0.5 + share / 2),
        consistency_score: share,
        metadata: { signal_type: topType[0], count: topType[1], share, distinct_types: Object.keys(typeCounts).length },
      });
    }
  }

  return out;
}

const pct = (n: number) => `${Math.round(n * 100)}%`;
const windowLabel = (w: string) => (w === '7d' ? 'the last 7 days' : w === '30d' ? 'the last 30 days' : 'all time');
const hourLabel = (h: number) => `${String(h).padStart(2, '0')}:00 UTC`;

export interface PatternInsight {
  type: string;
  window_type: string;
  text: string;
  confidence: number;
}

/**
 * Rule-based, purely descriptive sentence for a detected pattern (L2: no advice, no LLM).
 * Counts are over packets (one primary signal each), not over raw signal rows.
 */
export function describePattern(p: { type: string; window_type: string; confidence: number; signal_count: number; metadata: any }): PatternInsight | null {
  const m = p.metadata || {};
  const w = windowLabel(p.window_type);
  let text: string | null = null;
  switch (p.type) {
    case 'peak_activity_time':
      text = `Activity peaks around ${hourLabel(Number(m.hour))} over ${w} (${m.count} of ${p.signal_count} packets).`;
      break;
    case 'weekday_rhythm':
      text = `${m.weekday_name || 'One weekday'} is the busiest day over ${w}, carrying ${pct(Number(m.share) || 0)} of packets.`;
      break;
    case 'source_concentration':
      text = `${pct(Number(m.share) || 0)} of packets over ${w} come from ${m.source} (${m.distinct_sources} sources in total).`;
      break;
    case 'dominant_signal_type':
      text = `${String(m.signal_type).replace(/_/g, ' ')} makes up ${pct(Number(m.share) || 0)} of packets over ${w}.`;
      break;
  }
  return text ? { type: p.type, window_type: p.window_type, text, confidence: p.confidence } : null;
}

/** Builds insights from patterns, narrower windows first, then by confidence. Pure. */
export function buildPatternInsights(
  patterns: Array<{ type: string; window_type: string; confidence: number; signal_count: number; metadata: any }>,
): PatternInsight[] {
  const order: Record<string, number> = { '7d': 0, '30d': 1, all: 2 };
  return patterns
    .map(describePattern)
    .filter((i): i is PatternInsight => i !== null)
    .sort(
      (a, b) =>
        (order[a.window_type] ?? 9) - (order[b.window_type] ?? 9) ||
        b.confidence - a.confidence ||
        a.type.localeCompare(b.type),
    );
}

/** One entry the brain (or any reader) can use as-is. Shape is stable; the brain wiring is Module 5's. */
export interface PatternBriefItem {
  type: string;
  window_type: string;
  text: string;
  confidence: number;
  signal_count: number;
}

/**
 * R11 (data side): the strongest pattern sentences for one window, most confident first.
 * Pure, so it can be tested and reused by a reader without a database.
 */
export function patternBriefing(
  patterns: Array<{ type: string; window_type: string; confidence: number; signal_count: number; metadata: any }>,
  opts: { window?: WindowType | string; limit?: number } = {},
): PatternBriefItem[] {
  const window = opts.window ?? '7d';
  const limit = Math.max(0, opts.limit ?? 3);
  return patterns
    .filter((p) => p.window_type === window)
    .map((p) => ({ p, insight: describePattern(p) }))
    .filter((x): x is { p: (typeof patterns)[number]; insight: PatternInsight } => x.insight !== null)
    .sort((a, b) => b.p.confidence - a.p.confidence || a.p.type.localeCompare(b.p.type))
    .slice(0, limit)
    .map(({ p, insight }) => ({
      type: p.type,
      window_type: p.window_type,
      text: insight.text,
      confidence: p.confidence,
      signal_count: p.signal_count,
    }));
}

/** Reads stored patterns for the brain or a screen. Read-only. */
export async function loadPatternBriefing(testRunId = 'PROD', window: WindowType | string = '7d', limit = 3): Promise<PatternBriefItem[]> {
  const rows = await prisma.pattern.findMany({
    where: { test_run_id: testRunId, window_type: String(window), processing_state: 'complete' },
    orderBy: { last_detected: 'desc' },
  });
  return patternBriefing(
    rows.map((r) => ({ type: r.type, window_type: r.window_type, confidence: r.confidence, signal_count: r.signal_count, metadata: r.metadata as any })),
    { window, limit },
  );
}

/**
 * Relative strength of one signal: absolute intensity × weight × time decay, over the 30-day baseline,
 * clamped to 0.05..1. Pure; used by the scoring pass and by tests.
 */
export function relativeStrength(
  signal: { intensity_absolute: number; timestamp: Date | string; metadata: any },
  baseline: number,
  now: Date = new Date(),
): { relative: number; decay: number } {
  const daysSince = (now.getTime() - new Date(signal.timestamp).getTime()) / (1000 * 60 * 60 * 24);
  const decay = Math.max(0.1, 1 - daysSince / 30);
  const baseWeight = (signal.metadata as any)?.signal_weight || 1.0;
  const relative = Math.max(0.05, Math.min(1.0, (signal.intensity_absolute * baseWeight * decay) / baseline));
  return { relative, decay };
}

export class IntelligenceEngine {
  /**
   * Recalculates relative intensity for signals based on a 30-day baseline.
   * Also applies time-based decay to signal weights.
   */
  static async scoringEngine(testRunId: string = 'PROD', deadline: number = Infinity) {
    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

    // 1. Calculate Baseline (Average Intensity) scoped by test_run_id
    const stats = await prisma.signal.aggregate({
      where: { 
        timestamp: { gte: thirtyDaysAgo },
        test_run_id: testRunId
      },
      _avg: { intensity_absolute: true }
    });
    
    const baseline = Math.max(0.3, stats._avg.intensity_absolute || 0.5);
    const recentSignals = await prisma.signal.findMany({ 
      where: { 
        timestamp: { gte: thirtyDaysAgo },
        test_run_id: testRunId
      } 
    });

    const now = new Date();

    // Only rewrite rows whose score actually moved, in small parallel batches, and stop
    // cooperatively at the deadline (withDeadline can reject the caller but cannot cancel this loop).
    const updates: Array<{ id: string; relative: number; decay: number; metadata: any }> = [];
    for (const signal of recentSignals) {
      const { relative, decay } = relativeStrength(signal, baseline, now);
      if (Math.abs((signal.intensity_relative ?? 0) - relative) < 0.005) continue;
      updates.push({ id: signal.id, relative, decay, metadata: signal.metadata });
    }

    const BATCH = 25;
    for (let i = 0; i < updates.length; i += BATCH) {
      if (deadline - Date.now() < 1_500) break;
      await Promise.all(
        updates.slice(i, i + BATCH).map((u) =>
          prisma.signal.update({
            where: { id: u.id },
            data: {
              intensity_relative: u.relative,
              metadata: { ...(u.metadata as any), decay_factor: u.decay, last_scored: now.toISOString() },
            },
          }),
        ),
      );
    }
  }

  /**
   * Detects behavioural trends (patterns) across 7d, 30d, and all-time windows.
   * Pure detection lives in computePatterns(); this persists one row per
   * (type, window, test_run_id) with a descriptive insight attached.
   */
  static async detectPatterns(testRunId: string = 'PROD') {
    const windows: WindowType[] = ['7d', '30d', 'all'];
    const now = new Date();

    for (const windowType of windows) {
      const rows = await prisma.signal.findMany({
        where: { timestamp: { gte: windowStart(windowType, now) }, test_run_id: testRunId },
        select: { timestamp: true, type: true, source: true, metadata: true },
      });
      // R7: one row per packet (its primary signal), test-named sources excluded.
      const signals = countablePackets(rows as Array<{ timestamp: Date; type: string; source: string; metadata: any }>);

      const detected = computePatterns(signals);
      for (const p of detected) {
        const insight = describePattern({
          type: p.type,
          window_type: windowType,
          confidence: p.confidence,
          signal_count: signals.length,
          metadata: p.metadata,
        });
        // No unique key on (type, window_type, test_run_id), so a concurrent run can leave
        // duplicates; keep the newest and delete the rest (self-heals on the next run).
        const existingRows = await prisma.pattern.findMany({
          where: { type: p.type, window_type: windowType, test_run_id: testRunId },
          orderBy: { last_detected: 'desc' },
        });
        const existing = existingRows[0];
        if (existingRows.length > 1) {
          await prisma.pattern.deleteMany({ where: { id: { in: existingRows.slice(1).map((r) => r.id) } } });
        }
        const data = {
          type: p.type,
          window_type: windowType,
          confidence: p.confidence,
          signal_count: signals.length,
          consistency_score: p.consistency_score,
          last_detected: now,
          test_run_id: testRunId,
          metadata: { ...p.metadata, insight: insight?.text ?? null },
        };
        if (existing) {
          await prisma.pattern.update({ where: { id: existing.id }, data });
        } else {
          await prisma.pattern.create({ data });
        }
      }

      // Drop patterns of this window that are no longer detected, so stale rows are not served as current.
      await prisma.pattern.deleteMany({
        where: {
          window_type: windowType,
          test_run_id: testRunId,
          type: { notIn: detected.map((d) => d.type) },
        },
      });
    }
  }

  /**
   * Generates descriptive pattern insights from the stored patterns.
   * L2 Standard: Descriptive only, no prescriptive actions; rule-based, no LLM.
   */
  static async generatePatternInsights(testRunId: string = 'PROD'): Promise<PatternInsight[]> {
    const patterns = await prisma.pattern.findMany({ where: { test_run_id: testRunId } });
    return buildPatternInsights(
      patterns.map((p) => ({
        type: p.type,
        window_type: p.window_type,
        confidence: p.confidence,
        signal_count: p.signal_count,
        metadata: p.metadata as any,
      })),
    );
  }
}
