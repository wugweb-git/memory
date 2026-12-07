import { MemoryPacket, MemoryType, SourceType, ProcessingError } from './types';
import crypto from 'crypto';

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  ndash: '-', mdash: '-', hellip: '...', rsquo: "'", lsquo: "'", ldquo: '"', rdquo: '"',
};

/**
 * Decodes HTML entities (named, decimal and hex). Runs BEFORE tags are stripped, so an
 * escaped tag such as `&lt;b&gt;` is removed like any other markup instead of leaking through.
 */
export function decodeEntities(input: string): string {
  // One pass only: decoded output is never decoded again, so "&amp;lt;" reads as "&lt;".
  return input.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, body: string) => {
    if (body[0] === '#') {
      const cp = body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      return safeCodePoint(cp, m);
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? m;
  });
}

function safeCodePoint(cp: number, fallback: string): string {
  if (!Number.isFinite(cp) || cp <= 0 || cp > 0x10ffff) return fallback;
  return String.fromCodePoint(cp);
}

/** Human text from a string that may hold HTML: decode entities, strip tags, collapse whitespace. */
export function cleanText(input: unknown): string {
  if (typeof input !== 'string') return '';
  return decodeEntities(input)
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Readable text of a feed item: title, summary and link, one paragraph each. */
export function feedText(fields: { title?: unknown; summary?: unknown; url?: unknown }): string {
  const title = cleanText(fields.title);
  const summary = cleanText(fields.summary);
  const url = typeof fields.url === 'string' ? fields.url.trim() : '';
  return [title, summary, url ? `Link: ${url}` : ''].filter(Boolean).join('\n\n');
}

/** Collects every string leaf of an object, as text. Used only for shapes nothing else recognises. */
function stringLeaves(value: unknown, depth = 0): string[] {
  if (depth > 4 || value == null) return [];
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap((v) => stringLeaves(v, depth + 1));
  if (typeof value === 'object') return Object.values(value as Record<string, unknown>).flatMap((v) => stringLeaves(v, depth + 1));
  return [];
}

/**
 * The readable text of a packet's content. Every check and embedding works on this, never on
 * the JSON wrapper, so `{"description":""}` reads as empty and gets filtered out.
 */
export function packetText(content: unknown): string {
  if (typeof content === 'string') return cleanText(content);
  if (!content || typeof content !== 'object') return '';
  const o = content as Record<string, unknown>;
  for (const key of ['text', 'body', 'description', 'commit_message']) {
    const t = cleanText(o[key]);
    if (t) return t;
  }
  if (o.title !== undefined || o.summary !== undefined || o.url !== undefined) {
    const t = feedText({ title: o.title, summary: o.summary, url: o.url });
    if (t) return t;
  }
  return stringLeaves(o).map(cleanText).filter(Boolean).join('\n');
}

/** Pulls the feed fields from either the promoted payload or the raw record. */
function feedFieldsOf(raw: any) {
  const c = raw.content && typeof raw.content === 'object' ? raw.content : {};
  return {
    title: c.title ?? raw.title,
    summary: c.summary ?? raw.summary ?? raw.commit_message ?? raw.description,
    url: c.url ?? raw.url ?? raw.link,
  };
}

export function normalize(raw: any, userId: string): MemoryPacket {
  const ingestionTime = new Date().toISOString();
  const source = (raw.source || raw.source_type || 'unknown').toLowerCase() as SourceType;
  const sourceId = raw.source_id || raw.external_id || `src_${crypto.randomUUID()}`;
  const eventTime = raw.event_time || raw.timestamp || ingestionTime;

  let type: MemoryType = 'external';
  let content: any = raw.content || {};
  let metadata: Record<string, any> = { ... (raw.metadata || {}) };

  // Source-specific mapping
  switch (source) {
    case 'gmail':
      type = 'email';
      content = { body: raw.content || raw.body || '' };
      metadata = {
        ...metadata,
        sender: raw.sender || raw.from || 'unknown',
        subject: raw.subject || 'no-subject',
        thread_id: raw.thread_id || null
      };
      break;

    case 'github': {
      type = 'activity';
      const feed = feedFieldsOf(raw);
      content = { title: cleanText(feed.title) || null, description: feedText(feed), url: feed.url || null };
      metadata = {
        ...metadata,
        repo: raw.repo || raw.repository || 'unknown',
        commit_id: raw.commit_id || raw.sha || null,
        branch: raw.branch || 'main'
      };
      break;
    }

    case 'manual':
      type = (raw.type as MemoryType) || 'note';
      content = raw.content || '';
      break;

    case 'rss': {
      type = 'activity';
      const feed = feedFieldsOf(raw);
      content = { title: cleanText(feed.title) || null, description: feedText(feed), url: feed.url || null };
      metadata = {
        ...metadata,
        link: raw.link || raw.url || null,
        feed_name: raw.feed_name || 'unknown'
      };
      break;
    }

    default:
      type = (raw.type as MemoryType) || 'external';
  }

  const sensitivity = raw.sensitivity === 'restricted' ? 'restricted' : 'normal';
  const status = 'active';

  // DETERMINISTIC is_embeddable LOGIC: measured on the readable text, not the JSON wrapper.
  const isEmbeddable = (
    sensitivity !== 'restricted' &&
    status === 'active' &&
    packetText(content).length >= 50 &&
    !raw._noise_flagged
  );

  const packet: MemoryPacket = {
    type,
    source,
    source_id: sourceId,
    content,
    metadata: {
      ...metadata,
      normalized_at: ingestionTime
    },
    event_time: new Date(eventTime).toISOString(),
    ingestion_time: ingestionTime,
    last_updated: ingestionTime,
    ownership: 'self',
    sensitivity,
    priority: raw.priority || 'medium',
    confidence: Number(raw.confidence) || 1.0,
    status,
    hash: '', // Generated in service
    trace: {
      origin: raw.trace?.origin || source,
      ingestion_path: [...(raw.trace?.ingestion_path || []), `${source}->gate->normalize`],
      parent_origin_id: raw.trace?.parent_origin_id || null,
      attempt_count: Number(raw.trace?.attempt_count) || 0
    },
    embedding_status: 'pending',
    processing_status: 'pending',
    semantic_status: 'pending',
    attempt_count: 0,
    max_retries: 2,
    is_embeddable: isEmbeddable,
    schema_version: 2,
    processing_errors: []
  };

  return packet;
}
