/**
 * Voice skill bridge: the word lists.
 *
 * Mirrors the fenced blocks of the wugweb-voice skill's `references/words.md`
 * as read on 2026-12-07. The skill file is the source: when a list changes
 * there, change it here to match. Pure data, no I/O.
 *
 *  - Spelling pairs: mechanical British spelling (confirmed owner rule).
 *  - Confirmed filler words: sixteen, by the owner's ruling R-015 (2026-12-07).
 *    The output check reports each as a breach of V-05.
 *  - Filler-word candidates: two the owner chose not to ban ("innovative",
 *    "sophisticated"). They are raised as questions. They are never flagged as
 *    failures and never removed from text.
 *  - Proper nouns: kept as written, so the heading-case check does not flag them.
 */

/** US spelling -> British spelling. */
export const BRITISH_SPELLING_PAIRS: Readonly<Record<string, string>> = {
  color: 'colour',
  colors: 'colours',
  colored: 'coloured',
  favorite: 'favourite',
  behavior: 'behaviour',
  behaviors: 'behaviours',
  organization: 'organisation',
  organizations: 'organisations',
  organize: 'organise',
  organized: 'organised',
  centralize: 'centralise',
  centralized: 'centralised',
  optimize: 'optimise',
  optimized: 'optimised',
  optimization: 'optimisation',
  prioritize: 'prioritise',
  prioritized: 'prioritised',
  customize: 'customise',
  customized: 'customised',
  realize: 'realise',
  recognize: 'recognise',
  analyze: 'analyse',
  analyzed: 'analysed',
  utilize: 'use',
  center: 'centre',
  centers: 'centres',
  program: 'programme',
  programs: 'programmes',
  catalog: 'catalogue',
  dialog: 'dialogue',
  license: 'licence',
  defense: 'defence',
  traveling: 'travelling',
  modeling: 'modelling',
  labeled: 'labelled',
  canceled: 'cancelled',
  gray: 'grey',
};

/** Words the owner has confirmed as filler (R-015). */
export const FILLER_WORDS_CONFIRMED: readonly string[] = [
  'pivotal',
  'robust',
  'seamless',
  'meticulous',
  'holistic',
  'cutting-edge',
  'leverage',
  'empower',
  'unlock',
  'world-class',
  'state-of-the-art',
  'game-changing',
  'revolutionary',
  'best-in-class',
  'next-generation',
  'synergy',
];

/** Candidates the owner has not banned. Flag as questions only; never auto-remove. */
export const FILLER_WORD_CANDIDATES: readonly string[] = [
  'innovative',
  'sophisticated',
];

/** Proper nouns and terms kept as written. */
export const PROPER_NOUNS: readonly string[] = [
  'Wugweb',
  'British',
  'English',
  'Vedanshu',
  'NTUC',
  'iCube',
  'LinkedIn',
  'Behance',
  'Dribbble',
  'Notion',
  'Sanity',
  'Cloudflare',
  'GPT',
  'Cursor',
  'Claude',
  'Strategy',
  'Brand',
  'Experience',
  'Engineering',
  'Growth',
  'Operations',
];
