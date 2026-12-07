import { jobLimits, type BudgetDecision } from './guard';
import { VISITOR_ASK_KEY, type DayUsage, type UsageStore } from './tracking';

/**
 * Visitor share of the daily ask budget (M2 R7). Visitors on the public /ask chat get a
 * fixed slice of the `ask` budget, and the owner keeps the rest, so a burst of visitor
 * questions can never use up the owner's chat. Pure: the caller loads today's usage.
 */

export { VISITOR_ASK_KEY };

export const DEFAULT_VISITOR_ASK_SHARE = 0.4;

/** VISITOR_ASK_SHARE from env, clamped to [0, 1]; invalid values fall back to 0.4. */
export function visitorAskShare(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.VISITOR_ASK_SHARE;
  if (raw === undefined || raw.trim() === '') return DEFAULT_VISITOR_ASK_SHARE;
  const n = Number(raw);
  if (!Number.isFinite(n)) return DEFAULT_VISITOR_ASK_SHARE;
  return Math.min(1, Math.max(0, n));
}

/** Split the ask limit. Visitors take floor(limit * share); the owner keeps the remainder. */
export function askSplit(limit: number, share: number): { visitor: number; owner: number } {
  const visitor = Math.min(limit, Math.floor(limit * share));
  return { visitor, owner: limit - visitor };
}

export type AskRole = 'owner' | 'visitor';

/**
 * May one more ask request run for this role?
 * - Nobody may push total ask usage past the ask limit.
 * - Visitors may not exceed their own share, and may not dip into the owner's unused reserve.
 * - The owner may use anything left, so the owner's share is always available to them.
 */
export function evaluateAskForRole(day: DayUsage, role: AskRole, env: NodeJS.ProcessEnv = process.env): BudgetDecision {
  const limit = jobLimits(env).ask;
  const askTotal = day.ask?.requests ?? 0;
  const visitorUsed = day[VISITOR_ASK_KEY]?.requests ?? 0;
  const split = askSplit(limit, visitorAskShare(env));
  const ownerUsed = Math.max(0, askTotal - visitorUsed);
  const ownerReserveLeft = Math.max(0, split.owner - ownerUsed);
  const base = { job: 'ask' as const, used: askTotal, limit, remaining: Math.max(0, limit - askTotal) };

  if (askTotal >= limit) {
    return { ...base, allowed: false, reason: 'job_limit', message: `Daily ask request budget used up (${askTotal}/${limit}). It resets at 00:00 UTC.` };
  }
  if (role === 'visitor') {
    if (visitorUsed >= split.visitor) {
      return {
        ...base,
        allowed: false,
        reason: 'visitor_share',
        message: `Visitor chat has used its daily share (${visitorUsed}/${split.visitor}). It resets at 00:00 UTC.`,
      };
    }
    if (askTotal + 1 + ownerReserveLeft > limit) {
      return {
        ...base,
        allowed: false,
        reason: 'reserved_for_owner',
        message: 'Visitor chat is paused so the owner keeps the rest of today\'s ask budget. It resets at 00:00 UTC.',
      };
    }
  }
  return { ...base, allowed: true };
}

/**
 * Load today's usage and decide for one role. Interactive asks fail open when the usage
 * store is down (never block the owner on bookkeeping), matching checkBudget.
 */
export async function checkAskBudget(
  role: AskRole,
  opts: { env?: NodeJS.ProcessEnv; store?: UsageStore; now?: Date } = {},
): Promise<BudgetDecision> {
  const env = opts.env ?? process.env;
  try {
    const tracking = await import('./tracking');
    const store = opts.store ?? tracking.neonUsageStore;
    const day = await store.load(tracking.usageKey(opts.now));
    return evaluateAskForRole(day, role, env);
  } catch (err) {
    console.error('[cost/visitor-share] usage store unavailable, allowing interactive ask:', err instanceof Error ? err.message : err);
    const limit = jobLimits(env).ask;
    return { job: 'ask', allowed: true, used: 0, limit, remaining: limit };
  }
}
