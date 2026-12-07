import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  FIXED_VOICE_RULES,
  FIXED_VOICE_RULES_ENV,
  FIXED_VOICE_RULES_HEADING,
  appendFixedVoiceRules,
  buildFixedVoiceRulesBlock,
  fixedVoiceRulesEnabled,
} from '../../src/lib/persona/voice/fixedRules.ts';
import { renderPersonaPrompt } from '../../src/lib/output/persona.ts';
import { buildPersonaBlock } from '../../src/lib/output/persona-block.ts';
import { coveredPoints } from '../../src/lib/persona/voice/precedence.ts';
import { STYLE_HINT_MAX_CHARS, buildStyleHints } from '../../src/lib/persona/styleHints.ts';
import { loadStyleHints } from '../../src/lib/persona/styleHintsLoader.ts';
import { checkVoiceOutput, DEFAULT_VOICE_CHECK_LISTS } from '../../src/lib/persona/voice/outputCheck.ts';
import {
  BRITISH_SPELLING_PAIRS,
  FILLER_WORDS_CONFIRMED,
  FILLER_WORD_CANDIDATES,
  PROPER_NOUNS,
} from '../../src/lib/persona/voice/words.ts';

const ON = {};
const OFF = { [FIXED_VOICE_RULES_ENV]: 'off' };
const EMPTY = { profile: null, patterns: [], traits: [] };
const FULL = {
  profile: { displayName: 'Owner', communicationStyle: { directness: 0.8 }, writingStyle: { usesBullets: true }, decisionStyle: {} },
  patterns: [{ patternType: 'tone', patternValue: { directness: 0.8 } }],
  traits: [{ traitName: 'directness', traitValue: 0.7, confidence: 0.6 }],
};

describe('fixed owner rules', () => {
  it('holds the eighteen confirmed rules, V-01 to V-18', () => {
    assert.deepEqual(FIXED_VOICE_RULES.map((r) => r.id), Array.from({ length: 18 }, (_, i) => `V-${String(i + 1).padStart(2, '0')}`));
    assert.match(FIXED_VOICE_RULES[9].text, /^Prefer active voice/);
    assert.match(FIXED_VOICE_RULES[16].text, /^Lead with the problem/);
    const text = FIXED_VOICE_RULES.map((r) => r.text).join(' ');
    for (const re of [/British English/, /Sentence case for headings, labels and buttons/, /No em or en dashes/, /ranges out/, /Never invent a number, quote or fact/, /No filler words/, /One voice/]) {
      assert.match(text, re);
    }
    assert.doesNotMatch(text, /[–—]/, 'the rules keep their own dash rule');
  });

  it('is on by default and off by one env flag', () => {
    assert.equal(FIXED_VOICE_RULES_ENV, 'VOICE_FIXED_RULES');
    assert.equal(fixedVoiceRulesEnabled(ON), true);
    assert.equal(fixedVoiceRulesEnabled({ VOICE_FIXED_RULES: 'on' }), true);
    for (const v of ['off', 'OFF', '0', 'false']) assert.equal(fixedVoiceRulesEnabled({ VOICE_FIXED_RULES: v }), false, v);
    assert.equal(buildFixedVoiceRulesBlock(OFF), '');
    assert.equal(appendFixedVoiceRules('x', OFF), 'x');
    assert.equal(appendFixedVoiceRules('', OFF), '');
  });

  it('builds one clearly named block', () => {
    const block = buildFixedVoiceRulesBlock(ON);
    assert.ok(block.startsWith(FIXED_VOICE_RULES_HEADING));
    assert.equal(block.split('\n').length, 19);
    assert.equal(appendFixedVoiceRules('', ON), block);
    assert.equal(appendFixedVoiceRules('x', ON), `x\n\n${block}`);
  });
});

