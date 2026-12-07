/**
 * Voice rules with labels (IP3, IP8, IP9).
 *
 * Every voice rule the app holds carries one of the skill's four labels, with its
 * source and a date:
 *  - confirmed: the owner said it or approved it;
 *  - observed: seen in three or more of his unedited samples in one mode;
 *  - candidate: found in a document, a helper or the app's own older prompts, not
 *    ruled on. Never applied as a rule; may be put to the owner as a question;
 *  - waiting on samples: a slot that exists so the structure is complete.
 *
 * The rules come from the wugweb-voice skill through the generated snapshot
 * (`generated/skill.generated.ts`, written by `scripts/sync-voice-skill.ts`), plus
 * the app's own older voice lines, which are candidates kept only as a fallback.
 * The change log (`ruleChangeLog.ts`) can pin a rule back to an earlier label or
 * text; `effectiveVoiceRules()` applies those pins.
 *
 * Pure, no I/O.
 */

import type { SkillSnapshot } from './skillSource';

export type VoiceRuleLabel = 'confirmed' | 'observed' | 'candidate' | 'waiting-on-samples';

export type VoiceRuleKind =
  | 'fixed-rule' // V-xx in the skill's confirmed table
  | 'word-list' // a list from words.md
  | 'candidate' // C-xx in the skill's candidate table
  | 'proposal' // P-xx, an outside assistant's proposal in the skill's ledger
  | 'scope' // an owner ruling on what the voice covers, which confirms no rule
  | 'slot' // an area of the voice still waiting on samples
  | 'app-line'; // a voice line in the app's own prompts, never ruled on

/** Whether a rule is still open to a ruling. */
export type VoiceRuleStatus = 'in-force' | 'open' | 'rejected' | 'covered';

export interface VoiceRule {
  id: string;
  kind: VoiceRuleKind;
  text: string;
  label: VoiceRuleLabel;
  /** Where the rule comes from, in words. */
  source: string;
  /** ISO date. With dateKind "ruling" it is the date of the owner's word or of the source; with "recorded" it is when the app took the rule in. */
  date: string;
  dateKind: 'ruling' | 'recorded';
  status: VoiceRuleStatus;
  /** Set on the app's older lines: used only when the persona has nothing of its own. */
  usedAs?: 'fallback';
}

const DATE = /\b(20\d{2}-\d{2}-\d{2})\b/;

/** "confirmed (owner, 2026-11-16)" -> label, source and date. Unknown words read as candidate. */
export function readLabelCell(cell: string): { label: VoiceRuleLabel; source: string; date: string | null } {
  const lower = cell.toLowerCase();
  const label: VoiceRuleLabel = lower.startsWith('confirmed')
    ? 'confirmed'
    : lower.startsWith('observed')
      ? 'observed'
      : lower.startsWith('waiting')
        ? 'waiting-on-samples'
        : 'candidate';
  const inner = cell.match(/\(([^)]*)\)/)?.[1] ?? '';
  const date = inner.match(DATE)?.[1] ?? null;
  const source = inner.replace(DATE, '').replace(/,\s*$/, '').trim() || 'wugweb-voice skill';
  return { label, source, date };
}

function candidateStatus(status: string): VoiceRuleStatus {
  // "No for now" is the owner's no until he says otherwise, so it is never asked again.
  if (/^(rejected|no for now)/i.test(status)) return 'rejected';
  // Confirmed as a V rule, accepted as a method, or already covered: nothing left to ask.
  if (/^(nothing to rule on|confirmed|accepted)/i.test(status)) return 'covered';
  return 'open';
}

/**
 * The app's own voice lines, written before the voice skill existed and never ruled on
 * by the owner (IP8). Kept only as the fallback when the persona has nothing of its own.
 */
export const APP_FALLBACK_LINES = {
  tone: 'Professional, punchy, high-signal, zero fluff.',
  format: 'Short sentences. Max 2 sentences per paragraph. Structured with clean dividers.',
  guardrails: 'Do not use generic motivational quotes, passive voice, corporate buzzwords.',
  resolverStyle: 'no fluff, punchy, strategic',
} as const;

