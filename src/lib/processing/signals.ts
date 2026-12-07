import { MemoryPacket, Signal, SignalType } from '../memory/types';
import crypto from 'crypto';

const RULE_VERSION = 1;

/** Signals below this confidence are removed before the per-packet cut (R6: the floor is real). */
export const MIN_SIGNAL_CONFIDENCE = 0.65;
/** At most this many signals are kept per packet, best confidence first. */
export const MAX_SIGNALS_PER_PACKET = 4;

/** Tie-break only: when two signals have the same confidence, the earlier type wins. */
const SIGNAL_HIERARCHY: Record<SignalType, number> = {
  work_activity: 1,
  creation: 2,
  health: 3,
  finance: 4,
  learning: 5,
  communication: 6,
  consumption: 7,
  unknown: 8
};

/**
 * Generates a unique hash for a signal to ensure idempotency.
 */
function generateSignalHash(packetId: string, type: string, ruleVersion: number, testRunId: string = 'PROD'): string {
  return crypto
    .createHash('md5')
    .update(`${packetId}-${type}-${ruleVersion}-${testRunId}`)
    .digest('hex');
}

interface KeywordRule {
  type: SignalType;
  category: string;
  pattern: RegExp;
  /** Sources that imply the signal even without a keyword hit. */
  sources?: string[];
  /** Distinct text matches needed when the content alone is the evidence (default 1). */
  minTextMatches?: number;
  /** Currency amounts count as one match, however many there are. */
  amount?: boolean;
}

/** Any currency amount, e.g. "$5", "€ 20". Counted once per packet. */
const AMOUNT_PATTERN = /[$€£₹]\s?\d/;

// Keyword lists are deliberately narrow (R12): ambiguous words such as bare "run", "steps",
// "bank", "rent", "built" and "created" are left out because they match ordinary prose.
const KEYWORD_RULES: KeywordRule[] = [
  {
    type: 'creation',
    category: 'authoring',
    pattern: /\b(published|wrote|drafted|drafting|designed|shipped|launched|released|composed|recorded|prototype)\b/gi,
    // youtube: the connector ingests the owner's own uploads (creation, not consumption).
    sources: ['notion', 'blog', 'medium', 'substack', 'linkedin', 'linkedin_export', 'x', 'x_export', 'twitter', 'youtube'],
  },
  {
    type: 'health',
    category: 'wellbeing',
    pattern: /\b(workout|exercise|gym|running|jogging|sleep|meditat\w*|diet|calories|doctor|therapy|hydrat\w*|yoga|heart rate|blood pressure)\b/gi,
    sources: ['health', 'fitbit', 'apple_health', 'strava'],
    minTextMatches: 2,
  },
  {
    type: 'finance',
    category: 'money',
    pattern: /\b(invoice|payment|paid|salary|budget|expense|revenue|invest\w*|subscription|refund|receipt|taxes?|mortgage)\b/gi,
    sources: ['bank', 'stripe', 'plaid'],
    minTextMatches: 2,
    amount: true,
  },
  {
    type: 'consumption',
    category: 'media',
    pattern: /\b(watched|watching|listened|listening|podcast|episode|playlist|album|movie|netflix|spotify|youtube|read(?:ing)? (?:a |the )?(?:book|article)|bookmark(?:ed)?)\b/gi,
    sources: ['rss', 'spotify', 'pocket', 'readwise'],
  },
];

/** Distinct, lower-cased keyword hits in the text. Amounts collapse into one "amount" hit. */
function keywordHits(rule: KeywordRule, haystack: string): string[] {
  const hits = [...haystack.matchAll(rule.pattern)].map((m) => m[0].toLowerCase());
  if (rule.amount && AMOUNT_PATTERN.test(haystack)) hits.push('amount');
  return [...new Set(hits)];
}

/**
 * Extracts descriptive signals from a MemoryPacket.
 * Standard L2: Purely descriptive, non-prescriptive extraction.
 */
