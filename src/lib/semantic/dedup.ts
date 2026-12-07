/**
 * Entity de-duplication helpers (TSK-005). Pure, so they are unit-testable.
 * normalizeEntityName collapses case, accents, punctuation, whitespace and
 * trailing corporate suffixes so "Acme, Inc." and "acme" resolve to one entity.
 */
const CORP_SUFFIXES = new Set(['inc', 'llc', 'ltd', 'corp', 'co', 'gmbh', 'plc']);

export function normalizeEntityName(name: string): string {
  const base = String(name ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const parts = base.split(' ');
  while (parts.length > 1 && CORP_SUFFIXES.has(parts[parts.length - 1])) parts.pop();
  return parts.join(' ');
}

/** Candidate lookup keys for a name: plain lowercase/trim form plus the fully normalized form. */
export function nameKeys(name: string): string[] {
  const plain = String(name ?? '').toLowerCase().trim();
  const norm = normalizeEntityName(name);
  return Array.from(new Set([plain, norm].filter(Boolean)));
}

/** The seven entity types the extraction prompt allows. Anything else is folded into one of them, or `concept`. */
export const ENTITY_TYPES = ['person', 'company', 'project', 'skill', 'tool', 'location', 'concept'] as const;

const ENTITY_TYPE_ALIASES: Record<string, string> = {
  organization: 'company', organisation: 'company', org: 'company', firm: 'company',
  place: 'location', city: 'location', country: 'location',
  people: 'person', human: 'person',
  software: 'tool', library: 'tool', framework: 'tool', product: 'tool',
  technology: 'skill', ability: 'skill',
  idea: 'concept', topic: 'concept', theme: 'concept',
};

/** Entity types: lower case, spaces become underscores, must be one of the seven types (unknown → concept). */
export function normalizeEntityType(raw: unknown): string {
  const t = String(raw ?? '').trim().toLowerCase().replace(/\s+/g, '_');
  if ((ENTITY_TYPES as readonly string[]).includes(t)) return t;
  return ENTITY_TYPE_ALIASES[t] ?? 'concept';
}

/** Relationship types: lower case, every run of whitespace becomes one underscore. */
export function normalizeRelationType(raw: unknown): string {
  const t = String(raw ?? '').trim().toLowerCase().replace(/\s+/g, '_');
  return t || 'related_to';
}
