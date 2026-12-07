/**
 * Rule change log (SK5).
 *
 * Every change to a voice rule's label, text or status is logged with its date and
 * the ruling behind it, and any change can be rolled back. The log is append only:
 * a rollback is a new entry, never an edit of an old one.
 *
 * Where it lives: `generated/rule-changes.json`, checked in beside the generated
 * skill snapshot. The sync script (`scripts/sync-voice-skill.ts`) appends the
 * changes it finds and the rollbacks the owner asks for. Rules live in code, so
 * their history lives in code too: no table and no migration.
 *
 * How a rollback takes effect: the skill stays the master copy (R-002), so the
 * generated snapshot keeps the skill's value. `applyRollbacks` pins the effective
 * rule back to the earlier value while the skill still holds the value that was
 * rolled back. Once the skill moves on, the pin is stale and is reported, not
 * applied.
 *
 * Pure, no I/O.
 */

import type { VoiceRule, VoiceRuleLabel } from './ruleRegistry';

export type RuleChangeField = 'added' | 'removed' | 'label' | 'text' | 'status';

export interface RuleChange {
  /** RC-0001 and on. */
  id: string;
  /** ISO date of the change. */
  date: string;
  ruleId: string;
  field: RuleChangeField;
  /** Earlier value. For "added" null; for "removed" the whole rule as JSON. */
  from: string | null;
  /** New value. For "removed" null; for "added" the whole rule as JSON. */
  to: string | null;
  /** The owner's ruling behind the change (R-xxx), or why none is needed. */
  ruling: string;
  /** What made the change: a sync from a skill version, or a rollback. */
  source: string;
  /** Set on a rollback entry: the change it undoes. */
  rollbackOf?: string;
}

export type PendingChange = Pick<RuleChange, 'ruleId' | 'field' | 'from' | 'to'>;

const FIELDS = ['label', 'text', 'status'] as const;

/** Changes from one rule set to the next, in a stable order. */
export function diffRules(prev: readonly VoiceRule[], next: readonly VoiceRule[]): PendingChange[] {
  const out: PendingChange[] = [];
  const before = new Map(prev.map((r) => [r.id, r]));
  const after = new Map(next.map((r) => [r.id, r]));
  for (const r of next) {
    const old = before.get(r.id);
    if (!old) {
      out.push({ ruleId: r.id, field: 'added', from: null, to: JSON.stringify(r) });
      continue;
    }
    for (const f of FIELDS) {
      if (old[f] !== r[f]) out.push({ ruleId: r.id, field: f, from: old[f], to: r[f] });
    }
  }
  for (const r of prev) {
    if (!after.has(r.id)) out.push({ ruleId: r.id, field: 'removed', from: JSON.stringify(r), to: null });
  }
  return out;
}

const RULING = /\bR-\d{3}\b/;
const ruled: readonly VoiceRuleLabel[] = ['confirmed', 'observed'];

/**
 * The ruling behind a change, or null when the change needs one and none is on
 * record. A rule that is, or becomes, confirmed or observed needs the owner's
 * ruling (an R-xxx in its source, or his standing rule). A candidate, a slot or an
 * app line needs none: it applies nothing.
 */
export function rulingFor(change: PendingChange, rule: VoiceRule | undefined, override?: string): string | null {
  if (override) return override;
  const fromRule = rule ? `${rule.source} ${rule.text}`.match(RULING)?.[0] : undefined;
  if (fromRule) return fromRule;
  const needsRuling = rule ? ruled.includes(rule.label) : false;
  if (!needsRuling) return 'none needed: not a confirmed or observed rule';
  if (rule && /owner standing rule|\(owner[,)]|owner,/i.test(rule.source)) return `owner's word, as recorded in the skill (${rule.source})`;
  return change.field === 'removed' ? 'none needed: removed from the skill' : null;
}

export interface AppendResult {
  log: RuleChange[];
  added: RuleChange[];
  /** Changes that need the owner's ruling and have none on record. Nothing is appended when any exist. */
  missingRuling: PendingChange[];
}

function nextId(log: readonly RuleChange[], offset: number): string {
  const max = log.reduce((m, c) => Math.max(m, Number(c.id.replace(/\D/g, '')) || 0), 0);
  return `RC-${String(max + offset).padStart(4, '0')}`;
}

