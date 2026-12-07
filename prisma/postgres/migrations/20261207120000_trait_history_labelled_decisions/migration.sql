-- Module 6 · L4 twin (10-DR1, 10-DR2). Additive only: two new tables, three
-- indexes; no existing table or column is touched. Not applied to Neon by the
-- session that wrote it: the owner applies it.
-- CreateTable
CREATE TABLE "trait_history" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "traitName" TEXT NOT NULL,
    "traitValue" DOUBLE PRECISION NOT NULL,
    "confidence" DOUBLE PRECISION NOT NULL,
    "evidenceCount" INTEGER NOT NULL,
    "source" TEXT,
    "rebuildId" TEXT,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "trait_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "labelled_decisions" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "options" JSONB NOT NULL,
    "choice" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "decidedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "labelled_decisions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "trait_history_userId_traitName_recordedAt_idx" ON "trait_history"("userId", "traitName", "recordedAt");

-- CreateIndex
CREATE INDEX "trait_history_rebuildId_idx" ON "trait_history"("rebuildId");

-- CreateIndex
CREATE INDEX "labelled_decisions_userId_decidedAt_idx" ON "labelled_decisions"("userId", "decidedAt");

