/**
 * Voice skill bridge: the fixed owner rules.
 *
 * Eighteen rules the owner confirmed. V-01 to V-06 come from his standing rules.
 * V-07 to V-18 he confirmed on 2026-12-07 (rulings R-013 and R-014 in the skill's
 * ledger). None is drawn from samples. They apply to all visible copy. Same wording and IDs as the
 * wugweb-voice skill (`SKILL.md` "Fixed owner rules", `references/voice.md`).
 * One voice: Wugweb and the owner write as one (owner, 2026-11-16 and 2026-12-07).
 *
 * Switch: set the env var `VOICE_FIXED_RULES=off` (or `0` / `false`) to leave the
 * block out of every prompt; the prompts are then exactly what they were before.
 * Pure, no I/O beyond reading that one env var.
 */

export const FIXED_VOICE_RULES = [
  { id: 'V-01', text: 'British English.' },
  { id: 'V-02', text: 'Sentence case for headings, labels and buttons.' },
  { id: 'V-03', text: 'No em or en dashes. Write ranges out ("3 to 5").' },
  { id: 'V-04', text: 'Never invent a number, quote or fact. A claim needs a screen, a sourced number or a named fact.' },
  { id: 'V-05', text: 'No filler words.' },
  { id: 'V-06', text: 'One voice: Wugweb and the owner write as one. A kind of piece is a setting of that voice, never a second voice.' },
  { id: 'V-07', text: "Answer first: say what was built or decided before the background." },
  { id: 'V-08', text: "Short, whole sentences. No paragraph that says the same thing twice." },
  { id: 'V-09', text: "Plain words: plain English, written for one reader." },
  { id: 'V-10', text: "Prefer active voice and name the doer when known and relevant. Passive is allowed where it fits." },
  { id: 'V-11', text: "Credit honestly: say who did what." },
  { id: 'V-12', text: "No unexplained jargon. Technical and trade terms are fine when the audience and context warrant them and they add meaning." },
  { id: 'V-13', text: "Use words that describe systems, relationships and outcomes, not decorative or hype-driven language." },
  { id: 'V-14', text: "Claim only what can be shown. No superlative without evidence. Extends V-04." },
  { id: 'V-15', text: "Tone: a senior practitioner explaining what was built and why, to a peer." },
  { id: 'V-16', text: "No motivational or guru language, no AI evangelism, no cleverness for its own sake." },
  { id: 'V-17', text: "Lead with the problem, not the service." },
  { id: 'V-18', text: "Say something useful before selling. Specific capabilities and outcomes over adjectives. A headline states an idea, it does not only name a section." },
] as const;

export const FIXED_VOICE_RULES_ENV = 'VOICE_FIXED_RULES';
export const FIXED_VOICE_RULES_HEADING = 'FIXED VOICE RULES (confirmed by the owner; always apply; these outrank any style preference):';

/** True unless `VOICE_FIXED_RULES` is set to off, 0 or false. */
export function fixedVoiceRulesEnabled(env: Record<string, string | undefined> = process.env): boolean {
  const v = (env[FIXED_VOICE_RULES_ENV] ?? '').trim().toLowerCase();
  return !(v === 'off' || v === '0' || v === 'false');
}

/** The rules as one prompt block, or '' when switched off. */
export function buildFixedVoiceRulesBlock(env: Record<string, string | undefined> = process.env): string {
  if (!fixedVoiceRulesEnabled(env)) return '';
  return [FIXED_VOICE_RULES_HEADING, ...FIXED_VOICE_RULES.map((r, i) => `${i + 1}. ${r.text}`)].join('\n');
}

/** Appends the fixed rules to a prompt fragment as their own block. No change when switched off. */
export function appendFixedVoiceRules(fragment: string, env: Record<string, string | undefined> = process.env): string {
  const block = buildFixedVoiceRulesBlock(env);
  if (!block) return fragment;
  return fragment ? `${fragment}\n\n${block}` : block;
}
