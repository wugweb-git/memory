import { postgres } from "@/lib/db/postgres";
import { appendFixedVoiceRules } from "@/lib/persona/voice/fixedRules";
import { coveredPoints } from "@/lib/persona/voice/precedence";
import { buildPersonaBlock, type PersonaBlockInput } from "./persona-block";

export type PersonaContext = PersonaBlockInput & {
  profile: Awaited<ReturnType<typeof postgres.personaProfile.findUnique>>;
};

/** Input of the pure prompt renderer: the persona rows, as loaded. */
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
 * Pure: the persona block as plain instructions (see persona-block.ts), followed by
 * the owner's fixed voice rules as their own block (see fixedRules.ts;
 * `VOICE_FIXED_RULES=off` leaves the rules out and the block is then unchanged).
 */
export function renderPersonaPrompt(
  data: PersonaPromptData,
  env: Record<string, string | undefined> = process.env,
): string {
  // A persona line on a point a confirmed rule covers is left out (owner ruling, 2026-12-07).
  return appendFixedVoiceRules(buildPersonaBlock(data, { covered: coveredPoints(env) }), env);
}

/** Resolves the Layer 4 Digital Twin persona for a user, with the fixed voice rules. */
export async function resolvePersona(userId: string, context?: PersonaContext): Promise<string> {
  const ctx = context ?? (await loadPersonaContext(userId));
  return renderPersonaPrompt(ctx);
}
