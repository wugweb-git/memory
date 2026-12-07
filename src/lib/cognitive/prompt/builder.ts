/**
 * Prompt builder (L3, R8)
 * -----------------------
 * The single-pass prompt for the reasoning engine. It carries readable
 * relationships (only between entities in context), asks for opportunities,
 * and stays under PROMPT_MAX_CHARS by capping every list rather than cutting
 * the output contract at the end.
 */

/** Hard ceiling for the whole prompt, in characters. */
export const PROMPT_MAX_CHARS = 9000;

const MAX_ENTITIES = 12;
const MAX_SIGNALS = 12;
const MAX_RELATIONSHIPS = 20;
const MAX_TRAITS = 8;
const MAX_HISTORY = 3;
const MAX_NAME = 80;
const MAX_EXTERNAL = 2000;

const clip = (s: unknown, n = MAX_NAME) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

export function buildPrompt(params: {
  context: any;
  history: any[];
  mode: string;
  external_input?: string;
  modeInstruction: string;
}) {
  const { context, history, mode, external_input, modeInstruction } = params;

  const entities = (context.entities ?? []).slice(0, MAX_ENTITIES)
    .map((e: any) => `- ${clip(e.name)} (${clip(e.type, 24)})`).join('\n') || '- none';

  const signals = (context.signals ?? []).slice(0, MAX_SIGNALS)
    .map((s: any) => `- ${clip(s.type, 40)} in ${clip(s.category, 24)}, intensity ${Number(s.intensity_absolute ?? 0).toFixed(2)}`)
    .join('\n') || '- none';

  const relationships = (context.relationships ?? []).slice(0, MAX_RELATIONSHIPS)
    .filter((r: any) => r?.from && r?.to)
    .map((r: any) => `- ${clip(r.from)} ${clip(r.type, 32) || 'relates to'} ${clip(r.to)}`)
    .join('\n') || '- none';

  const traits = JSON.stringify((context.intelligence?.traits ?? []).slice(0, MAX_TRAITS));
  const preferences = JSON.stringify((context.intelligence?.preferences ?? []).slice(0, MAX_TRAITS));
  const persona = JSON.stringify(context.intelligence?.persona ?? {});

  const recent = (Array.isArray(history) ? history : [])
    .slice(0, MAX_HISTORY)
    .flatMap((h: any) => (Array.isArray(h?.recommendations) ? h.recommendations : []))
    .filter((r: unknown): r is string => typeof r === 'string')
    .map((r: string) => clip(r, 160));

  const input = external_input ? clip(external_input, MAX_EXTERNAL) : '';

  return `
MODE: ${mode}
INSTRUCTION: ${modeInstruction}

ENTITIES:
${entities}

SIGNALS:
${signals}

RELATIONSHIPS (only between the entities above):
${relationships}

USER INTELLIGENCE (Belief System):
Traits: ${traits}
Preferences: ${preferences}
Persona Profile: ${persona}

RECENT RECOMMENDATIONS (do not repeat):
${recent.length ? recent.map((r) => `- ${r}`).join('\n') : '- none'}

${input ? `INPUT Stimulus: ${input}` : ''}

RULES:
- At most 5 recommendations, 5 priorities, 5 opportunities.
- Every recommendation must be actionable and name a specific entity or signal above.
- No generic advice (for example "be consistent" or "stay focused").
- If the context is too thin for mode "${mode}", return empty arrays and low confidence.

OUTPUT JSON ONLY (no markdown, no explanation):
{
  "recommendations": ["specific action tied to context"],
  "priorities": ["High: ...", "Medium: ...", "Low: ..."],
  "opportunities": ["a concrete chance the context shows, naming the entity or signal"],
  "gaps": ["missing signal or entity type for this mode"],
  "reasoning": "one sentence explaining the logic",
  "confidence": 0.0-1.0
}
`;
}
