/**
 * Voice skill bridge: read the wugweb-voice skill's own files (IP6).
 *
 * The skill folder in the site repo is the master copy of the approved rules
 * (owner ruling R-002). These parsers turn its Markdown into plain data so the
 * app never hand-copies a list again:
 *  - `references/words.md`: the fenced lists (spelling, banned words, proper nouns);
 *  - `SKILL.md`: the numbered fixed owner rules;
 *  - `references/voice.md`: the confirmed rules, the slots waiting on samples and
 *    the candidates C-01 and on, each with its label and source;
 *  - `references/corpus.md`: the owner's rulings (R-xxx) and the outside proposals
 *    (P-xx).
 *
 * Pure: every function takes the file text and returns data. Reading the files is
 * the job of `scripts/sync-voice-skill.ts` and of the drift test, which only read
 * and never write to the skill.
 */

export interface SkillWordLists {
  spelling: Record<string, string>;
  bannedConfirmed: string[];
  bannedCandidate: string[];
  properNouns: string[];
}

export interface SkillFixedRule {
  /** V-01 and on, matched by position against the confirmed table in voice.md. */
  id: string;
  text: string;
}

export interface SkillTableRule {
  id: string;
  text: string;
  /** The label cell as written, for example "confirmed (owner standing rule)". */
  label: string;
  modes?: string;
}

export interface SkillCandidate {
  id: string;
  text: string;
  source: string;
  status: string;
}

export interface SkillSlot {
  area: string;
  status: string;
}

export interface SkillRuling {
  id: string;
  date: string;
  said: string;
  effect: string;
  where: string;
}

export interface SkillProposal {
  id: string;
  date: string;
  proposal: string;
  effect: string;
  source: string;
}

export interface SkillSnapshot {
  version: string;
  words: SkillWordLists;
  fixedRules: SkillFixedRule[];
  confirmed: SkillTableRule[];
  waitingOnSamples: SkillSlot[];
  candidates: SkillCandidate[];
  rulings: SkillRuling[];
  proposals: SkillProposal[];
}

/** Lines of the first fenced block with this info string, trimmed, blanks dropped. */
export function fencedBlock(md: string, info: string): string[] {
  const m = md.match(new RegExp('```' + info + '\\n([\\s\\S]*?)```'));
  if (!m) return [];
  return m[1].split('\n').map((l) => l.trim()).filter(Boolean);
}

export function parseWordsMd(md: string): SkillWordLists {
  const spelling: Record<string, string> = {};
  for (const line of fencedBlock(md, 'spelling')) {
    const [us, gb] = line.split('=').map((s) => s.trim().toLowerCase());
    if (us && gb) spelling[us] = gb;
  }
  return {
    spelling,
    bannedConfirmed: fencedBlock(md, 'banned-confirmed').map((w) => w.toLowerCase()),
    bannedCandidate: fencedBlock(md, 'banned-candidate').map((w) => w.toLowerCase()),
    properNouns: fencedBlock(md, 'proper-nouns'),
  };
}

/** Text of one `## Heading` section, up to the next `## `. Empty when absent. */
export function section(md: string, heading: string): string {
  const lines = md.split('\n');
  const start = lines.findIndex((l) => l.trim() === `## ${heading}`);
  if (start < 0) return '';
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => /^## /.test(l));
  return (end < 0 ? rest : rest.slice(0, end)).join('\n');
}

/** Rows of the first Markdown table in a block of text, header row first, cells trimmed. */
export function tableRows(text: string): string[][] {
  const rows: string[][] = [];
  let seen = false;
  for (const line of text.split('\n')) {
    if (/^\|/.test(line)) {
      seen = true;
      if (!/^\|\s*-{3}/.test(line)) rows.push(line.split('|').slice(1, -1).map((c) => c.trim()));
    } else if (seen) break;
  }
  return rows;
}

