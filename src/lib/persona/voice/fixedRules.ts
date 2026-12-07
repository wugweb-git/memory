/**
 * Voice skill bridge: the fixed owner rules.
 *
 * Six rules the owner confirmed. They come from his standing rules, not from
 * samples, and apply to all visible copy. Same wording and IDs as the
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
