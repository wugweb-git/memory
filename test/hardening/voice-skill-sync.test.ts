import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { parseSkill, parseWordsMd, parseFixedRules, parseVoiceMd, parseCorpusMd } from '../../src/lib/persona/voice/skillSource.ts';
import { findVoiceSkillDir, readSkillFiles } from '../../src/lib/persona/voice/skillLocate.ts';
import { VOICE_SKILL_SNAPSHOT } from '../../src/lib/persona/voice/generated/skill.generated.ts';
import { BRITISH_SPELLING_PAIRS, FILLER_WORD_CANDIDATES, PROPER_NOUNS, FILLER_WORDS_CONFIRMED } from '../../src/lib/persona/voice/words.ts';

// IP6: the app's copy of the skill's lists is generated from the skill, and this fails when they drift.

const WORDS = [
  '## Spelling', '```spelling', 'color = colour', 'program = programme', '```', '',
  '## Banned words (confirmed)', '```banned-confirmed', '```', '',
  '## Banned words (candidate)', '```banned-candidate', 'Pivotal', 'synergy', '```', '',
  '## Proper nouns', '```proper-nouns', 'Wugweb', 'Cloudflare', '```',
].join('\n');

describe('skill source parsers (fixture text)', () => {
  it('reads the fenced lists, lower-casing the banned words', () => {
    const w = parseWordsMd(WORDS);
    assert.deepEqual(w.spelling, { color: 'colour', program: 'programme' });
    assert.deepEqual(w.bannedConfirmed, []);
    assert.deepEqual(w.bannedCandidate, ['pivotal', 'synergy']);
    assert.deepEqual(w.properNouns, ['Wugweb', 'Cloudflare']);
  });

  it('reads the numbered fixed owner rules from SKILL.md, stopping at the next heading', () => {
    const md = '## Fixed owner rules (confirmed, always on)\n\nText.\n\n1. British English.\n2. Sentence case.\n\n## Rule labels\n\n3. not me\n';
    assert.deepEqual(parseFixedRules(md), [
      { id: 'V-01', text: 'British English.' },
      { id: 'V-02', text: 'Sentence case.' },
    ]);
  });

  it('reads confirmed rules, waiting slots and candidates with their labels', () => {
    const md = [
      '## Confirmed', '', '| ID | Rule | Label | Modes |', '| --- | --- | --- | --- |',
      '| V-01 | British English | confirmed (owner standing rule) | All |',
      '## Observed', '', '| Area | Status |', '| --- | --- |', '| Vocabulary | Waiting on samples |',
      '## Candidates', '', '| ID | Candidate | Source | Status |', '| --- | --- | --- | --- |',
      '| C-01 | Active voice | doc | Waiting on ruling |',
    ].join('\n');
    const v = parseVoiceMd(md);
    assert.equal(v.confirmed[0].id, 'V-01');
    assert.equal(v.confirmed[0].label, 'confirmed (owner standing rule)');
    assert.equal(v.waitingOnSamples[0].area, 'Vocabulary');
    assert.equal(v.candidates[0].id, 'C-01');
  });

  it('reads rulings and proposals from corpus.md', () => {
    const md = [
      '## Owner edits and rulings', '', '| ID | Date | What | Rule | Source |', '| --- | --- | --- | --- | --- |',
      '| R-011 | 2026-12-07 | "voice includes" | Scope | coordinator |', '',
      '## Proposals, not rulings', '', '| ID | Date | Proposed | Would do | Source |', '| --- | --- | --- | --- | --- |',
      '| P-01 | 2026-12-07 | Confirm C-01 | Four rules | outside |',
    ].join('\n');
    const c = parseCorpusMd(md);
    assert.equal(c.rulings[0].id, 'R-011');
    assert.equal(c.proposals[0].id, 'P-01');
  });

  it('parseSkill reads the version from metadata.json', () => {
    const snap = parseSkill({ skillMd: '', voiceMd: '', wordsMd: '', corpusMd: '', metadataJson: '{"version":"9.9.9"}' });
    assert.equal(snap.version, '9.9.9');
  });
});

describe('the app copy of the skill does not drift (IP6)', () => {
  const dir = findVoiceSkillDir(process.cwd());
  const present = !!dir && existsSync(dir);

  it('the generated snapshot matches the skill folder, file for file', { skip: !present && 'wugweb-voice skill not found beside this repo' }, () => {
    const fresh = parseSkill(readSkillFiles(dir as string));
    assert.deepEqual(
      VOICE_SKILL_SNAPSHOT,
      fresh,
      'the skill has changed since the app last synced. Run: npx tsx scripts/sync-voice-skill.ts',
    );
  });

  it('the hand-held word lists in words.ts match the generated skill lists', () => {
    assert.deepEqual(BRITISH_SPELLING_PAIRS, VOICE_SKILL_SNAPSHOT.words.spelling);
    assert.deepEqual([...FILLER_WORD_CANDIDATES], VOICE_SKILL_SNAPSHOT.words.bannedCandidate);
    assert.deepEqual([...FILLER_WORDS_CONFIRMED], VOICE_SKILL_SNAPSHOT.words.bannedConfirmed);
    assert.deepEqual([...PROPER_NOUNS], VOICE_SKILL_SNAPSHOT.words.properNouns);
  });
});
