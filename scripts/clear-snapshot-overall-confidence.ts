/**
 * One-off, run by the owner: take the overall persona confidence out of stored
 * voice export snapshots (table voice_export_snapshots).
 *
 * Owner ruling, 2026-12-07: "Clear the figure in old rows".
 *
 *   npx tsx scripts/clear-snapshot-overall-confidence.ts           dry run: counts only, changes nothing
 *   npx tsx scripts/clear-snapshot-overall-confidence.ts --write   removes the keys from the stored JSON
 *
 * It removes exactly three things inside each row's `snapshot` JSON and nothing else:
 * style.confidenceScore, confidence.overallPersonaScore, and confidenceDelta on each
 * timeline entry (see src/lib/persona/voice/snapshotScrub.ts). No row is deleted, no
 * other column is written, and the persona's own tables are not touched.
 *
 * It prints counts only: never a row's contents, a user ID or the connection string.
 * Safe to run twice: a second run finds nothing to remove.
 * Needs the same database setting the app uses, read from the environment.
 */

import 'dotenv/config';
import { addScrubCounts, emptyScrubCounts, scrubOverallConfidence } from '../src/lib/persona/voice/snapshotScrub';

const WRITE = process.argv.slice(2).includes('--write');
const BATCH = 200;

async function main() {
  const { postgres } = await import('../src/lib/db/postgres');
  let total = emptyScrubCounts();
  let rows = 0;
  let holding = 0;
  let written = 0;
  let cursor: string | undefined;

  try {
    for (;;) {
      const batch: Array<{ id: string; snapshot: unknown }> = await postgres.voiceExportSnapshot.findMany({
        select: { id: true, snapshot: true },
        orderBy: { id: 'asc' },
        take: BATCH,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      });
      if (batch.length === 0) break;
      for (const row of batch) {
        rows += 1;
        const result = scrubOverallConfidence(row.snapshot);
        if (!result.changed) continue;
        holding += 1;
        total = addScrubCounts(total, result.removed);
        if (WRITE) {
          await postgres.voiceExportSnapshot.update({ where: { id: row.id }, data: { snapshot: result.snapshot as object } });
          written += 1;
        }
      }
      cursor = batch[batch.length - 1].id;
    }
  } finally {
    await postgres.$disconnect();
  }

  console.log(`Stored snapshots read: ${rows}`);
  console.log(`Rows holding the overall figure: ${holding}`);
  console.log(`  style.confidenceScore: ${total.styleConfidenceScore}`);
  console.log(`  confidence.overallPersonaScore: ${total.overallPersonaScore}`);
  console.log(`  timeline confidenceDelta entries: ${total.timelineConfidenceDelta}`);
  console.log(WRITE ? `Rows rewritten: ${written}` : 'Dry run: nothing was changed. Add --write to remove them.');
}

main().catch((err) => {
  // The message only: an error object can carry the connection string.
  console.error(`Failed: ${err instanceof Error ? err.name : 'error'}`);
  process.exit(1);
});
