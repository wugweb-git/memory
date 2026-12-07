import { runTextLLM } from "../cognitive/llm";
import { loadPersonaContext, resolvePersona } from "./persona";
import { postgres } from "../db/postgres";
import { enforcePersonaStyle } from "@/lib/persona/style";
import { draftStyleFor, lengthRuleFor } from "./draft-style";
import { resolveDraftLength } from "@/lib/persona/adaptive-defaults";
import { getAdaptiveUiContext } from "@/lib/adaptive-ui/context";
import { persistFingerprint } from "@/lib/persona/fingerprint";
import { summariseVoiceCheck } from "@/lib/persona/voice/reportOnly";
import { recordProvenance } from "@/lib/provenance/ledger";

export type OutputPlatform = "linkedin" | "blog" | "memo" | "medium" | "portfolio" | "x" | "facebook" | "substack" | "behance" | "dribbble" | "other";

const PLATFORM_CONSTRAINTS: Record<OutputPlatform, string> = {
  linkedin: "Punchy, use hooks, high signal-to-noise ratio, structured with line breaks, max 250 words.",
  blog: "In-depth, structured with headings, comprehensive, long-form narrative.",
  memo: "Compressed strategy notes, executive style, bulleted, focus on 'Next Actions'.",
  medium: "In-depth article with clear sections, thoughtful tone, suitable for Medium.",
  portfolio: "Professional case-study style suitable for a portfolio or personal site.",
  x: "Plain text, one sharp idea, no hashtags spam; each post under 280 characters, a short thread only when needed.",
  facebook: "Conversational page post, a few short paragraphs, no more than two hashtags.",
  substack: "Newsletter essay in markdown with a clear title, short sections and a personal, conversational voice.",
  behance: "Project write-up for a design portfolio: a title, a short description of the problem, process and outcome.",
  dribbble: "Short shot description: a title and one or two plain sentences about what was designed and why.",
  other: "Professional and concise.",
};

export function normalizeOutputPlatform(platform: string): OutputPlatform {
  const p = platform.toLowerCase();
  if (p in PLATFORM_CONSTRAINTS) return p as OutputPlatform;
  return "other";
}

/**
 * Generates an external artifact from a decision using the Digital Twin persona.
 * Rule: NO content without decisionId.
 */
export async function generateArtifact(params: {
  userId: string;
  decisionId: string;
  sourceContent: string;
  platform: OutputPlatform;
}) {
  const { userId, decisionId, sourceContent } = params;
  const platform = normalizeOutputPlatform(params.platform);

  if (!decisionId) {
    throw new Error("CORE RULE VIOLATION: NO content without decision_id");
  }

  // 1. Resolve Persona (L4): loaded once, used for the prompt and the style pass.
  const persona = await loadPersonaContext(userId);
  const personaPrompt = await resolvePersona(userId, persona);
  // Saved output length is the default; it never exceeds the platform cap.
  const adaptive = await getAdaptiveUiContext(userId);
  const length = resolveDraftLength(adaptive.preferredOutputLength, platform);
  const communication = (persona.profile?.communicationStyle ?? {}) as Record<string, unknown>;
  const directness = typeof communication.directness === "number" ? communication.directness : null;

  // 2. Build Generation Prompt
  const prompt = `
    You are the Output Engine of the Identity Prism OS.
    Transform the internal L3 decision below into a ${platform.toUpperCase()} post.

    PERSONA ENFORCEMENT (L4 DIGITAL TWIN):
    ${personaPrompt}

    DECISION MATERIAL (L3):
    "${sourceContent}"

    RULES:
    1. Adopt the user's voice PERFECTLY.
    2. SHORT sentences only.
    3. NO FLUFF. NO generic "hooks" or corporate "In today's world" intros.
    4. DIRECT, high-signal tone.
    5. The output must be ready to publish immediately.
    6. Platform Rules: ${PLATFORM_CONSTRAINTS[platform]}
${lengthRuleFor(platform, length.words)}

    OUTPUT:
    Return only the content of the post. No markdown headers. No commentary.
  `;

  // 3. Execute LLM (text mode — prose output, not JSON)
  const rawContent = await runTextLLM(prompt);
  const styled = enforcePersonaStyle({
    content: rawContent,
    ...draftStyleFor(platform, { confidence: persona.profile?.confidenceScore ?? 0.5, directness }),
  });
  const content = styled.content;
  const fingerprint = await persistFingerprint({ userId, text: content, sourceType: "output", sourceId: decisionId });
  // Voice check, report only: the draft is never blocked, rewritten or delayed by it.
  const voiceCheck = summariseVoiceCheck(content);

  // 4. Store in Postgres (Neon)
  const log = await postgres.outputLog.create({
    data: {
      userId,
      decisionId,
      platform,
      content: content,
      status: "draft",
      personaSnapshot: { timestamp: new Date(), source: "L4_active", fingerprint, voiceCheck } as any
    }
  });

  // 5. Provenance ledger (best-effort; recordProvenance never throws)
  await recordProvenance({ userId, subjectType: "output", subjectId: log.id, text: log.content, source: "output_generator" });

  return {
    output_id: log.id,
    content: log.content,
    platform: log.platform,
    voice_check: voiceCheck,
    style_adjustments: styled.changes,
  };
}
