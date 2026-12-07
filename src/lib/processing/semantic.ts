import { ChatOpenAI } from '@langchain/openai';
import { SystemMessage, HumanMessage } from '@langchain/core/messages';
import { SettingsController } from '../memory/settings';
import { postgres } from '@/lib/db/postgres';
import { runFallbackExtraction, FALLBACK_REL_CONFIDENCE } from '@/lib/semantic/fallback';
import { ReconciliationEngine, upsertRelationship, VERIFY_CONFIDENCE } from '../memory/semantic/reconciliation';
import { isOpenRouterEnabled } from '@/lib/ai/models';
import { createJobClient, type JobClient } from '@/lib/ai/job-client';
import { normalizeEntityType, normalizeRelationType } from '@/lib/semantic/dedup';

let defaultModel: ChatOpenAI | null = null;
const fallbackModel = () => (defaultModel ??= new ChatOpenAI({ modelName: 'gpt-4o-mini', temperature: 0 }));

const ENTITY_LIMIT = 5;
const RELATIONSHIP_LIMIT = 3;
const TOPIC_LIMIT = 3;
const INTENT_LIMIT = 2;
const CONFIDENCE_THRESHOLD = VERIFY_CONFIDENCE;
const FALLBACK_OBJECT_CONFIDENCE = 0.3;

export interface SemanticOptions {
  llmClient?: any;
  testRunId?: string;
  /** Injectable database (tests). Defaults to the Postgres client. */
  db?: any;
  /** Injectable settings (tests). Defaults to the stored settings. */
  settings?: { semantic_enabled: boolean };
  /** False for an upgrade pass: if the model is unavailable, nothing is written and the packet keeps its fallback. */
  allowFallback?: boolean;
}

export interface SemanticResult {
  success: boolean;
  entityCount: number;
  fallback: boolean;
  /** True when the packet had no text to read, so nothing was extracted. */
  skipped?: boolean;
  /** Why the packet is fallback or skipped: `llm_unavailable` (budget or rate limit), `llm_error`, `empty_packet`. */
  reason?: string;
  /** True when this run replaced a fallback result with model output. */
  upgraded?: boolean;
}

/**
 * The reading of a packet, as plain text. String content is used as is. Object content gives its
 * string values (never its keys), so {"description":""} is empty and produces no topic.
 */
export function packetText(content: unknown): string {
  let value: unknown = content;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try { value = JSON.parse(trimmed); } catch { /* plain text that starts with a bracket */ }
    }
  }
  const parts: string[] = [];
  const walk = (v: unknown) => {
    if (typeof v === 'string') {
      const t = v.trim();
      if (t) parts.push(t);
    } else if (Array.isArray(v)) {
      v.forEach(walk);
    } else if (v && typeof v === 'object') {
      Object.values(v as Record<string, unknown>).forEach(walk);
    }
  };
  walk(value);
  return parts.join('\n');
}

/** A budget skip, a rate limit or a quota error: the model was unavailable, not wrong. */
export function isLlmUnavailable(err: any): boolean {
  if (err?.name === 'BudgetExceededError') return true;
  return /BUDGET_EXCEEDED|\b429\b|quota|rate limit|resource exhausted/i.test(String(err?.message ?? ''));
}

const clamp01 = (n: unknown) => {
  const v = Number(n);
  return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0;
};

/**
 * Layer 2.5: Semantic Enrichment Engine.
 * Extracts entities, intents, topics and relationships from MemoryPackets.
 * Deterministic reconciliation and provenance tracking.
 */
export class SemanticEngine {

  private static async acquireLock(packetId: string, db: any): Promise<boolean> {
    const now = new Date();
    const expiryTime = new Date(now.getTime() - 5 * 60 * 1000);
    const result = await db.memoryPacket.updateMany({
      where: {
        id: packetId,
        OR: [{ processing_lock: false }, { locked_at: { lt: expiryTime } }],
      },
      data: { processing_lock: true, locked_at: now },
    });
    return result.count > 0;
  }

  private static async releaseLock(packetId: string, db: any) {
    await db.memoryPacket.update({ where: { id: packetId }, data: { processing_lock: false, locked_at: null } });
  }

