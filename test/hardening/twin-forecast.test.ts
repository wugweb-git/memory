import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { forecastTraits } from '../../src/lib/twin/forecast.ts';
import {
  FORECAST_MIN_DAYS,
  FORECAST_MIN_SPAN_DAYS,
  buildTraitForecasts,
  dailySeries,
  forecastGate,
  forecastLine,
  slopePerDay,
} from '../../src/lib/persona/trajectory.ts';

// 10-DR2 · trait history, the 30-day forecast, and the minimum-evidence gate.

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 10, 1);
const at = (day: number) => new Date(T0 + day * DAY);
const series = (values: number[], gapDays = 1) => values.map((v, i) => ({ traitName: 'directness', traitValue: v, recordedAt: at(i * gapDays) }));

describe('forecastTraits (30 days by default)', () => {
  it('projects a rising five-point series 30 days ahead', () => {
    // 0.40, 0.42, 0.44, 0.46, 0.48 over five consecutive days: slope 0.02 per day.
    const pts = dailySeries(series([0.4, 0.42, 0.44, 0.46, 0.48]));
    const slope = slopePerDay(pts);
    assert.ok(Math.abs((slope ?? 0) - 0.02) < 1e-9);
    const out = forecastTraits({ current: { directness: 0.48 }, velocity: { directness: slope ?? 0 } });
    assert.equal(out.horizonDays, 30);
    assert.ok(Math.abs(out.projected.directness - 1) < 1e-9, 'clamped to 1');
    const small = forecastTraits({ current: { directness: 0.3 }, velocity: { directness: 0.01 }, horizonDays: 30 });
    assert.ok(Math.abs(small.projected.directness - 0.6) < 1e-9);
  });

  it('gives no forecast for a trait with no current value (nothing invented)', () => {
    const out = forecastTraits({ current: {}, velocity: { directness: 0.1 } });
    assert.equal('directness' in out.projected, false);
  });
});

describe('forecast gate', () => {
  it('hides the forecast below five reading days', () => {
    const pts = dailySeries(series([0.4, 0.42, 0.44, 0.46]));
    const g = forecastGate({ points: pts, evidenceCount: 10 });
    assert.equal(g.open, false);
    assert.equal(g.reason, 'too_few_days');
  });

  it('hides the forecast when five days span fewer than fourteen', () => {
    const pts = dailySeries(series([0.4, 0.42, 0.44, 0.46, 0.48], 2)); // span 8 days
    const g = forecastGate({ points: pts, evidenceCount: 10 });
    assert.equal(g.open, false);
    assert.equal(g.reason, 'span_too_short');
  });

  it('hides the forecast when the trait has fewer than three examples behind it', () => {
    const pts = dailySeries(series([0.4, 0.42, 0.44, 0.46, 0.48], 4)); // span 16 days
    const g = forecastGate({ points: pts, evidenceCount: 2 });
    assert.equal(g.open, false);
    assert.equal(g.reason, 'weak_evidence');
  });

  it('opens at five days over fourteen, with enough examples', () => {
    const pts = dailySeries(series([0.4, 0.42, 0.44, 0.46, 0.48], 4));
    const g = forecastGate({ points: pts, evidenceCount: 3 });
    assert.equal(g.open, true);
    assert.equal(g.readingDays, FORECAST_MIN_DAYS);
    assert.equal(g.spanDays >= FORECAST_MIN_SPAN_DAYS, true);
  });

  it('a burst of readings on one day counts as one day', () => {
    const burst = [0.4, 0.41, 0.42, 0.43, 0.44].map((v) => ({ traitName: 'x', traitValue: v, recordedAt: at(0) }));
    assert.equal(dailySeries(burst).length, 1);
  });
});

describe('buildTraitForecasts', () => {
  it('shows no forecast line for a new owner with no history', () => {
    const [f] = buildTraitForecasts({ traits: [{ traitName: 'directness', traitValue: 0.5, evidenceCount: 1 }], history: [] });
    assert.equal(f.shown, false);
    assert.equal(forecastLine(f), 'Not enough history yet');
  });

  it('four points give no forecast; five points over fourteen days give a labelled one-decimal forecast', () => {
    const four = buildTraitForecasts({
      traits: [{ traitName: 'directness', traitValue: 0.46, evidenceCount: 5 }],
      history: series([0.4, 0.42, 0.44, 0.46], 4),
    });
    assert.equal(four[0].shown, false);
    assert.equal(four[0].projected, null);

    const five = buildTraitForecasts({
      traits: [{ traitName: 'directness', traitValue: 0.48, evidenceCount: 5 }],
      history: series([0.4, 0.42, 0.44, 0.46, 0.48], 4),
    });
    assert.equal(five[0].shown, true);
    assert.equal(five[0].horizonDays, 30);
    assert.equal(five[0].level, 'medium');
    assert.match(forecastLine(five[0]), /^Forecast: about 0\.6 in 30 days if this continues \(medium confidence\)$/);
  });
});
