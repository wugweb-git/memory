import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { refreshLabel, REFRESH_FIELD, REFRESH_REASON } from '../../src/lib/persona/refresh-status.ts';
import { describeReason } from '../../src/lib/persona/rebuild-log.ts';

// R13 · the last daily refresh result, shown above the /persona timeline.

const day = (iso: string) => new Date(iso).toLocaleDateString();

describe('refreshLabel: the newest daily refresh result', () => {
  it('says when the last refresh that changed the persona ran', () => {
    const at = '2026-12-05T09:00:00Z';
    assert.equal(refreshLabel({ outcome: 'updated', at, lastEvidenceAt: at }), `Updated on ${day(at)}`);
  });

  it('a skipped run with no new writing names the date of the last writing', () => {
    const at = '2026-12-07T09:00:00Z';
    const last = '2026-12-01T10:00:00Z';
    assert.equal(
      refreshLabel({ outcome: 'no_new_evidence', at, lastEvidenceAt: last }),
      `Skipped: no new writing since ${day(last)}`,
    );
  });

  it('a skipped run that finds AI-written text says so', () => {
    const at = '2026-12-07T09:00:00Z';
    assert.equal(refreshLabel({ outcome: 'ai_contamination_detected', at, lastEvidenceAt: null }), 'Skipped: text looked AI-written');
  });

  it('other skips and failures are named plainly', () => {
    const at = '2026-12-07T09:00:00Z';
    assert.equal(refreshLabel({ outcome: 'insufficient_source_text', at, lastEvidenceAt: null }), 'Skipped: not enough writing yet');
    assert.equal(refreshLabel({ outcome: 'weak_evidence', at, lastEvidenceAt: null }), 'Skipped: not enough evidence yet');
    assert.equal(refreshLabel({ outcome: 'error', at, lastEvidenceAt: null }), `Failed on ${day(at)}, will retry tomorrow`);
  });

  it('with no refresh on record, says so', () => {
    assert.equal(refreshLabel(null), 'No daily refresh has run yet');
  });
});

describe('job markers show as Daily refresh, not the raw tag', () => {
  it('the refresh status row and the evidence marker both read as Daily refresh', () => {
    assert.equal(describeReason(`${REFRESH_REASON}`), 'Daily refresh');
    assert.equal(describeReason('scheduled_evolution:0123abcd'), 'Daily refresh');
    assert.equal(REFRESH_FIELD, 'refresh_status');
  });
});
