-- Additive only (the database is shared with another app). This migration:
--   * adds per-stage retry state to memory_packets (L1 embedding, L2 processing,
--     L2.5 semantic), replacing the shared attempt_count for the pipeline;
--   * adds source_type to semantic_objects (fallback already exists there);
--   * ensures fallback + source_type exist on graph_entities (already in schema);
--   * adds the timestamp / stage indexes the health and stale-lock queries use;
--   * creates the pgvector HNSW cosine index on embeddings, if the table exists.
-- No DROP, no ALTER TYPE, no UPDATE of existing rows. Every new column has a default
-- or is nullable, so existing rows and existing readers are unaffected.

-- 1) Per-stage retry state on memory_packets
ALTER TABLE "memory_packets"
  ADD COLUMN IF NOT EXISTS "embedding_attempt_count" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "embedding_next_retry_at" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "processing_attempt_count" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "processing_next_retry_at" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "semantic_attempt_count" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "semantic_next_retry_at" TIMESTAMP(3);

-- 2) Semantic fallback marker and source type
ALTER TABLE "semantic_objects"
  ADD COLUMN IF NOT EXISTS "fallback" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "source_type" TEXT NOT NULL DEFAULT 'llm';

ALTER TABLE "graph_entities"
  ADD COLUMN IF NOT EXISTS "fallback" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "source_type" TEXT NOT NULL DEFAULT 'llm';

-- 3) Indexes for the 7-day fallback share and for stale L2 / L2.5 lock detection
CREATE INDEX IF NOT EXISTS "semantic_objects_timestamp_idx" ON "semantic_objects" ("timestamp");
CREATE INDEX IF NOT EXISTS "memory_packets_processing_status_locked_at_idx" ON "memory_packets" ("processing_status", "locked_at");

-- 4) pgvector HNSW cosine index (M2 R14). Guarded: no embeddings.embedding vector
--    column means nothing to index, so the block only notices and skips.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = current_schema()
      AND table_name = 'embeddings'
      AND column_name = 'embedding'
      AND udt_name = 'vector'
  ) THEN
    CREATE EXTENSION IF NOT EXISTS vector;
    CREATE INDEX IF NOT EXISTS "embeddings_embedding_hnsw_cosine_idx"
      ON "embeddings" USING hnsw ("embedding" vector_cosine_ops);
  ELSE
    RAISE NOTICE 'embeddings.embedding (vector) not found; HNSW index skipped';
  END IF;
END $$;
