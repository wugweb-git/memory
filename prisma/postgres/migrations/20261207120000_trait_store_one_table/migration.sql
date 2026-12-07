-- MANUAL APPLY REQUIRED: this migration is NOT applied automatically. Apply it
-- by hand to Neon (psql / Neon SQL editor) once the owner approves.
-- R12, owner ruling 10-DR4: one trait store. Additive and data only: no table,
-- column or index changes. Copies the brain feedback traits from "trait_scores"
-- into "behavioral_traits" (mapping in src/lib/persona/trait-store.ts):
--   trait -> "traitName", score -> "traitValue", confidence -> confidence,
--   occurrences -> "evidenceCount", "sourceLayer" = 'brain_feedback',
--   "createdAt" and "updatedAt" kept.
-- A row already in "behavioral_traits" for the same user and trait wins
-- (ON CONFLICT DO NOTHING), so re-running it changes nothing.
-- "trait_scores" is left in place, unread; dropping it is a later, approved step.
INSERT INTO "behavioral_traits"
  ("id", "userId", "traitName", "traitValue", "confidence", "evidenceCount", "sourceLayer", "createdAt", "updatedAt")
SELECT
  gen_random_uuid()::text,
  ts."userId",
  ts."trait",
  ts."score",
  ts."confidence",
  ts."occurrences",
  'brain_feedback',
  ts."createdAt",
  ts."updatedAt"
FROM "trait_scores" ts
WHERE ts."trait" IN ('founder_drive', 'system_thinking', 'momentum', 'alignment_feedback')
ON CONFLICT ("userId", "traitName") DO NOTHING;
