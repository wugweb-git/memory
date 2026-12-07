/**
 * Cognitive Orchestrator (L3 Core)
 * --------------------------------
 * Pipeline: Context → Prompt → LLM → Sanitize → Dedup → Critic → Confidence → Log → Return
 *
 * Operator mode only (the Decider mode switch was removed). Each run has one
 * time budget, shared by every model call in it (R12). Empty context makes no
 * model call and writes no row (R2).
 */
import { buildContext } from "./contextBuilder";
import { buildPrompt } from "./prompt/builder";
import { runLLMWithMeta } from "./llm";
import { sanitize } from "./sanitize";
import { dedup } from "./dedup";
import { logDecisionNeon } from "./logging/neon";
import { runCritic } from "./output/critic";
import { computeConfidence } from "./scoring/confidence";
import { isOpenRouterEnabled } from "@/lib/ai/openrouter";
import { selectModel, selectReasonerModel } from "./routing";
import { runReasoner } from "./agents/reasoner";
import { runDecisionAgent } from "./agents/decision";
import langfuse from "../observability/langfuse";

/** The only mode the brain runs in. */
export const OPERATOR_MODE = "operator" as const;

/** One time budget per run, inside the 60 s route limit (R12). */
export const BRAIN_BUDGET_MS = 50_000;

const OPERATOR_INSTRUCTION =
  "Focus on execution, immediate next actions, blockers, and daily momentum.";

/** Injectable seams (tests mock the LLM / DB here; production uses the defaults). */
export interface OrchestratorDeps {
  buildContext: typeof buildContext;
  runLLMWithMeta: typeof runLLMWithMeta;
  runReasoner: typeof runReasoner;
  runDecisionAgent: typeof runDecisionAgent;
  logDecision: typeof logDecisionNeon;
}

const defaultDeps: OrchestratorDeps = {
  buildContext,
  runLLMWithMeta,
  runReasoner,
  runDecisionAgent,
  logDecision: logDecisionNeon,
};

export async function processDecision(params: {
  userId: string;
  mode?: any;
  external_input?: string | null;
}, depsOverride: Partial<OrchestratorDeps> = {}) {
  const deps = { ...defaultDeps, ...depsOverride };
  const { userId, external_input } = params;
  const mode = OPERATOR_MODE;
  const deadline = Date.now() + BRAIN_BUDGET_MS;

  const trace = langfuse.trace({
    name: "cognitive_decide",
    userId,
    input: { mode, external_input }
  });

  try {
    // 1. Build context from L1-L2.5
    const context = await deps.buildContext(userId);

    trace.event({
      name: "context_assembled",
      input: { entities: context.entities.length, signals: context.signals.length }
    });

    // Guard: nothing to reason over means no model call and no row (R2).
    if (context.entities.length === 0 && context.signals.length === 0) {
      return {
        status: "insufficient_data",
        message: "Not enough memory data to generate a decision. Ingest more packets first."
      };
    }

    // 2. Build prompt
    const prompt = buildPrompt({
      context,
      history: context.recent_decisions,
      mode,
      external_input: external_input ?? undefined,
      modeInstruction: OPERATOR_INSTRUCTION,
    });

    // 3. Reasoning: single-pass (default) or multi-agent split (opt-in via
    //    COGNITIVE_MULTI_AGENT=1). Both produce the same JSON contract. Both
    //    share one deadline, so the split cannot outrun the route (R12).
    let rawOutput: string | undefined;
    if (process.env.COGNITIVE_MULTI_AGENT === "1") {
      try {
        const reasonerModel = selectReasonerModel();
        const reasonGen = trace.generation({ name: "reasoner", model: reasonerModel, input: prompt });
        const analysis = await deps.runReasoner(context, mode, reasonerModel, deadline);
        reasonGen.end({ output: analysis });

        const tier = selectModel({
          contextSize:
            (context.entities?.length || 0) +
            (context.signals?.length || 0) +
            (context.relationships?.length || 0),
          complex: Boolean(external_input),
        });
        const decideGen = trace.generation({ name: "decision", model: tier, input: analysis });
        rawOutput = await deps.runDecisionAgent({ analysis, context, mode, externalInput: external_input, modelName: tier, deadline });
        decideGen.end({ output: rawOutput });
      } catch (agentErr: any) {
        // Phase 4 must never make the brain less reliable than the verified path.
        console.error("[Orchestrator] multi-agent path failed, falling back to single-pass:", agentErr?.message);
        trace.event({ name: "multi_agent_fallback", input: agentErr?.message });
        rawOutput = undefined;
      }
    }
    if (rawOutput === undefined) {
      const generation = trace.generation({ name: "reasoning_pass", model: isOpenRouterEnabled() ? "openrouter:decision-chain" : "gpt-4o-mini", input: prompt });
      const llmResult = await deps.runLLMWithMeta(prompt, { deadline });
      rawOutput = llmResult.text;
      generation.end({ output: rawOutput, model: llmResult.model });
    }

    // 4. Sanitize
    const sanitized = sanitize(rawOutput);

    // 5. Dedup against recent decisions
    const deduped = dedup(sanitized, context.recent_decisions);

    // 6. Critic: always applied, every issue returned (R1)
    const criticReport = runCritic(deduped, context);

    // 7. Confidence: the critic-adjusted value, capped by the context heuristic (computeConfidence)
    const heuristic = computeConfidence(
      { confidence: criticReport.adjusted_confidence, recommendations: deduped.recommendations },
      context,
    );
    const output = {
      ...deduped,
      confidence: Math.min(criticReport.adjusted_confidence, heuristic),
      model_confidence: sanitized.confidence,
      critic_issues: criticReport.issues,
    };

    if (output.recommendations.length === 0) {
      return {
        status: "insufficient_data",
        message: "Suggestions were redundant or context was too thin to generate new recommendations."
      };
    }

    // 8. Log to Postgres (Neon)
    const logId = await deps.logDecision({ userId, mode, context, output });
    trace.update({ output });

    return { decision_id: logId, ...output };

  } catch (err: any) {
    trace.event({ name: "error", input: err.message });
    console.error("[Orchestrator] Fatal Error:", err);
    throw err;
  } finally {
    // Serverless kills background sends on return — flush before the handler exits.
    // No-op unless Langfuse keys are configured.
    await langfuse.flush();
  }
}
