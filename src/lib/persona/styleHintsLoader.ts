import { postgres } from '@/lib/db/postgres';
import { IDENTITY_CONFIG } from '@/config/identity';
import { buildStyleHints } from './styleHints';
import { appendFixedVoiceRules } from './voice/fixedRules';

/**
 * Loads L4 persona and returns the STYLE HINTS block followed by the owner's fixed
 * voice rules in their own block. The fixed rules sit outside the STYLE HINTS
 * character cap and are returned even on timeout/error/no persona, because they
 * do not depend on the persona. With `VOICE_FIXED_RULES=off` this returns exactly
 * what it did before: the hints, or '' on timeout/error/no persona.
 * Never throws; never waits longer than timeoutMs.
 */
export async function loadStyleHints(
  userId: string = IDENTITY_CONFIG.DEFAULT_USER_ID,
  timeoutMs = 800,
): Promise<string> {
  return appendFixedVoiceRules(await loadPersonaStyleHints(userId, timeoutMs));
}

async function loadPersonaStyleHints(userId: string, timeoutMs: number): Promise<string> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const work = (async () => {
      const [profile, traits] = await Promise.all([
        postgres.personaProfile.findUnique({ where: { userId } }),
        postgres.traitScore.findMany({ where: { userId } }),
      ]);
      return buildStyleHints({
        confidenceScore: profile?.confidenceScore,
        communicationStyle: profile?.communicationStyle,
        writingStyle: profile?.writingStyle,
        traits: traits.map((t) => ({ trait: t.trait, score: t.score, confidence: t.confidence })),
      });
    })();
    work.catch(() => {});
    const timeout = new Promise<string>((resolve) => {
      timer = setTimeout(() => resolve(''), timeoutMs);
    });
    return await Promise.race([work, timeout]);
  } catch {
    return '';
  } finally {
    if (timer) clearTimeout(timer);
  }
}
