/**
 * Layer 4 twin · kinds of decision the owner labels (10-DR1).
 *
 * A STARTING LIST for the owner to rule on. The `kind` column is plain text,
 * so the list changes here only: add, rename or retire a key without a
 * migration. A retired key stays readable on old rows (shown by its key).
 */

export interface DecisionKind {
  key: string;
  label: string;
  hint: string;
}

export const DECISION_KINDS: readonly DecisionKind[] = [
  { key: 'client', label: 'Client work', hint: 'Taking on, pricing or turning down a client or project' },
  { key: 'hiring', label: 'Hiring and team', hint: 'Who to hire, keep, or give a role to' },
  { key: 'product', label: 'Product and scope', hint: 'What to build, cut or ship first' },
  { key: 'technical', label: 'Technical choice', hint: 'Stack, tool, vendor or architecture' },
  { key: 'money', label: 'Money', hint: 'Spending, pricing, investing in the business' },
  { key: 'time', label: 'Time and focus', hint: 'What gets your week, what waits' },
  { key: 'partnership', label: 'Partnership', hint: 'Working with another company or person' },
];

export function isDecisionKind(key: unknown): key is string {
  return typeof key === 'string' && DECISION_KINDS.some((k) => k.key === key);
}

export function decisionKindLabel(key: string): string {
  return DECISION_KINDS.find((k) => k.key === key)?.label ?? key;
}