  /** Main semantic processing pass for one packet. Writes only after the model has answered. */
  static async processSemantic(packetId: string, options: SemanticOptions = {}): Promise<SemanticResult> {
    const { testRunId = 'PROD', db = postgres, allowFallback = true } = options;
    // Per-job routing: structured extraction uses the `ingest` chain when OPENROUTER_API_KEY
    // is set (unless a client is injected). Otherwise the existing OpenAI model.
    const jobClient: JobClient | null = !options.llmClient && isOpenRouterEnabled() ? createJobClient('ingest') : null;
    const model = options.llmClient ?? jobClient ?? fallbackModel();
    const notRun: SemanticResult = { success: false, entityCount: 0, fallback: false };
    let locked = false;
    try {
      // 1. Settings & kill switch
      const config = options.settings ?? await SettingsController.getSettings();
      if (!config.semantic_enabled && testRunId === 'PROD') return notRun;

      // 2. Packet and signals
      const packet = await db.memoryPacket.findFirst({ where: { id: packetId, test_run_id: testRunId } });
      if (!packet) return notRun;
      const signals = await db.signal.findMany({ where: { packet_id: packetId, test_run_id: testRunId } });

      // 3. Lock (only a lock this call took is released below)
      if (!(await this.acquireLock(packetId, db))) return notRun;
      locked = true;

      // 4. Read the text. An empty packet has nothing to extract: it is skipped, not fallback.
      const text = packetText(packet.content);
      if (!text) {
        await ReconciliationEngine.removePacketContribution(db, packetId, testRunId);
        return { success: true, entityCount: 0, fallback: false, skipped: true, reason: 'empty_packet', upgraded: false };
      }
      const signalsStr = signals.map((s: any) => `${s.type} (${s.category})`).join(', ');

      // 5. Extraction. The model answers before anything is written.
      let data: any;
      let isFallback = false;
      let reason: string | undefined;
      try {
        const extractionPrompt = `
          You are a Semantic Extraction Engine for a Personal Operating System.
          Extract structured intelligence from the following Memory Packet and its associated Signals.

          CONTENT: "${text}"
          SIGNALS (L2): "${signalsStr}"

          INSTRUCTIONS:
          1. Extract up to ${ENTITY_LIMIT} entities: (person, company, project, skill, tool, location, concept).
          2. Identify up to ${INTENT_LIMIT} intents: (working_on, learning, planning, consuming, communicating).
          3. Identify up to ${TOPIC_LIMIT} topics: (broad thematic clusters).
          4. Define up to ${RELATIONSHIP_LIMIT} relationships between the extracted entities.

          OUTPUT FORMAT (JSON):
          {
            "entities": [{"name": "Name", "type": "Type", "confidence": 0.9}],
            "intents": [{"intent": "Intent", "confidence": 0.85}],
            "topics": [{"name": "Topic Name", "confidence": 0.8}],
            "relationships": [{"from": "Entity A", "to": "Entity B", "type": "Type", "weight": 0.9}]
          }
        `;
        const response = await model.call([
          new SystemMessage('Extract structured semantic intelligence strictly as JSON.'),
          new HumanMessage(extractionPrompt),
        ]);
        const raw = typeof response.content === 'string' ? response.content : JSON.stringify(response.content);
        data = JSON.parse(raw);
      } catch (err: any) {
        const unavailable = isLlmUnavailable(err);
        reason = unavailable ? 'llm_unavailable' : 'llm_error';
        if (!allowFallback) {
          // An upgrade pass that cannot reach the model leaves the packet as it was.
          return { success: true, entityCount: 0, fallback: true, reason, upgraded: false };
        }
        console.warn('[SemanticEngine] LLM failure, using fallback:', err?.message);
        isFallback = true;
        data = runFallbackExtraction(text, { entities: ENTITY_LIMIT, topics: TOPIC_LIMIT, relationships: RELATIONSHIP_LIMIT });
      }

      const rawEntities = (Array.isArray(data?.entities) ? data.entities : [])
        .map((e: any) => ({ name: String(e?.name ?? '').trim(), type: normalizeEntityType(e?.type), confidence: clamp01(e?.confidence) }))
        .filter((e: any) => e.name.length > 0)
        .slice(0, ENTITY_LIMIT);
      const rawRelationships = (Array.isArray(data?.relationships) ? data.relationships : []).slice(0, RELATIONSHIP_LIMIT);

      // 6. This packet's earlier contribution is replaced, never added to.
      await ReconciliationEngine.removePacketContribution(db, packetId, testRunId);

      // 7. Entities. AI entities below the threshold are dropped; fallback entities are kept, flagged.
      const processedEntities: any[] = [];
      for (const e of rawEntities) {
        if (!isFallback && e.confidence < CONFIDENCE_THRESHOLD) continue;
        const recon = await ReconciliationEngine.reconcile(
          { name: e.name, type: e.type, confidence: e.confidence, testRunId, packetId, fallback: isFallback },
          db,
        );
        processedEntities.push({ name: e.name, type: e.type, confidence: e.confidence, entity_id: recon.entityId, verified: recon.verified, fallback: isFallback });
      }

      // 8. Relationships. AI: verified when both ends are verified, otherwise parked as a pending edge.
      //    Fallback: unverified co-mention rows, flagged by type.
      const findKept = (name: string) => processedEntities.find((e) => e.name.toLowerCase() === name.toLowerCase());
      for (const rel of rawRelationships) {
        const fromName = String(rel?.from ?? '').trim();
        const toName = String(rel?.to ?? '').trim();
        if (!fromName || !toName) continue;
        if (isFallback) {
          const fromEnt = processedEntities.find((e) => e.name === fromName);
          const toEnt = processedEntities.find((e) => e.name === toName);
          if (!fromEnt || !toEnt || fromEnt.entity_id === toEnt.entity_id) continue;
          await upsertRelationship(db, {
            fromId: fromEnt.entity_id, toId: toEnt.entity_id, type: 'co_mentioned',
            confidence: clamp01(rel?.weight ?? FALLBACK_REL_CONFIDENCE), verified: false, packetId, testRunId,
          });
          continue;
        }
        const weight = clamp01(rel?.weight);
        if (weight < CONFIDENCE_THRESHOLD) continue;
        const relType = normalizeRelationType(rel?.type);
        const fromEnt = findKept(fromName);
        const toEnt = findKept(toName);
        if (fromEnt?.verified && toEnt?.verified) {
          await upsertRelationship(db, {
            fromId: fromEnt.entity_id, toId: toEnt.entity_id, type: relType,
            confidence: weight, verified: true, packetId, testRunId,
          });
        } else {
          await db.pendingEdge.create({
            data: {
              from_temp: fromName.toLowerCase(),
              to_temp: toName.toLowerCase(),
              type: relType,
              confidence: weight,
              source_chunk_id: packetId,
              test_run_id: testRunId,
            },
          });
        }
      }

      // 9. Topics and intents. AI topics keep the 0.7 threshold; fallback topics are kept, flagged.
      const topics = (Array.isArray(data?.topics) ? data.topics : [])
        .map((t: any) => ({ name: String(t?.name ?? t?.topic ?? '').trim(), confidence: clamp01(t?.confidence ?? 0.5), fallback: isFallback || undefined }))
        .filter((t: any) => t.name.length > 0 && (isFallback || t.confidence >= CONFIDENCE_THRESHOLD));
      const intents = (Array.isArray(data?.intents) ? data.intents : []).slice(0, INTENT_LIMIT);

      // 10. Object confidence is the mean of the kept entities; status follows the kept content.
      const kept = processedEntities;
      const objectConfidence = isFallback
        ? FALLBACK_OBJECT_CONFIDENCE
        : kept.length > 0 ? kept.reduce((sum, e) => sum + e.confidence, 0) / kept.length : 0;
      const verificationStatus = !isFallback && kept.some((e) => e.verified) ? 'verified' : 'unverified';

      await db.semanticObject.create({
        data: {
          packet_id: packetId,
          entities: kept.map((e) => ({ name: e.name, type: e.type, confidence: e.confidence, entity_id: e.entity_id, fallback: e.fallback })),
          intents,
          topics,
          confidence: objectConfidence,
          verification_status: verificationStatus,
          fallback: isFallback,
          source_type: isFallback ? 'fallback' : 'llm',
          model: isFallback ? 'rule-based' : jobClient?.lastModel ?? (options.llmClient ? 'injected' : 'gpt-4o-mini'),
          test_run_id: testRunId,
          processing_state: 'complete',
        },
      });

      // 11. Promotion: any parked edge across the test run whose ends are now verified.
      await ReconciliationEngine.promotePendingEdges(testRunId, db);

      return {
        success: true,
        entityCount: kept.length,
        fallback: isFallback,
        reason,
        upgraded: !isFallback,
      };
    } catch (error: any) {
      console.error('[SemanticEngine] Failure:', error);
      throw error;
    } finally {
      if (locked) await this.releaseLock(packetId, db);
    }
  }
}