/** Appends the changes between two rule sets. Refuses the whole batch if any needs a ruling it lacks. */
export function appendChanges(
  log: readonly RuleChange[],
  prev: readonly VoiceRule[],
  next: readonly VoiceRule[],
  opts: { date: string; source: string; ruling?: string },
): AppendResult {
  const pending = diffRules(prev, next);
  const nextById = new Map(next.map((r) => [r.id, r]));
  const prevById = new Map(prev.map((r) => [r.id, r]));
  const missingRuling: PendingChange[] = [];
  const added: RuleChange[] = [];
  pending.forEach((c) => {
    const rule = nextById.get(c.ruleId) ?? prevById.get(c.ruleId);
    const ruling = rulingFor(c, rule, opts.ruling);
    if (!ruling) {
      missingRuling.push(c);
      return;
    }
    added.push({ id: nextId(log, added.length + 1), date: opts.date, ...c, ruling, source: opts.source });
  });
  if (missingRuling.length) return { log: [...log], added: [], missingRuling };
  return { log: [...log, ...added], added, missingRuling };
}

export type RollbackPlan = { ok: true; entry: RuleChange } | { ok: false; reason: string };

/** A rollback entry for one change. Refused for an unknown change, a rollback, or one already rolled back. */
export function planRollback(log: readonly RuleChange[], changeId: string, opts: { date: string; ruling: string }): RollbackPlan {
  const target = log.find((c) => c.id === changeId);
  if (!target) return { ok: false, reason: `No change ${changeId} in the log.` };
  if (target.rollbackOf) return { ok: false, reason: `${changeId} is itself a rollback. Roll back the original change again only through a new sync.` };
  if (log.some((c) => c.rollbackOf === changeId)) return { ok: false, reason: `${changeId} is already rolled back.` };
  if (!opts.ruling.trim()) return { ok: false, reason: 'A rollback needs the ruling or request behind it.' };
  return {
    ok: true,
    entry: {
      id: nextId(log, 1),
      date: opts.date,
      ruleId: target.ruleId,
      field: target.field,
      from: target.to,
      to: target.from,
      ruling: opts.ruling,
      source: `rollback of ${changeId}`,
      rollbackOf: changeId,
    },
  };
}

export interface RollbackResult {
  rules: VoiceRule[];
  applied: string[];
  /** Rollbacks whose rule has moved on in the skill since; reported, not applied. */
  stale: string[];
}

/** The rule set with every live rollback pinned in. */
export function applyRollbacks(rules: readonly VoiceRule[], log: readonly RuleChange[]): RollbackResult {
  let out = rules.map((r) => ({ ...r }));
  const applied: string[] = [];
  const stale: string[] = [];
  for (const rb of log.filter((c) => c.rollbackOf)) {
    const idx = out.findIndex((r) => r.id === rb.ruleId);
    const current = idx >= 0 ? out[idx] : undefined;
    if (rb.field === 'added') {
      // Undo an addition: drop the rule while the skill still holds the added version.
      if (current && rb.from && JSON.stringify(stripVolatile(current)) === JSON.stringify(stripVolatile(JSON.parse(rb.from)))) {
        out = out.filter((r) => r.id !== rb.ruleId);
        applied.push(rb.id);
      } else stale.push(rb.id);
      continue;
    }
    if (rb.field === 'removed') {
      if (!current && rb.to) {
        out.push(JSON.parse(rb.to) as VoiceRule);
        applied.push(rb.id);
      } else stale.push(rb.id);
      continue;
    }
    const field = rb.field;
    if (current && current[field] === rb.from && rb.to !== null) {
      out[idx] = { ...current, [field]: rb.to } as VoiceRule;
      applied.push(rb.id);
    } else stale.push(rb.id);
  }
  return { rules: out, applied, stale };
}

/** Fields that do not make a rule a different rule (the recorded date moves with each sync). */
function stripVolatile(r: VoiceRule): Partial<VoiceRule> {
  const rest: Partial<VoiceRule> = { ...r };
  delete rest.date;
  delete rest.dateKind;
  return rest;
}