export function extractSignals(packet: MemoryPacket): Signal[] {
  const detected: Partial<Signal>[] = [];
  const contentStr = typeof packet.content === 'string' 
    ? packet.content 
    : JSON.stringify(packet.content);

  const source = packet.source.toLowerCase();
  const packetId = packet.id!;
  const testRunId = (packet as any).test_run_id || 'PROD';
  // Inbound mail arrives as source 'email' (the email connector), while some
  // connectors historically used 'gmail'. Treat both as mail or these rules are
  // dead on real data.
  const isEmail = source === 'gmail' || source === 'email';

  // Rule: Work Activity
  const isCalendar = source === 'google_calendar' || source === 'google_calendar_events' || source === 'icloud_calendar';
  const isTasks = source === 'google_tasks';
  if (source === 'github' || isCalendar || isTasks || (isEmail && /work|project|meeting|sprint|task/i.test((packet.metadata as any).subject || ''))) {
    detected.push({
      packet_id: packetId,
      type: 'work_activity',
      category: source === 'github' ? 'engineering' : 'coordination',
      source: source,
      intensity_absolute: source === 'github' ? 0.8 : 0.6,
      confidence: 0.9,
      source_trust: packet.confidence,
      timestamp: packet.event_time,
      metadata: {
        extraction_rule: 'work_source_match',
        rule_version: RULE_VERSION,
        repo: (packet.metadata as any).repo
      }
    });
  }

  // Rule: Learning
  const learningKeywords = /\b(how to|research|documentation|tutorial|learning|course|study|algorithm|principle)\b/i;
  if (learningKeywords.test(contentStr)) {
    detected.push({
      packet_id: packetId,
      type: 'learning',
      category: 'research',
      source: source,
      intensity_absolute: 0.7,
      confidence: 0.75,
      source_trust: packet.confidence,
      timestamp: packet.event_time,
      metadata: { 
        extraction_rule: 'learning_keyword_match',
        rule_version: RULE_VERSION 
      }
    });
  }

  // Rule: Communication
  if (isEmail) {
    const isReply = !!(packet.metadata as any).thread_id;
    detected.push({
      packet_id: packetId,
      type: 'communication',
      category: isReply ? 'dialogue' : 'broadcast',
      source: source,
      intensity_absolute: isReply ? 0.5 : 0.3,
      confidence: 0.95,
      source_trust: packet.confidence,
      timestamp: packet.event_time,
      metadata: {
        extraction_rule: 'communication_email_interaction',
        rule_version: RULE_VERSION,
        thread_id: (packet.metadata as any).thread_id
      }
    });
  }

  // Rules: Creation / Health / Finance / Consumption (cheap keyword + source-aware, descriptive only)
  const subject = String((packet.metadata as any)?.subject || '');
  const haystack = `${subject}\n${contentStr}`;
  for (const rule of KEYWORD_RULES) {
    const hits = keywordHits(rule, haystack);
    const sourceMatch = rule.sources?.includes(source) ?? false;
    const textMatch = hits.length >= (rule.minTextMatches ?? 1);
    if (!textMatch && !sourceMatch) continue;
    const useText = textMatch;
    const distinct = useText ? hits.length : 0;
    // Source-only matches are weaker than text matches; more distinct keywords -> higher confidence.
    const confidence = useText ? Math.min(0.9, 0.62 + Math.min(distinct, 3) * 0.08) : 0.6;
    detected.push({
      packet_id: packetId,
      type: rule.type,
      category: rule.category,
      source: source,
      intensity_absolute: Math.min(0.9, 0.4 + distinct * 0.1),
      confidence,
      source_trust: packet.confidence,
      timestamp: packet.event_time,
      metadata: {
        extraction_rule: useText ? `${rule.type}_keyword_match` : `${rule.type}_source_match`,
        rule_version: RULE_VERSION,
        matched: useText ? hits.slice(0, 5) : []
      }
    });
  }

  // One signal per type: the highest confidence wins.
  const bestByType = new Map<string, Partial<Signal>>();
  for (const s of detected) {
    if (!s.type) continue;
    const cur = bestByType.get(s.type);
    if (!cur || (s.confidence || 0) > (cur.confidence || 0)) bestByType.set(s.type, s);
  }

  // R6: the floor removes rows first; then the cut keeps the strongest signals by confidence.
  // (The old order cut by type first, so a communication signal could be dropped while a weaker one stayed.)
  const kept = [...bestByType.values()]
    .filter((s) => (s.confidence || 0) >= MIN_SIGNAL_CONFIDENCE)
    .sort((a, b) => {
      const dc = (b.confidence || 0) - (a.confidence || 0);
      if (dc !== 0) return dc;
      return (SIGNAL_HIERARCHY[a.type as SignalType] || 99) - (SIGNAL_HIERARCHY[b.type as SignalType] || 99);
    })
    .slice(0, MAX_SIGNALS_PER_PACKET);

  return kept.map((sig, idx) => {
    const type = sig.type as SignalType;
    return {
      ...sig,
      intensity_relative: sig.intensity_absolute || 0.5, // Initial normalization
      signal_hash: generateSignalHash(packetId, type, RULE_VERSION, testRunId),
      timestamp: packet.event_time, // FLATTENED
      metadata: {
        ...sig.metadata,
        is_primary: idx === 0,
        signal_weight: idx === 0 ? 1.0 : 0.5
      }
    } as Signal;
  });
}