/** Inline code ticks and bold marks removed, spaces collapsed. */
const plain = (s: string) => s.replace(/`/g, '').replace(/\*\*/g, '').replace(/\s+/g, ' ').trim();

/** The numbered list under "## Fixed owner rules" in SKILL.md. IDs follow the list order. */
export function parseFixedRules(skillMd: string): SkillFixedRule[] {
  const lines = skillMd.split('\n');
  const start = lines.findIndex((l) => /^## Fixed owner rules/.test(l));
  if (start < 0) return [];
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => /^## /.test(l));
  return (end < 0 ? rest : rest.slice(0, end))
    .map((l) => l.match(/^(\d+)\.\s+(.*)$/))
    .filter((m): m is RegExpMatchArray => !!m)
    .map((m) => ({ id: `V-${m[1].padStart(2, '0')}`, text: plain(m[2]) }));
}

export function parseVoiceMd(md: string): Pick<SkillSnapshot, 'confirmed' | 'waitingOnSamples' | 'candidates'> {
  const confirmed = tableRows(section(md, 'Confirmed'))
    .slice(1)
    .filter((r) => /^V-\d+/.test(r[0]))
    .map((r) => ({ id: r[0], text: plain(r[1]), label: plain(r[2]), modes: plain(r[3] ?? '') }));
  const waitingOnSamples = tableRows(section(md, 'Observed'))
    .slice(1)
    .filter((r) => r[0] && r[0] !== 'Area')
    .map((r) => ({ area: plain(r[0]), status: plain(r[1] ?? '') }));
  // Open candidates and, since the owner's rulings of 2026-12-07, the settled ones in
  // their own table (same columns; the last one is the outcome). Both are kept so the
  // record of where a rule came from is never lost.
  const candidateTable = (heading: string) =>
    tableRows(section(md, heading))
      .slice(1)
      .filter((r) => /^C-\d+/.test(r[0]))
      .map((r) => ({ id: r[0], text: plain(r[1]), source: plain(r[2]), status: plain(r[3] ?? '') }));
  const candidates = [...candidateTable('Candidates'), ...candidateTable('Settled candidates')].sort((x, y) =>
    x.id.localeCompare(y.id),
  );
  return { confirmed, waitingOnSamples, candidates };
}

export function parseCorpusMd(md: string): Pick<SkillSnapshot, 'rulings' | 'proposals'> {
  const rulings = tableRows(section(md, 'Owner edits and rulings'))
    .slice(1)
    .filter((r) => /^R-\d+/.test(r[0]))
    .map((r) => ({ id: r[0], date: r[1], said: plain(r[2]), effect: plain(r[3]), where: plain(r[4] ?? '') }));
  const proposals = tableRows(section(md, 'Proposals, not rulings'))
    .slice(1)
    .filter((r) => /^P-\d+/.test(r[0]))
    .map((r) => ({ id: r[0], date: r[1], proposal: plain(r[2]), effect: plain(r[3]), source: plain(r[4] ?? '') }));
  return { rulings, proposals };
}

export function parseMetadataVersion(json: string): string {
  try {
    const v = (JSON.parse(json) as { version?: unknown }).version;
    return typeof v === 'string' ? v : 'unknown';
  } catch {
    return 'unknown';
  }
}

export interface SkillFiles {
  skillMd: string;
  voiceMd: string;
  wordsMd: string;
  corpusMd: string;
  metadataJson: string;
}

/** Everything the app takes from the skill, from the five files' text. */
export function parseSkill(files: SkillFiles): SkillSnapshot {
  return {
    version: parseMetadataVersion(files.metadataJson),
    words: parseWordsMd(files.wordsMd),
    fixedRules: parseFixedRules(files.skillMd),
    ...parseVoiceMd(files.voiceMd),
    ...parseCorpusMd(files.corpusMd),
  };
}

/** Relative paths of the files `parseSkill` reads, inside the skill folder. */
export const SKILL_FILE_PATHS: Record<keyof SkillFiles, string> = {
  skillMd: 'SKILL.md',
  voiceMd: 'references/voice.md',
  wordsMd: 'references/words.md',
  corpusMd: 'references/corpus.md',
  metadataJson: 'metadata.json',
};
