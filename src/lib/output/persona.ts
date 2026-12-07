import { postgres } from "@/lib/db/postgres";
import { buildPersonaBlock, type PersonaBlockInput } from "./persona-block";

export type PersonaContext = PersonaBlockInput & {
  profile: Awaited<ReturnType<typeof postgres.personaProfile.findUnique>>;
};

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
 * Resolves the Layer 4 Digital Twin persona for a user as plain instructions.
 * See persona-block.ts for the mapping from measures to instructions.
 */
export async function resolvePersona(userId: string, context?: PersonaContext): Promise<string> {
  const ctx = context ?? (await loadPersonaContext(userId));
  return buildPersonaBlock(ctx);
}
