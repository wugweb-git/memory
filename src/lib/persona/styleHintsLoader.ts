import { postgres } from '@/lib/db/postgres';
import { IDENTITY_CONFIG } from '@/config/identity';
import { buildStyleHints, mergeHintTraits } from './styleHints';
import { appendFixedVoiceRules } from './voice/fixedRules';
import { coveredPoints, type PersonaPoint } from './voice/precedence';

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
  deps: {
    loadPersona?: (userId: string, timeoutMs: number, covered: ReadonlySet<PersonaPoint>) => Promise<string>;
    env?: Record<string, string | undefined>;
  } = {},
): Promise<string> {
  const loadPersona = deps.loadPersona ?? loadPersonaStyleHints;
  const env = deps.env ?? process.env;
  // A hint on a point a confirmed rule covers is left out (owner ruling, 2026-12-07).
  return appendFixedVoiceRules(await loadPersona(userId, timeoutMs, coveredPoints(env)), env);
}

async function loadPersonaStyleHints(
  userId: string,
  timeoutMs: number,
  covered: ReadonlySet<PersonaPoint>,
): Promise<string> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const work = (async () => {
      // One trait store (R12): behavioral_traits holds rebuild and brain feedback traits.
      const [profile, behavioral] = await Promise.all([
        postgres.personaProfile.findUnique({ where: { userId } }),
        postgres.behavioralTrait.findMany({ where: { userId }, orderBy: { confidence: 'desc' }, take: 24 }),
      ]);
      return buildStyleHints({
        confidenceScore: profile?.confidenceScore,
        communicationStyle: profile?.communicationStyle,
        writingStyle: profile?.writingStyle,
        traits: mergeHintTraits(
          behavioral.map((b) => ({ traitName: b.traitName, traitValue: b.traitValue, confidence: b.confidence })),
        ),
      }, { covered });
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