const APP_LINE_RULES: VoiceRule[] = [
  {
    id: 'APP-01',
    kind: 'app-line',
    text: `Tone: ${APP_FALLBACK_LINES.tone}`,
    label: 'candidate',
    source: 'App persona block base (src/lib/output/persona-block.ts), first committed 2026-04-21; not the owner\'s ruling',
    date: '2026-04-21',
    dateKind: 'recorded',
    status: 'open',
    usedAs: 'fallback',
  },
  {
    id: 'APP-02',
    kind: 'app-line',
    text: `Format: ${APP_FALLBACK_LINES.format}`,
    label: 'candidate',
    source: 'App persona block base (src/lib/output/persona-block.ts), first committed 2026-04-21; not the owner\'s ruling',
    date: '2026-04-21',
    dateKind: 'recorded',
    status: 'open',
    usedAs: 'fallback',
  },
  {
    id: 'APP-03',
    kind: 'app-line',
    text: `Guardrails: ${APP_FALLBACK_LINES.guardrails}`,
    label: 'candidate',
    source: 'App persona block base (src/lib/output/persona-block.ts), first committed 2026-04-21; overlaps C-01 and C-21; not the owner\'s ruling',
    date: '2026-04-21',
    dateKind: 'recorded',
    status: 'open',
    usedAs: 'fallback',
  },
  {
    id: 'APP-04',
    kind: 'app-line',
    text: `Default voice style: ${APP_FALLBACK_LINES.resolverStyle}`,
    label: 'candidate',
    source: 'App persona resolver default (src/lib/intelligence/resolver.ts), first committed 2026-04-21; not the owner\'s ruling',
    date: '2026-04-21',
    dateKind: 'recorded',
    status: 'open',
    usedAs: 'fallback',
  },
];

