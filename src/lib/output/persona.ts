import { postgres } from "@/lib/db/postgres";
import { appendFixedVoiceRules } from "@/lib/persona/voice/fixedRules";
import { buildPersonaBlock, type PersonaBlockInput } from "./persona-block";

export type PersonaContext = PersonaBlockInput & {
  profile: Awaited<ReturnType<typeof postgres.personaProfile.findUnique>>;
};

/** The rows the persona prompt is built from (kept as a name for the voice tests). */
export type PersonaPromptData = PersonaBlockInput;

/**
 * Loads the Layer 4 rows once. The generator uses the same context for the prompt
 * and for the style pass, so the persona is read a single time per draft.
 */
export async function loadPersonaContext(userId: string): Promise<PersonaContext> {
  const [profile, patterns, traits] = await Promise.all([
    postgres.personaProfile.findUnique({ where: { userId } }),
    // Take more than the newest ten so every pattern type is present; dedupe happens in the block.
    postgres.communicationPattern.findMany({ where: { userId }, take: 50, orderBy: { createdAt: "desc" } }),
    postgres.behavioralTrait.findMany({ where: { userId }, orderBy: { confidence: "desc" }, take: 6 }),
  ]);
  return { profile, patterns, traits };
}

/**
 * Pure: the persona as plain instructions (persona-block.ts), followed by the
 * owner's fixed voice rules as their own block (voice/fixedRules.ts).
 * `VOICE_FIXED_RULES=off` leaves the fixed block out.
 */
export function renderPersonaPrompt(
  data: PersonaPromptData,
  env: Record<string, string | undefined> = process.env,
): string {
  return appendFixedVoiceRules(buildPersonaBlock(data), env);
}

/** Resolves the Layer 4 persona for a draft prompt. */
export async function resolvePersona(userId: string, context?: PersonaContext): Promise<string> {
  const ctx = context ?? (await loadPersonaContext(userId));
  return renderPersonaPrompt(ctx);
}
