/**
 * Voice skill bridge: the sixteen kinds of piece ("modes").
 *
 * Same keys, same order, as the wugweb-voice skill (`references/modes.md`).
 * Four were added by the owner's ruling R-013 (2026-12-07): service-page, one-liner,
 * critique, strategic.
 * There is one voice; a mode is a setting of it, never a second voice.
 * Pure data, no I/O.
 */

export const VOICE_MODES = [
  { key: 'case-study', name: 'Case study page' },
  { key: 'card', name: 'Card and tile' },
  { key: 'deck', name: 'Deck slide' },
  { key: 'linkedin-post', name: 'LinkedIn post' },
  { key: 'carousel', name: 'Carousel' },
  { key: 'captions', name: 'Behance and Dribbble captions' },
  { key: 'interface', name: 'Interface wording' },
  { key: 'chat', name: 'Quick chat and reply' },
  { key: 'email', name: 'Email' },
  { key: 'formal', name: 'Formal document' },
  { key: 'spoken', name: 'Spoken answer' },
  { key: 'service-page', name: 'Service page' },
  { key: 'one-liner', name: 'One-liner' },
  { key: 'critique', name: 'Product and UX critique' },
  { key: 'strategic', name: 'Strategic and technical writing' },
  { key: 'translated', name: 'Translated copy' },
] as const;

export type VoiceModeKey = (typeof VOICE_MODES)[number]['key'];

export const VOICE_MODE_KEYS: readonly VoiceModeKey[] = VOICE_MODES.map((m) => m.key);

export function isVoiceModeKey(value: unknown): value is VoiceModeKey {
  return typeof value === 'string' && (VOICE_MODE_KEYS as readonly string[]).includes(value);
}