/** Every rule, built from one skill snapshot plus the app's own lines. */
export function buildVoiceRegistry(snap: SkillSnapshot, recordedOn: string): VoiceRule[] {
  const rules: VoiceRule[] = [];
  const recorded = (date: string | null) => (date ? { date, dateKind: 'ruling' as const } : { date: recordedOn, dateKind: 'recorded' as const });

  // Confirmed table (V-01 to V-06). Prefer the SKILL.md wording where it has one.
  for (const r of snap.confirmed) {
    const cell = readLabelCell(r.label);
    const fixed = snap.fixedRules.find((f) => f.id === r.id);
    const cited = snap.rulings.filter((x) => new RegExp(`\\b${r.id}\\b`).test(x.effect)).map((x) => x.id);
    rules.push({
      id: r.id,
      kind: 'fixed-rule',
      text: fixed?.text ?? r.text,
      label: cell.label,
      source: `wugweb-voice ${snap.version}, voice.md: ${cell.source}${cited.length ? `; rulings ${cited.join(', ')}` : ''}`,
      ...recorded(cell.date),
      status: cell.label === 'confirmed' ? 'in-force' : 'open',
    });
  }

  // Word lists.
  const v01 = rules.find((r) => r.id === 'V-01');
  const v05 = rules.find((r) => r.id === 'V-05');
  rules.push({
    id: 'W-SPELLING',
    kind: 'word-list',
    text: Object.entries(snap.words.spelling).map(([us, gb]) => `${us}=${gb}`).join(', '),
    label: v01?.label ?? 'confirmed',
    source: `wugweb-voice ${snap.version}, words.md "Spelling"; mechanical British spelling under V-01 (owner standing rule)`,
    date: v01?.date ?? recordedOn,
    dateKind: v01?.dateKind ?? 'recorded',
    status: 'in-force',
  });
  rules.push({
    id: 'W-FILLER-CONFIRMED',
    kind: 'word-list',
    text: snap.words.bannedConfirmed.join(', '),
    label: 'confirmed',
    source: `wugweb-voice ${snap.version}, words.md "Banned words (confirmed)"; empty until the owner rules which words count under V-05 (owner standing rule)`,
    date: v05?.date ?? recordedOn,
    dateKind: v05?.dateKind ?? 'recorded',
    status: 'in-force',
  });
  rules.push({
    id: 'W-FILLER-CANDIDATES',
    kind: 'word-list',
    text: snap.words.bannedCandidate.join(', '),
    label: 'candidate',
    source: `wugweb-voice ${snap.version}, words.md "Banned words (candidate)"; raised as questions, never removed`,
    ...recorded(null),
    status: 'open',
  });
  rules.push({
    id: 'W-PROPER-NOUNS',
    kind: 'word-list',
    text: snap.words.properNouns.join(', '),
    label: 'confirmed',
    source: `wugweb-voice ${snap.version}, words.md "Proper nouns"; service names under R-007 (2026-12-02)`,
    date: '2026-12-02',
    dateKind: 'ruling',
    status: 'in-force',
  });

  // Slots waiting on samples.
  snap.waitingOnSamples.forEach((s, i) => {
    rules.push({
      id: `SLOT-${String(i + 1).padStart(2, '0')}`,
      kind: 'slot',
      text: s.area,
      label: 'waiting-on-samples',
      source: `wugweb-voice ${snap.version}, voice.md "Observed": ${s.status}`,
      ...recorded(null),
      status: 'open',
    });
  });

  // Candidates C-01 and on (IP9).
  for (const c of snap.candidates) {
    rules.push({
      id: c.id,
      kind: 'candidate',
      text: c.text,
      label: 'candidate',
      source: `wugweb-voice ${snap.version}, voice.md: ${c.source}. Status: ${c.status}`,
      ...recorded(c.source.match(DATE)?.[1] ?? c.status.match(DATE)?.[1] ?? null),
      status: candidateStatus(c.status),
    });
  }

  // Outside proposals P-01 and on (IP9).
  for (const p of snap.proposals) {
    rules.push({
      id: p.id,
      kind: 'proposal',
      text: p.proposal,
      label: 'candidate',
      source: `wugweb-voice ${snap.version}, corpus.md "Proposals, not rulings": ${p.source}`,
      ...recorded(DATE.test(p.date) ? p.date : null),
      // A proposal the owner accepted is settled: the ruling that names it says so.
      status: snap.rulings.some((r) => new RegExp(`\\b${p.id}\\b`).test(`${r.said} ${r.effect}`) && /accepted/i.test(r.said))
        ? 'covered'
        : 'open',
    });
  }

  // R-011: the owner's word on what the voice covers. It confirms no rule on its own (IP9).
  const r011 = snap.rulings.find((r) => r.id === 'R-011');
  if (r011) {
    rules.push({
      id: 'R-011',
      kind: 'scope',
      text: r011.effect,
      label: 'candidate',
      source: `Owner ruling R-011 (${r011.date}), corpus.md: "${r011.said}". Scope only: it confirms no rule, so each area it names stays a candidate until he rules on it`,
      ...recorded(DATE.test(r011.date) ? r011.date : null),
      status: 'open',
    });
  }

  rules.push(...APP_LINE_RULES);
  return rules;
}

export function ruleById(rules: readonly VoiceRule[], id: string): VoiceRule | undefined {
  return rules.find((r) => r.id === id);
}

/** True only for a rule labelled confirmed and in force. Only these may fail a check. */
export function isConfirmedRule(rules: readonly VoiceRule[], id: string): boolean {
  const r = ruleById(rules, id);
  return !!r && r.label === 'confirmed' && r.status === 'in-force';
}

export interface OwnerQuestion {
  ruleId: string;
  question: string;
  source: string;
}

/**
 * Open candidates, put as questions for the owner. Rejected candidates and those
 * already covered by a confirmed rule are left out.
 */
export function candidateQuestions(rules: readonly VoiceRule[]): OwnerQuestion[] {
  return rules
    .filter((r) => r.label === 'candidate' && r.status === 'open')
    .map((r) => ({
      ruleId: r.id,
      question: `Is this part of your voice? ${r.id}: ${r.text}`,
      source: r.source,
    }));
}

/** Count of rules by label, for reports. */
export function countByLabel(rules: readonly VoiceRule[]): Record<VoiceRuleLabel, number> {
  const out: Record<VoiceRuleLabel, number> = { confirmed: 0, observed: 0, candidate: 0, 'waiting-on-samples': 0 };
  for (const r of rules) out[r.label] += 1;
  return out;
}
