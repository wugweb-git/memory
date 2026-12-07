/** Fields, in order, that can name a buffer item for a person reading the list. */
const TITLE_FIELDS = ['title', 'name', 'subject', 'text', 'note', 'content', 'summary', 'description', 'commit_message', 'url', 'link', 'feed_url'] as const;

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };

/** Plain one-line text: entities decoded, tags dropped, whitespace collapsed. */
function plain(value: string): string {
  return value
    .replace(/&(amp|lt|gt|quot|apos|nbsp|#39);/g, (_, e: string) => ENTITIES[e])
    .replace(/<[^>]*>/g, ' ')
    .replace(/[#*_`>]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function cap(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max - 1).trimEnd()}…` : value;
}

/**
 * A readable title for a buffer item, taken from its raw payload.
 * Returns null when the payload has no readable text, so the list can fall back to source and type.
 */
export function bufferItemTitle(raw: unknown, max = 90): string | null {
  if (typeof raw === 'string') {
    const text = plain(raw);
    return text ? cap(text, max) : null;
  }
  if (!raw || typeof raw !== 'object') return null;
  const record = raw as Record<string, unknown>;
  for (const field of TITLE_FIELDS) {
    const value = record[field];
    if (typeof value !== 'string') continue;
    const text = plain(value);
    if (text) return cap(text, max);
  }
  return null;
}
