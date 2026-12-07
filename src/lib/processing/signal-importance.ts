import { decide, deciderModels, type DeciderOptions } from '@/lib/ai/decider';
import { checkBudget, jobLimits, ALL_JOBS, INTERACTIVE_JOBS, type BudgetDecision } from '@/lib/cost/guard';
import { freeDailyCap, neonUsageStore, recordJobUsage, usageKey, type UsageStore } from '@/lib/cost/tracking';

/**
 * Optional signal-importance thresholding (opt-in: DECIDER_SIGNALS=1).
 * One Decisions request per packet, one yes/no question per signal. Signals the
 * Decider rates below DECIDER_SIGNALS_MIN (default 0.2) are dropped, except the
 * primary (first) signal. Anything unexpected (no key, API error, refusal) keeps
 * the signal, so the default behaviour is unchanged.
 *
 * R3: the check only runs when it can change the result. One signal is always kept
 * (the primary), so a packet with fewer than two signals makes no request.
 */
export const DEFAULT_MIN_IMPORTANCE = 0.2;
/** Below this many signals the answer cannot change anything, so no request is made. */
export const MIN_SIGNALS_FOR_AI_CHECK = 2;

export function isDeciderSignalsEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.DECIDER_SIGNALS === '1' && Boolean(env.OPENROUTER_API_KEY?.trim());
}

export function minImportance(env: NodeJS.ProcessEnv = process.env): number {
  const v = Number(env.DECIDER_SIGNALS_MIN);
  return Number.isFinite(v) && v >= 0 && v <= 1 ? v : DEFAULT_MIN_IMPORTANCE;
}

/**
 * How many HTTP requests this packet may still make without overshooting either the job's
 * daily budget or the shared free cap. Each attempt counts, so a packet can use at most this many.
 */
export async function requestHeadroom(budget: BudgetDecision, env: NodeJS.ProcessEnv, store: UsageStore): Promise<number> {
  try {
    const day = await store.load(usageKey());
    const count = (j: (typeof ALL_JOBS)[number]) => day[j]?.requests ?? 0;
    const limits = jobLimits(env);
    const used = ALL_JOBS.reduce((n, j) => n + count(j), 0);
    const reserved = INTERACTIVE_JOBS.reduce((n, j) => n + Math.max(0, limits[j] - count(j)), 0);
    const capLeft = freeDailyCap(env) - used - reserved;
    return Math.max(0, Math.min(budget.remaining, capLeft));
  } catch {
    return 0;
  }
}

interface SignalLike {
  type?: string;
  category?: string;
  metadata?: any;
}

export async function applySignalImportance<T extends SignalLike>(
  content: string,
  signals: T[],
  opts: DeciderOptions & { store?: UsageStore } = {},
): Promise<T[]> {
  const env = opts.env ?? process.env;
  if (!isDeciderSignalsEnabled(env) || signals.length < MIN_SIGNALS_FOR_AI_CHECK) return signals;
  const store = opts.store ?? neonUsageStore;
  // Background job: over its daily budget (or into the headroom reserved for ask/decision)
  // it makes no request and keeps every signal, exactly like any other Decider failure.
  const budget = await checkBudget('signals', { env, store });
  if (!budget.allowed) return signals;
  const headroom = await requestHeadroom(budget, env, store);
  if (headroom < 1) return signals;
  // Never make more attempts than the headroom allows: one model per remaining request.
  const models = deciderModels(env).slice(0, headroom);
  try {
    const questions: Record<string, any> = {};
    signals.forEach((s, i) => {
      questions[`s${i}`] = {
        type: 'noul',
        instructions: `Is the "${s.type}" (${s.category}) signal important enough to keep in a personal activity timeline?`,
        criteria: {
          true: 'The content shows meaningful, specific personal or work activity.',
          false: 'The content is routine, boilerplate, or too thin to matter.',
        },
      };
    });
    const r = await decide({ content: content.slice(0, 2000) }, questions, {
      ...opts,
      env: { ...env, DECIDER_MODELS: models.join(',') },
    });
    if (r.attempts?.length) await recordJobUsage('signals', r.attempts, store).catch(() => {});
    if (!r.ok) return signals;
    const min = minImportance(env);
    const out: T[] = [];
    signals.forEach((s, i) => {
      const a = r.answers[`s${i}`];
      if (a?.type !== 'noul') {
        out.push(s);
        return;
      }
      const tagged = { ...s, metadata: { ...(s.metadata ?? {}), decider_importance: a.noul } } as T;
      if (i === 0 || a.noul >= min) out.push(tagged);
    });
    return out;
  } catch {
    return signals;
  }
}
