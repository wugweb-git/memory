/**
 * Voice skill bridge: the mechanical check on generated output.
 *
 * Mirrors the mechanical part of the wugweb-voice skill's `scripts/check.mjs`:
 * dashes and ranges (V-03), US spellings (V-01), heading case (V-02) and
 * confirmed filler words (V-05). Filler-word candidates come back as questions
 * for the owner, never as failures.
 *
 * It reports. It does not block, rewrite or remove anything, and nothing calls
 * it in the generation path until the owner says so. A pass means "nothing
 * detected", not "proven on voice". Pure, no I/O.
 */

import { VOICE_SKILL_SNAPSHOT, VOICE_SKILL_SYNCED_ON } from './generated/skill.generated';
import { buildVoiceRegistry, isConfirmedRule, type VoiceRule } from './ruleRegistry';
import {
  BRITISH_SPELLING_PAIRS,
  FILLER_WORDS_CONFIRMED,
  FILLER_WORD_CANDIDATES,
  PROPER_NOUNS,
} from './words';

export interface VoiceCheckFinding {
  line: number;
  /** Rule ID and name, for example "V-03 no em or en dashes". */
  rule: string;
  label: 'confirmed' | 'candidate';
  found: string;
  proposed?: string;
  note?: string;
}

export interface VoiceCheckResult {
  result: 'pass' | 'fail';
  pass: boolean;
  /** Why it failed: one entry per breach of a confirmed rule. */
  reasons: VoiceCheckFinding[];
  /** Candidate words, to ask the owner about. They never fail the check. */
  questions: VoiceCheckFinding[];
}

export interface VoiceCheckLists {
  spelling: Readonly<Record<string, string>>;
  fillerConfirmed: readonly string[];
  fillerCandidates: readonly string[];
  properNouns: readonly string[];
}

export const DEFAULT_VOICE_CHECK_LISTS: VoiceCheckLists = {
  spelling: BRITISH_SPELLING_PAIRS,
  fillerConfirmed: FILLER_WORDS_CONFIRMED,
  fillerCandidates: FILLER_WORD_CANDIDATES,
  properNouns: PROPER_NOUNS,
};

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Code is not visible copy: fenced blocks and inline code are blanked, line numbers kept. */
function stripCode(text: string): string[] {
  let inFence = false;
  return text.split('\n').map((line) => {
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      return '';
    }
    if (inFence) return '';
    return line.replace(/`[^`]*`/g, (m) => ' '.repeat(m.length));
  });
}

/** The app's rule registry, built from the skill snapshot as last synced. */
export const DEFAULT_VOICE_RULES: readonly VoiceRule[] = buildVoiceRegistry(VOICE_SKILL_SNAPSHOT, VOICE_SKILL_SYNCED_ON);

/**
 * Check a draft. Only rules labelled confirmed and in force can fail it (IP3).
 * A finding under any other label is returned as a question for the owner.
 */
export function checkVoiceOutput(
  text: string,
  lists: VoiceCheckLists = DEFAULT_VOICE_CHECK_LISTS,
  rules: readonly VoiceRule[] = DEFAULT_VOICE_RULES,
): VoiceCheckResult {
  const reasons: VoiceCheckFinding[] = [];
  const questions: VoiceCheckFinding[] = [];
  const properNouns = new Set(lists.properNouns);

  stripCode(String(text ?? '')).forEach((raw, i) => {
    const line = i + 1;
    if (!raw.trim()) return;

    // V-03: em and en dashes.
    for (const m of raw.matchAll(/[—–]/g)) {
      const at = m.index ?? 0;
      const found = raw.slice(Math.max(0, at - 20), at + 21).trim();
      reasons.push({
        line,
        rule: 'V-03 no em or en dashes',
        label: 'confirmed',
        found,
        proposed: /\d\s*[–—]\s*\d/.test(found) ? 'write the range out ("3 to 5")' : 'rewrite as two sentences, a comma or a colon',
      });
    }
    // V-03: a spaced hyphen used as a dash.
    for (const m of raw.matchAll(/\S - \S/g)) {
      const at = m.index ?? 0;
      reasons.push({
        line,
        rule: 'V-03 no em or en dashes',
        label: 'confirmed',
        found: raw.slice(Math.max(0, at - 15), at + 18).trim(),
        proposed: 'a spaced hyphen reads as a dash; rewrite',
      });
    }
    // V-03: hyphen ranges such as "3-5". Dates and longer numbers are skipped.
    for (const m of raw.matchAll(/(?<![\d-])\d{1,3}-\d{1,3}(?![\d-])/g)) {
      const [a, b] = m[0].split('-');
      reasons.push({ line, rule: 'V-03 ranges written out', label: 'confirmed', found: m[0], proposed: `${a} to ${b}` });
    }

    // V-01: US spellings.
    for (const [us, gb] of Object.entries(lists.spelling)) {
      for (const m of raw.matchAll(new RegExp(`\\b${escapeRe(us)}\\b`, 'gi'))) {
        reasons.push({
          line,
          rule: 'V-01 British English',
          label: 'confirmed',
          found: m[0],
          proposed: gb,
          ...(us === 'program' || us === 'programs' ? { note: 'keep "program" for software code' } : {}),
        });
      }
    }

    // V-05: confirmed filler words fail; candidates are questions only.
    for (const w of lists.fillerConfirmed) {
      for (const m of raw.matchAll(new RegExp(`\\b${escapeRe(w.toLowerCase())}\\w*\\b`, 'gi'))) {
        reasons.push({ line, rule: 'V-05 no filler words', label: 'confirmed', found: m[0], proposed: 'cut or say the plain thing' });
      }
    }
    for (const w of lists.fillerCandidates) {
      for (const m of raw.matchAll(new RegExp(`\\b${escapeRe(w.toLowerCase())}\\w*\\b`, 'gi'))) {
        questions.push({
          line,
          rule: 'V-05 candidate word',
          label: 'candidate',
          found: m[0],
          note: 'on the candidate list, not ruled on; ask the owner, do not remove',
        });
      }
    }

    // V-02: sentence case, Markdown headings only.
    const h = raw.match(/^\s{0,3}#{1,6}\s+(.*)$/);
    if (h) {
      const words = h[1].replace(/[()[\]"“”'‘’,.;!?]/g, ' ').split(/\s+/).filter(Boolean);
      const caps = words.slice(1).filter((w) => {
        const bare = w.replace(/:$/, '');
        if (!/^[A-Z]/.test(bare)) return false;
        if (bare === 'I') return false;
        if (/^[A-Z0-9]{2,}s?$/.test(bare)) return false; // acronyms
        if (/\d/.test(bare)) return false;
        return !properNouns.has(bare);
      });
      if (caps.length) {
        reasons.push({
          line,
          rule: 'V-02 sentence case',
          label: 'confirmed',
          found: h[1].trim(),
          proposed: `lower case: ${caps.join(', ')}`,
          note: 'heuristic; a proper noun not in the list can trip it',
        });
      }
    }
  });

  // Only confirmed rules may fail a draft (IP3). Anything else is asked, not flagged.
  const flagged: VoiceCheckFinding[] = [];
  for (const f of reasons) {
    const id = f.rule.slice(0, 4);
    if (isConfirmedRule(rules, id)) flagged.push(f);
    else questions.push({ ...f, label: 'candidate', note: `${id} is not confirmed in the registry; asked, not flagged` });
  }
  const pass = flagged.length === 0;
  return { result: pass ? 'pass' : 'fail', pass, reasons: flagged, questions };
}
