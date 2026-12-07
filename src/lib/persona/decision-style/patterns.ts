/**
 * Layer 4 twin · decision style (10-DR1). Pure: no database, no model.
 *
 * Models how the owner decides ONLY from decisions he labelled himself
 * (labelled_decisions). Brain decision logs, drafts and inferred text are
 * never read here.
 *
 * BOUNDARY (10-DR4): this is never exported by /api/persona/skill-export and
 * never sent into a writing prompt. test/hardening/twin-decision-style.test.ts
 * proves both; do not import this folder from src/lib/output, the chat route,
 * styleHints or src/lib/persona/voice.
 *
 * PATTERNS (each carries backedBy = labelled decisions behind it, and a
 * confidence level by the shared standard, voice/confidenceStandard.ts:
 * low under 3, medium at 3 or more, never high)
 *   1. kind_share        how many of your labelled decisions are of this kind
 *   2. options_weighed   median number of options you weigh, per kind
 *   3. recurring_choice  an option that recurs within a kind (same words,
 *                        case and spacing ignored) on 2+ decisions: how often
 *                        you pick it
 */

import { traitConfidenceLevel, type VoiceConfidenceLevel } from '../voice/confidenceStandard';
import { DECISION_KINDS, decisionKindLabel, isDecisionKind } from './kinds';

export const MAX_OPTIONS = 8;
export const MAX_TITLE_CHARS = 200;
export const MAX_OPTION_CHARS = 120;
export const RECURRING_MIN = 2;

export interface LabelledDecisionInput {
  title: string;
  options: string[];
  choice: string;
  kind: string;
  decidedAt: Date;
}

export interface DecisionPattern {
  id: string;
  type: 'kind_share' | 'options_weighed' | 'recurring_choice';
  kind: string;
  statement: string;
  backedBy: number;
  level: Exclude<VoiceConfidenceLevel, 'high'>;
}

export interface DecisionStyleSummary {
  total: number;
  patterns: DecisionPattern[];
}

const clean = (s: string) => s.replace(/\s+/g, ' ').trim();
const norm = (s: string) => clean(s).toLowerCase();

/** Validates a request body. Returns the clean record or a plain-words error. */
export function parseDecisionInput(
  body: unknown,
  now: Date = new Date(),
): { ok: true; value: LabelledDecisionInput } | { ok: false; error: string } {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const title = typeof b.title === 'string' ? clean(b.title) : '';
  if (title.length < 3 || title.length > MAX_TITLE_CHARS) {
    return { ok: false, error: `Say what was decided in 3 to ${MAX_TITLE_CHARS} characters.` };
  }
  const rawOptions = Array.isArray(b.options) ? b.options : [];
  const options: string[] = [];
  for (const o of rawOptions) {
    if (typeof o !== 'string') continue;
    const c = clean(o);
    if (!c) continue;
    if (c.length > MAX_OPTION_CHARS) return { ok: false, error: `Keep each option under ${MAX_OPTION_CHARS} characters.` };
    if (options.some((x) => norm(x) === norm(c))) return { ok: false, error: 'Two options are the same.' };
    options.push(c);
  }
  if (options.length < 2 || options.length > MAX_OPTIONS) {
    return { ok: false, error: `List 2 to ${MAX_OPTIONS} options you weighed.` };
  }
  const choiceRaw = typeof b.choice === 'string' ? clean(b.choice) : '';
  const choice = options.find((o) => norm(o) === norm(choiceRaw));
  if (!choice) return { ok: false, error: 'Your choice must be one of the options.' };
  if (!isDecisionKind(b.kind)) return { ok: false, error: 'Pick a kind of decision from the list.' };
  const decidedAt = typeof b.decidedAt === 'string' || b.decidedAt instanceof Date ? new Date(b.decidedAt as string) : new Date(NaN);
  if (!Number.isFinite(decidedAt.getTime())) return { ok: false, error: 'Give the date you decided.' };
  if (decidedAt.getTime() > now.getTime() + 86_400_000) return { ok: false, error: 'The date cannot be in the future.' };
  return { ok: true, value: { title, options, choice, kind: b.kind, decidedAt } };
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

const level = (n: number) => traitConfidenceLevel(n);

/** The summary shown on /persona. Rows whose options are not a string list are skipped. */
export function summarizeDecisionStyle(
  rows: Array<{ options: unknown; choice: string; kind: string }>,
): DecisionStyleSummary {
  const decisions = rows
    .map((r) => ({
      kind: r.kind,
      choice: r.choice,
      options: Array.isArray(r.options) ? r.options.filter((o): o is string => typeof o === 'string') : [],
    }))
    .filter((d) => d.options.length >= 2);

  const total = decisions.length;
  const patterns: DecisionPattern[] = [];
  const kinds = [...new Set(decisions.map((d) => d.kind))];
  // Listed kinds first, in list order; retired keys after.
  const order = (k: string) => {
    const i = DECISION_KINDS.findIndex((x) => x.key === k);
    return i === -1 ? DECISION_KINDS.length : i;
  };
  kinds.sort((a, b) => order(a) - order(b));

  for (const kind of kinds) {
    const inKind = decisions.filter((d) => d.kind === kind);
    const label = decisionKindLabel(kind);
    const n = inKind.length;

    patterns.push({
      id: `kind_share:${kind}`,
      type: 'kind_share',
      kind,
      statement: `${label}: ${n} of your ${total} labelled ${total === 1 ? 'decision' : 'decisions'}.`,
      backedBy: n,
      level: level(n),
    });

    const m = median(inKind.map((d) => d.options.length));
    patterns.push({
      id: `options_weighed:${kind}`,
      type: 'options_weighed',
      kind,
      statement: `${label}: you usually weigh ${Number.isInteger(m) ? m : m.toFixed(1)} options.`,
      backedBy: n,
      level: level(n),
    });

    const seen = new Map<string, { label: string; offered: number; chosen: number }>();
    for (const d of inKind) {
      for (const o of d.options) {
        const key = norm(o);
        const entry = seen.get(key) ?? { label: clean(o), offered: 0, chosen: 0 };
        entry.offered += 1;
        if (norm(d.choice) === key) entry.chosen += 1;
        seen.set(key, entry);
      }
    }
    for (const [key, e] of seen) {
      if (e.offered < RECURRING_MIN) continue;
      patterns.push({
        id: `recurring_choice:${kind}:${key}`,
        type: 'recurring_choice',
        kind,
        statement: `${label}: when "${e.label}" is an option, you pick it ${e.chosen} of ${e.offered} times.`,
        backedBy: e.offered,
        level: level(e.offered),
      });
    }
  }

  patterns.sort((a, b) => b.backedBy - a.backedBy);
  return { total, patterns };
}
