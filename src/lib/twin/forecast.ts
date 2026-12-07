/**
 * Layer 4 twin · trait forecast (10-DR2). Pure: no database.
 *
 * projected = clamp(current + velocity × horizonDays), velocity in trait units per day
 * (see src/lib/persona/trajectory.ts for how it is measured from trait_history).
 *
 * A trait with no current value gets no forecast: nothing is invented.
 */

const clamp = (n: number, min = 0, max = 1) => Math.max(min, Math.min(max, n));

export const DEFAULT_FORECAST_HORIZON_DAYS = 30;

export interface TraitForecastInput {
  current: Record<string, number>;
  /** Change per day, by trait. A trait with no velocity is held where it is. */
  velocity: Record<string, number>;
  /** Days ahead. Defaults to 30. */
  horizonDays?: number;
}

export interface TraitForecastResult {
  projected: Record<string, number>;
  horizonDays: number;
}

export function forecastTraits(input: TraitForecastInput): TraitForecastResult {
  const horizonDays = Math.max(1, input.horizonDays ?? DEFAULT_FORECAST_HORIZON_DAYS);
  const projected: Record<string, number> = {};

  for (const [key, current] of Object.entries(input.current)) {
    if (typeof current !== 'number' || !Number.isFinite(current)) continue;
    const velocity = input.velocity[key];
    const perDay = typeof velocity === 'number' && Number.isFinite(velocity) ? velocity : 0;
    projected[key] = clamp(current + perDay * horizonDays);
  }

  return { projected, horizonDays };
}
