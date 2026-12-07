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
 * Needs the same database setting the app uses, read from the environment
 * (`.env`, or `.env.local` when there is no `.env`).
 *
 * It also prints how many drafts and published outputs the database holds, so the
 * owner can tell which database it is talking to: the drafts count should match
 * the Drafts tab of Output studio on the live site (that tab lists at most 50).
 */

import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { config as loadEnv } from 'dotenv';

// Settings come from `.env`, or from `.env.local` when there is no `.env`. Only the
// file is loaded: no path contents and no variable are ever printed.
const ENV_FILE = ['.env', '.env.local'].map((f) => resolve(process.cwd(), f)).find((f) => existsSync(f));
if (ENV_FILE) loadEnv({ path: ENV_FILE });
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
  let drafts = 0;
  let published = 0;

  try {
    // Size only, to tell databases apart. The same table and status the Drafts tab
    // lists (outputLog, status "draft"), and the rows behind the output history.
    drafts = await postgres.outputLog.count({ where: { status: 'draft' } });
    published = await postgres.publishedOutput.count();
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

  console.log(`Drafts in this database: ${drafts}`);
  console.log(`Published outputs in this database: ${published}`);
  console.log('Compare these with Output studio on the live site: if they differ, this is not the production database.');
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