describe('persona prompt block', () => {
  it('keeps the base persona as the fallback, then adds the fixed rules', () => {
    const out = renderPersonaPrompt(EMPTY, ON);
    // With the fixed rules on, fallback parts a confirmed rule covers are left out (owner, 2026-12-07).
    assert.match(out, /^BASE PERSONALITY:\nTone: Professional, punchy, high-signal\.\nFormat: Max 2 sentences per paragraph\./);
    assert.doesNotMatch(out, /Guardrails:|zero fluff|Short sentences\./);
    assert.ok(out.endsWith(buildFixedVoiceRulesBlock(ON)));
    const off = renderPersonaPrompt(EMPTY, OFF);
    assert.match(off, /^BASE PERSONALITY:\nTone: Professional, punchy, high-signal, zero fluff\./);
    assert.match(off, /Guardrails: Do not use generic motivational quotes, passive voice, corporate buzzwords\./);
  });

  it('adds the fixed rules after the digital twin profile (plain instructions, R6)', () => {
    const out = renderPersonaPrompt(FULL, ON);
    assert.match(out, /^DIGITAL TWIN PROFILE\nDisplay name: Owner\./);
    assert.match(out, /Lead with the action\. Use imperative verbs\./);
    assert.doesNotMatch(out, /0\.7|\{/);
    assert.ok(out.indexOf(FIXED_VOICE_RULES_HEADING) > out.indexOf('DIGITAL TWIN PROFILE'));
    assert.doesNotMatch(out, /Formatting:|Guardrails:/, 'IP8: candidate lines are fallback only');
    for (const r of FIXED_VOICE_RULES) assert.ok(out.includes(r.text), r.id);
  });

  it('is unchanged when switched off', () => {
    for (const data of [EMPTY, FULL]) {
      const off = renderPersonaPrompt(data, OFF);
      assert.equal(off, buildPersonaBlock(data));
      assert.doesNotMatch(off, /FIXED VOICE RULES/);
      const on = buildPersonaBlock(data, { covered: coveredPoints(ON) });
      assert.equal(renderPersonaPrompt(data, ON), `${on}\n\n${buildFixedVoiceRulesBlock(ON)}`);
    }
  });
});

describe('style hints with fixed rules', () => {
  const hints = buildStyleHints({ confidenceScore: 0.7, communicationStyle: { tone: 'direct' } });

  it('leaves the STYLE HINTS builder and its cap alone', () => {
    assert.match(hints, /^STYLE HINTS/);
    assert.ok(hints.length <= STYLE_HINT_MAX_CHARS);
    assert.doesNotMatch(hints, /FIXED VOICE RULES/);
    assert.equal(buildStyleHints(null), '');
  });

  it('puts the fixed rules outside the cap, in their own block, even with no persona', () => {
    const block = buildFixedVoiceRulesBlock(ON);
    assert.equal(appendFixedVoiceRules(hints, ON), `${hints}\n\n${block}`);
    assert.equal(appendFixedVoiceRules(buildStyleHints(null), ON), block);
    assert.equal(appendFixedVoiceRules(hints, OFF), hints);
  });

  it('the loader appends them to whatever the persona lookup returned', async () => {
    const block = buildFixedVoiceRulesBlock(ON);
    const seen: Array<[string, number]> = [];
    const loadPersona = async (userId: string, timeoutMs: number) => { seen.push([userId, timeoutMs]); return hints; };
    assert.equal(await loadStyleHints('u1', 50, { loadPersona, env: ON }), `${hints}\n\n${block}`);
    assert.deepEqual(seen, [['u1', 50]]);
    assert.equal(await loadStyleHints('u1', 50, { loadPersona: async () => '', env: ON }), block, 'rules even when no persona loads');
    assert.equal(await loadStyleHints('u1', 50, { loadPersona, env: OFF }), hints, 'unchanged when switched off');
    assert.equal(await loadStyleHints('u1', 50, { loadPersona: async () => '', env: OFF }), '');
  });
});

describe('word lists', () => {
  it('holds spelling pairs, candidates and proper nouns', () => {
    assert.equal(BRITISH_SPELLING_PAIRS.color, 'colour');
    assert.equal(BRITISH_SPELLING_PAIRS.organization, 'organisation');
    assert.equal(Object.keys(BRITISH_SPELLING_PAIRS).length, 37);
    assert.deepEqual([...FILLER_WORD_CANDIDATES], ['innovative', 'sophisticated']);
    assert.ok(PROPER_NOUNS.includes('Wugweb') && PROPER_NOUNS.includes('LinkedIn'));
  });

  it('holds the sixteen filler words the owner banned (R-015)', () => {
    assert.equal(FILLER_WORDS_CONFIRMED.length, 16);
    for (const w of ['seamless', 'robust', 'leverage', 'synergy']) assert.ok(FILLER_WORDS_CONFIRMED.includes(w), w);
    assert.ok(!FILLER_WORDS_CONFIRMED.includes('innovative'));
  });
});

describe('checkVoiceOutput', () => {
  const rules = (text: string) => checkVoiceOutput(text).reasons.map((r) => r.rule);

  it('passes clean British copy', () => {
    const r = checkVoiceOutput('## How we organised the launch\n\nWe shipped in 3 to 5 weeks. The colour system held.');
    assert.deepEqual(r, { result: 'pass', pass: true, reasons: [], questions: [] });
  });

  it('fails on em and en dashes, spaced hyphens and hyphen ranges', () => {
    assert.deepEqual(rules('We shipped it — fast.'), ['V-03 no em or en dashes']);
    assert.deepEqual(rules('Pages 3–5 changed.'), ['V-03 no em or en dashes']);
    assert.match(checkVoiceOutput('Pages 3–5 changed.').reasons[0].proposed ?? '', /write the range out/);
    assert.deepEqual(rules('We shipped it - fast.'), ['V-03 no em or en dashes']);
    assert.deepEqual(rules('It took 3-5 weeks.'), ['V-03 ranges written out']);
    assert.equal(checkVoiceOutput('It took 3-5 weeks.').reasons[0].proposed, '3 to 5');
  });

  it('does not flag bullets, compound words or dates', () => {
    assert.equal(checkVoiceOutput('- first point\n- second point\nA well-made, plain-spoken page on 2026-12-07.').pass, true);
  });

  it('fails on US spellings and proposes the British one', () => {
    const r = checkVoiceOutput('We Optimized the color of the center panel.');
    assert.equal(r.result, 'fail');
    assert.deepEqual(r.reasons.map((x) => [x.found, x.proposed, x.line]), [['color', 'colour', 1], ['Optimized', 'optimised', 1], ['center', 'centre', 1]]);
  });

  it('fails on a title-case heading, sparing proper nouns, acronyms and "I"', () => {
    const bad = checkVoiceOutput('# How We Built The Portal');
    assert.equal(bad.pass, false);
    assert.equal(bad.reasons[0].rule, 'V-02 sentence case');
    assert.equal(bad.reasons[0].proposed, 'lower case: We, Built, The, Portal');
    assert.equal(checkVoiceOutput('## What I learned at NTUC about LinkedIn and the API').pass, true);
    assert.equal(checkVoiceOutput('Not A Heading, Just A Line.').pass, true);
  });

  it('fails on a banned filler word, with its ending', () => {
    const r = checkVoiceOutput('A seamless, robust flow that leverages the platform.');
    assert.equal(r.pass, false);
    assert.deepEqual(r.reasons.map((q) => q.found).sort(), ['leverages', 'robust', 'seamless']);
    assert.ok(r.reasons.every((q) => q.label === 'confirmed' && q.rule.startsWith('V-05')));
  });

  it('reports candidate words as questions and never fails on them', () => {
    const r = checkVoiceOutput('An innovative, sophisticated flow.');
    assert.equal(r.pass, true);
    assert.deepEqual(r.questions.map((q) => q.found).sort(), ['innovative', 'sophisticated']);
    assert.ok(r.questions.every((q) => q.label === 'candidate'));
  });

  it('fails on a filler word only once it is confirmed', () => {
    const lists = { ...DEFAULT_VOICE_CHECK_LISTS, fillerConfirmed: ['seamless'], fillerCandidates: [] };
    const r = checkVoiceOutput('A seamless flow.', lists);
    assert.equal(r.result, 'fail');
    assert.equal(r.reasons[0].rule, 'V-05 no filler words');
  });

  it('skips code and never changes the text', () => {
    const text = 'Set `color: red` here.\n```\nconst center = 3-5; // —\n```\nDone.';
    const before = text;
    assert.equal(checkVoiceOutput(text).pass, true);
    assert.equal(text, before);
  });
});
