-- MANUAL APPLY REQUIRED: apply this to Neon by hand (e.g. `prisma db execute`); it is not run automatically.
-- Additive only: the voice ledger (Module 6, section 10A: IP5, SK7, SK8, IP10).
-- Creates three new tables and their indexes; no other table is altered or dropped.
-- CreateTable
CREATE TABLE IF NOT EXISTS "voice_samples" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "mode" TEXT NOT NULL,
    "editStatus" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'in_use',
    "wordCount" INTEGER NOT NULL,
    "source" TEXT NOT NULL,
    "writtenAt" TIMESTAMP(3),
    "derived" BOOLEAN NOT NULL DEFAULT false,
    "content" TEXT NOT NULL,
    "contentHash" TEXT NOT NULL,
    "gateAiProbability" DOUBLE PRECISION NOT NULL,
    "gateFlagged" BOOLEAN NOT NULL,
    "gateCheckedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "removedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "voice_samples_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "voice_blind_tests" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "mode" TEXT NOT NULL,
    "testedAt" TIMESTAMP(3) NOT NULL,
    "items" INTEGER NOT NULL,
    "result" TEXT NOT NULL,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "voice_blind_tests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "voice_export_snapshots" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "evidenceKey" TEXT NOT NULL,
    "trigger" TEXT NOT NULL,
    "snapshot" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "voice_export_snapshots_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "voice_samples_userId_mode_status_idx" ON "voice_samples"("userId", "mode", "status");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "voice_samples_userId_contentHash_key" ON "voice_samples"("userId", "contentHash");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "voice_blind_tests_userId_mode_testedAt_idx" ON "voice_blind_tests"("userId", "mode", "testedAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "voice_export_snapshots_userId_createdAt_idx" ON "voice_export_snapshots"("userId", "createdAt");

