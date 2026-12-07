import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { staleCommunicationPatternIds } from '../../src/lib/persona/pattern-cleanup.ts';

describe('communication pattern cleanup', () => {
  it('marks every row except the newest per type as stale', () => {
    const rows = [
      { id: 'a', patternType: 'structure', createdAt: new Date('2026-12-03') },
      { id: 'b', patternType: 'structure', createdAt: new Date('2026-11-03') },
      { id: 'c', patternType: 'tone', createdAt: new Date('2026-12-01') },
      { id: 'd', patternType: 'structure', createdAt: new Date('2026-10-03') },
      { id: 'e', patternType: 'tone', createdAt: new Date('2026-09-01') },
    ];
    assert.deepEqual(staleCommunicationPatternIds(rows).sort(), ['b', 'd', 'e']);
  });

  it('keeps everything when each type has one row', () => {
    const rows = [
      { id: 'a', patternType: 'structure', createdAt: new Date('2026-12-03') },
      { id: 'c', patternType: 'tone', createdAt: new Date('2026-12-01') },
    ];
    assert.deepEqual(staleCommunicationPatternIds(rows), []);
  });

  it('treats a missing type as its own group', () => {
    const rows = [
      { id: 'a', patternType: null, createdAt: new Date('2026-12-03') },
      { id: 'b', patternType: null, createdAt: new Date('2026-12-01') },
    ];
    assert.deepEqual(staleCommunicationPatternIds(rows), ['b']);
  });
});
