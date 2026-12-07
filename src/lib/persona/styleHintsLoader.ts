import { postgres } from '@/lib/db/postgres';
import { IDENTITY_CONFIG } from '@/config/identity';
import { buildStyleHints, mergeHintTraits } from './styleHints';

/**
 * Loads L4 persona and returns a STYLE HINTS block, or '' on timeout/error/no persona.
 * Never throws; never waits longer than timeoutMs.
 */
export async function loadStyleHints(
  userId: string = IDENTITY_CONFIG.DEFAULT_USER_ID,
  timeoutMs = 800,
): Promise<string> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const work = (async () => {
      // Read both trait stores: rebuild traits (behavioral_traits) used to never reach chat.
      const [profile, traitScores, behavioral] = await Promise.all([
        postgres.personaProfile.findUnique({ where: { userId } }),
        postgres.traitScore.findMany({ where: { userId } }),
        postgres.behavioralTrait.findMany({ where: { userId }, orderBy: { confidence: 'desc' }, take: 24 }),
      ]);
      return buildStyleHints({
        confidenceScore: profile?.confidenceScore,
        communicationStyle: profile?.communicationStyle,
        writingStyle: profile?.writingStyle,
        traits: mergeHintTraits(
          traitScores.map((t) => ({ trait: t.trait, score: t.score, confidence: t.confidence })),
          behavioral.map((b) => ({ traitName: b.traitName, traitValue: b.traitValue, confidence: b.confidence })),
        ),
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
