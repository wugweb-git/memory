/**
 * Layer 4 twin · trait trajectory and the forecast gate (10-DR2). Pure: no database.
 *
 * SERIES   trait_history rows → one reading per UTC day (the last one that day),
 *          so a burst of updates on one day counts once.
 * VELOCITY least-squares slope of value over day number (trait units per day).
 * GATE     a trait's forecast is shown only when ALL hold:
 *            1. readings on at least FORECAST_MIN_DAYS (5) different days;
 *            2. first to last reading spans at least FORECAST_MIN_SPAN_DAYS (14) days;
 *            3. the trait's own evidence is at least "medium" by the shared
 *               standard (voice/confidenceStandard.ts: 3 or more examples).
 *          Otherwise the page says "not enough history yet".
 * LEVEL    the forecast's confidence word comes from the shared standard applied
 *          to the number of reading days. A trait never reaches "high".
 */

import { forecastTraits, DEFAULT_FORECAST_HORIZON_DAYS } from '../twin/forecast';
import { traitConfidenceLevel, type VoiceConfidenceLevel } from './voice/confidenceStandard';

export const FORECAST_MIN_DAYS = 5;
export const FORECAST_MIN_SPAN_DAYS = 14;
export const FORECAST_HORIZON_DAYS = DEFAULT_FORECAST_HORIZON_DAYS;

const DAY_MS = 86_400_000;

export interface HistoryReading {
  traitName: string;
  traitValue: number;
  recordedAt: Date | string;
}

export interface DayPoint {
  /** Whole days since the Unix epoch, UTC. */
  day: number;
  value: number;
}

export type GateReason = 'too_few_days' | 'span_too_short' | 'weak_evidence';

export interface GateResult {
  open: boolean;
  reason: GateReason | null;
  readingDays: number;
  spanDays: number;
}

export interface TraitForecast {
  traitName: string;
  current: number;
  shown: boolean;
  reason: GateReason | null;
  /** Rounded to one decimal; null when the gate is closed. */
  projected: number | null;
  slopePerDay: number | null;
  horizonDays: number;
  readingDays: number;
  spanDays: number;
  level: Exclude<VoiceConfidenceLevel, 'high'>;
}

function dayOf(value: Date | string): number | null {
  const t = (value instanceof Date ? value : new Date(value)).getTime();
  return Number.isFinite(t) ? Math.floor(t / DAY_MS) : null;
}

/** One reading per UTC day: the latest that day. Sorted by day. */
export function dailySeries(rows: HistoryReading[]): DayPoint[] {
  const latest = new Map<number, { at: number; value: number }>();
  for (const r of rows) {
    if (typeof r.traitValue !== 'number' || !Number.isFinite(r.traitValue)) continue;
    const at = (r.recordedAt instanceof Date ? r.recordedAt : new Date(r.recordedAt)).getTime();
    const day = dayOf(r.recordedAt);
    if (day === null) continue;
    const prev = latest.get(day);
    if (!prev || at >= prev.at) latest.set(day, { at, value: r.traitValue });
  }
  return [...latest.entries()].sort((a, b) => a[0] - b[0]).map(([day, v]) => ({ day, value: v.value }));
}

/** Least-squares slope (value per day). Null with fewer than two days. */
export function slopePerDay(points: DayPoint[]): number | null {
  if (points.length < 2) return null;
  const n = points.length;
  const meanX = points.reduce((s, p) => s + p.day, 0) / n;
  const meanY = points.reduce((s, p) => s + p.value, 0) / n;
  let num = 0;
  let den = 0;
  for (const p of points) {
    num += (p.day - meanX) * (p.value - meanY);
    den += (p.day - meanX) ** 2;
  }
  return den === 0 ? null : num / den;
}

/** The minimum-evidence gate. See the header for the three conditions. */
export function forecastGate(input: { points: DayPoint[]; evidenceCount: number }): GateResult {
  const readingDays = input.points.length;
  const spanDays = readingDays > 0 ? input.points[readingDays - 1].day - input.points[0].day : 0;
  let reason: GateReason | null = null;
  if (readingDays < FORECAST_MIN_DAYS) reason = 'too_few_days';
  else if (spanDays < FORECAST_MIN_SPAN_DAYS) reason = 'span_too_short';
  else if (traitConfidenceLevel(input.evidenceCount) === 'low') reason = 'weak_evidence';
  return { open: reason === null, reason, readingDays, spanDays };
}

/** One forecast per current trait, gated. */
export function buildTraitForecasts(input: {
  traits: Array<{ traitName: string; traitValue: number; evidenceCount: number }>;
  history: HistoryReading[];
  horizonDays?: number;
}): TraitForecast[] {
  const horizonDays = input.horizonDays ?? FORECAST_HORIZON_DAYS;
  return input.traits.map((t) => {
    const points = dailySeries(input.history.filter((h) => h.traitName === t.traitName));
    const gate = forecastGate({ points, evidenceCount: t.evidenceCount });
    const slope = slopePerDay(points);
    let projected: number | null = null;
    if (gate.open && slope !== null) {
      const raw = forecastTraits({ current: { [t.traitName]: t.traitValue }, velocity: { [t.traitName]: slope }, horizonDays })
        .projected[t.traitName];
      projected = typeof raw === 'number' ? Math.round(raw * 10) / 10 : null;
    }
    const shown = gate.open && projected !== null;
    return {
      traitName: t.traitName,
      current: t.traitValue,
      shown,
      reason: gate.reason,
      projected: shown ? projected : null,
      slopePerDay: shown ? slope : null,
      horizonDays,
      readingDays: gate.readingDays,
      spanDays: gate.spanDays,
      level: traitConfidenceLevel(gate.readingDays),
    };
  });
}

/** Plain words for the page. */
export function forecastLine(f: TraitForecast): string {
  if (!f.shown || f.projected === null) return 'Not enough history yet';
  return `Forecast: about ${f.projected.toFixed(1)} in ${f.horizonDays} days if this continues (${f.level} confidence)`;
}

export function gateHint(f: TraitForecast): string {
  if (f.reason === 'too_few_days') return `Readings on ${f.readingDays} of ${FORECAST_MIN_DAYS} days needed`;
  if (f.reason === 'span_too_short') return `Readings span ${f.spanDays} of ${FORECAST_MIN_SPAN_DAYS} days needed`;
  if (f.reason === 'weak_evidence') return 'Fewer than 3 examples behind this trait';
  return `Based on readings on ${f.readingDays} days over ${f.spanDays} days`;
}
