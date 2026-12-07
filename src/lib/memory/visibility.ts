/**
 * Retrieval visibility and chat context. Pure helpers (no DB) so they are unit-tested.
 * The visitor-facing /ask chat may only be grounded in packets the owner has
 * marked public (memory_packets.is_public); the owner's own session keeps everything.
 * Only active packets are ever retrievable: a deleted or archived packet never reaches chat.
 */

export const NO_PUBLIC_NOTES_MESSAGE = 'No public notes yet';
export const SEARCH_UNAVAILABLE_MESSAGE = 'Search unavailable';

/** Only packets with this status can be retrieved. Mirrors the SQL gate in rag.ts. */
export const ACTIVE_PACKET_STATUS = 'active';

/** Default minimum raw cosine similarity for a packet to ground a chat answer. */
export const DEFAULT_CHAT_MIN_MATCH_SCORE = 0.3;

export function isRetrievablePacket(packet: { status?: string | null }): boolean {
  return packet.status === ACTIVE_PACKET_STATUS;
}

/** CHAT_MIN_MATCH_SCORE from env, clamped to [0, 1]; invalid values fall back to the default. */
export function chatMinMatchScore(env: Record<string, string | undefined> = process.env): number {
  const raw = env.CHAT_MIN_MATCH_SCORE;
  if (raw === undefined || raw.trim() === '') return DEFAULT_CHAT_MIN_MATCH_SCORE;
  const n = Number(raw);
  if (!Number.isFinite(n)) return DEFAULT_CHAT_MIN_MATCH_SCORE;
  return Math.min(1, Math.max(0, n));
}

/** Filters to pass to `retrieve` for a chat request. */
export function chatRetrievalFilters(isAdmin: boolean): { publicOnly: boolean } {
  return { publicOnly: !isAdmin };
}

export const MAX_MARK_IDS = 200;

/** Validate the owner "mark public" request body. */
export function parsePublicMarkInput(
  raw: unknown,
): { ok: true; ids: string[]; isPublic: boolean } | { ok: false; error: string } {
  if (typeof raw !== 'object' || raw === null) return { ok: false, error: 'body must be an object' };
  const { ids, isPublic } = raw as { ids?: unknown; isPublic?: unknown };
  if (typeof isPublic !== 'boolean') return { ok: false, error: 'isPublic must be a boolean' };
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > MAX_MARK_IDS) {
    return { ok: false, error: `ids must be an array of 1-${MAX_MARK_IDS} packet ids` };
  }
  if (!ids.every((i) => typeof i === 'string' && i.length > 0 && i.length <= 64)) {
    return { ok: false, error: 'ids must be strings' };
  }
  return { ok: true, ids: ids as string[], isPublic };
}

/** Context placeholder used when retrieval returned nothing. */
export function emptyContextText(isAdmin: boolean): string {
  return isAdmin
    ? '(no indexed clusters matched)'
    : `(${NO_PUBLIC_NOTES_MESSAGE}: nothing has been shared publicly yet or nothing public matched. Tell the visitor exactly that, politely, and do not guess.)`;
}

/** Context placeholder used when the search itself failed. Never claims there are no notes. */
export function searchUnavailableContextText(): string {
  return `(${SEARCH_UNAVAILABLE_MESSAGE}: memory search could not run right now. Tell the visitor that search is unavailable and to try again later. Do not say there are no notes, and do not guess.)`;
}

/** Shape returned by rag.retrieve(), before it is shaped for the UI. */
export interface RetrievedPacket {
  packet_id: string;
  context: string[];
  /** Raw cosine score of the best chunk. */
  score: number;
  /** Recency-boosted ordering score. */
  rank_score?: number;
  source?: string;
  timestamp?: string;
}

/** Keep only packets whose raw match score reaches the minimum. */
export function applyMinMatchScore<T extends { score: number }>(packets: T[], minScore: number): T[] {
  return packets.filter((p) => typeof p.score === 'number' && p.score >= minScore);
}

/**
 * Chat context from retrieved packets: drop weak matches first, then join the
 * remaining chunk text. An empty `context` means nothing relevant enough was found.
 */
export function buildChatContext<T extends RetrievedPacket>(
  packets: T[],
  minScore: number,
): { context: string; kept: T[] } {
  const kept = applyMinMatchScore(packets, minScore).filter((p) => Array.isArray(p.context));
  const context = kept
    .map((p) => p.context.join('\n'))
    .filter(Boolean)
    .join('\n\n');
  return { context, kept };
}

/** Search hit the UI renders: the packet text, the weighted score and the raw match. */
export interface SearchHit {
  packet_id: string;
  chunk: string;
  /** Weighted score used for ordering (recency and diversity applied). */
  score: number;
  /** Raw cosine similarity: what "match" means to the owner. */
  raw_score: number;
  source: string;
  timestamp: string;
}

export function toSearchHits(packets: RetrievedPacket[]): SearchHit[] {
  return packets.map((p) => ({
    packet_id: p.packet_id,
    chunk: Array.isArray(p.context) ? p.context.join('\n\n') : '',
    score: typeof p.rank_score === 'number' ? p.rank_score : p.score,
    raw_score: p.score,
    source: p.source ?? 'memory',
    timestamp: p.timestamp ?? '',
  }));
}
