import { postgres } from "@/lib/db/postgres";
import { appendFixedVoiceRules } from "@/lib/persona/voice/fixedRules";

export interface PersonaPromptData {
  profile: { displayName?: string | null; communicationStyle?: unknown; writingStyle?: unknown; decisionStyle?: unknown } | null;
  patterns: Array<{ patternType?: string | null; patternValue?: unknown }>;
  traits: Array<{ traitName: string; traitValue: number; confidence: number }>;
}

/**
 * Resolves the Layer 4 Digital Twin persona for a user.
 * Combines traits, positioning, and style patterns into a prompt fragment.
 */
export async function resolvePersona(userId: string): Promise<string> {
  const [profile, patterns, traits] = await Promise.all([
    postgres.personaProfile.findUnique({ where: { userId } }),
    postgres.communicationPattern.findMany({ where: { userId }, take: 10, orderBy: { createdAt: "desc" } }),
    postgres.behavioralTrait.findMany({ where: { userId }, orderBy: { confidence: "desc" }, take: 6 }),
  ]);
  return renderPersonaPrompt({ profile, patterns, traits });
}

/**
 * Pure: the persona prompt fragment, followed by the owner's fixed voice rules as
 * their own block (see fixedRules.ts; `VOICE_FIXED_RULES=off` leaves the block out
 * and the fragment is then exactly what it was before).
 */
export function renderPersonaPrompt(
  data: PersonaPromptData,
  env: Record<string, string | undefined> = process.env,
): string {
  return appendFixedVoiceRules(renderPersonaFragment(data), env);
}

function renderPersonaFragment({ profile, patterns, traits }: PersonaPromptData): string {
  // Default "Digital Twin" base if no L4 data exists
  const basePersona = {
    tone: "Professional, punchy, high-signal, zero fluff.",
    formatting: "Short sentences. Max 2 sentences per paragraph. Structured with clean dividers.",
    banned_concepts: ["generic motivational quotes", "passive voice", "corporate buzzwords"],
  };

  if (!profile && patterns.length === 0 && traits.length === 0) {
    return `
BASE PERSONALITY:
Tone: ${basePersona.tone}
Format: ${basePersona.formatting}
Guardrails: Do not use ${basePersona.banned_concepts.join(", ")}.
    `.trim();
  }

  return `
DIGITAL TWIN PROFILE:
Display Name: ${profile?.displayName || "N/A"}
Communication Style: ${JSON.stringify(profile?.communicationStyle || {})}
Writing Style: ${JSON.stringify(profile?.writingStyle || {})}
Decision Style: ${JSON.stringify(profile?.decisionStyle || {})}

WRITING STYLE PATTERNS:
${patterns.map((s) => `- ${s.patternType}: ${JSON.stringify(s.patternValue || {})}`).join("\n")}

CORE TRAITS:
${traits.map((t) => `- ${t.traitName}: ${t.traitValue} (Confidence: ${t.confidence})`).join("\n")}

ENFORCEMENT RULES:
1. Adopt the style patterns above as primary linguistic markers.
2. Maintain the tone described in core traits.
3. Formatting: ${basePersona.formatting}
  `.trim();
}
