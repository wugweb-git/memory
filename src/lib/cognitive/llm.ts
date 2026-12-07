import { ChatGoogleGenerativeAI } from "@langchain/google-genai";
import { ChatOpenAI } from "@langchain/openai";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { SystemMessage, HumanMessage } from "@langchain/core/messages";
import { isModelFloorMini, openRouterEnvForModel, openRouterEnvForTier } from "./routing";
import { config } from "@/config";
import { isOpenRouterEnabled } from "@/lib/ai/openrouter";
import { runJobOrThrow } from "@/lib/ai/job-client";

/**
 * Cognitive LLM — provider-flexible.
 * Groq (OpenAI-compatible, fast Llama) is used when GROQ_API_KEY is set;
 * otherwise Gemini. Models overridable via GROQ_MODEL / GEMINI_MODEL.
 */
// Generic OpenAI-compatible gateway (Command Code / Cline Pass / DeepSeek, …).
// Set AI_GATEWAY_BASE_URL + AI_GATEWAY_API_KEY to route the brain through it;
// takes priority over Groq/Gemini. No provider lock-in.
const GATEWAY_BASE_URL = process.env.AI_GATEWAY_BASE_URL;
const GATEWAY_API_KEY = process.env.AI_GATEWAY_API_KEY;
const GATEWAY_MODEL = process.env.AI_GATEWAY_MODEL || "deepseek-chat";
const GATEWAY_ON = Boolean(GATEWAY_BASE_URL && GATEWAY_API_KEY);

const GROQ_BASE_URL = "https://api.groq.com/openai/v1";
const GROQ_DEFAULT_MODEL = process.env.GROQ_MODEL || "llama-3.3-70b-versatile";
// gemini-2.0-flash-001 was shut down 2026-06-01 (confirmed live via Vercel
// runtime error logs: 404 "This model models/gemini-2.0-flash is no longer
// available"). gemini-2.5-flash is also on a deprecation clock (retires
// 2026-10-16). gemini-3.5-flash has no announced shutdown date as of
// 2026-08 — use that as the safe default; override with GEMINI_MODEL.
const GEMINI_DEFAULT_MODEL = process.env.GEMINI_MODEL || "gemini-3.5-flash";

const DEFAULT_MODEL = GATEWAY_ON ? GATEWAY_MODEL : config.groqApiKey ? GROQ_DEFAULT_MODEL : GEMINI_DEFAULT_MODEL;

const SYSTEM_PROMPT =
  "You are the Cognitive Engine of a Personal Operating System. Reason deeply and provide structured guidance.";

/** Per-(model,temperature) client cache (shared by single-pass and multi-agent paths). */
const _modelCache: Record<string, BaseChatModel> = {};
function getModel(modelName: string = DEFAULT_MODEL, temperature = 0.1): BaseChatModel {
  const key = `${modelName}:${temperature}`;
  if (!_modelCache[key]) {
    if (GATEWAY_ON) {
      _modelCache[key] = new ChatOpenAI({
        modelName,
        temperature,
        apiKey: GATEWAY_API_KEY,
        configuration: { baseURL: GATEWAY_BASE_URL },
      });
    } else if (config.groqApiKey) {
      _modelCache[key] = new ChatOpenAI({
        modelName,
        temperature,
        apiKey: config.groqApiKey,
        configuration: { baseURL: GROQ_BASE_URL },
      });
    } else if (config.geminiApiKey) {
      _modelCache[key] = new ChatGoogleGenerativeAI({
        model: modelName,
        temperature,
        apiKey: config.geminiApiKey,
      });
    } else {
      throw new Error("No cognitive LLM configured (AI_GATEWAY_BASE_URL+AI_GATEWAY_API_KEY, GROQ_API_KEY, or GEMINI_API_KEY)");
    }
  }
  return _modelCache[key];
}

/**
 * Model-parameterized reasoning call used by the Phase 4 multi-agent path.
 * `system` lets each agent assume a strict role.
 */
export async function runAgentLLM(
  prompt: string,
  modelName = DEFAULT_MODEL,
  system = SYSTEM_PROMPT,
  temperature = 0.1,
  /** OpenRouter path only: `json:false` for prose agents (reasoner); `deadline` is the shared brain time budget (epoch ms). */
  routeOpts: { json?: boolean; deadline?: number } = {},
): Promise<string> {
  // Per-job routing: reasoner/decision agents use the `decision` chain when OPENROUTER_API_KEY is set.
  if (isOpenRouterEnabled()) {
    try {
      const r = await runJobOrThrow("decision", [
        { role: "system", content: system },
        { role: "user", content: prompt },
      ], { temperature, json: routeOpts.json, deadline: routeOpts.deadline, maxTokens: DECIDE_MAX_TOKENS, env: openRouterEnvForModel(modelName) });
      return r.text;
    } catch (err: any) {
      console.error("[LLM/Agent/OpenRouter] Execution Failure:", err.message);
      throw new Error(`LLM_FAILURE: ${err.message}`);
    }
  }
  try {
    const response = await getModel(modelName, temperature).invoke([
      new SystemMessage(system),
      new HumanMessage(prompt),
    ]);
    return typeof response.content === "string"
      ? response.content
      : JSON.stringify(response.content);
  } catch (err: any) {
    console.error("[LLM/Agent] Execution Failure:", err.message);
    throw new Error(`LLM_FAILURE: ${err.message}`);
  }
}

/**
 * Executes a structured reasoning call to the LLM.
 * Returns the raw string result for post-processing.
 */
export async function runLLM(prompt: string, opts: LLMCallOptions = {}): Promise<string> {
  return (await runLLMWithMeta(prompt, opts)).text;
}

/** Output cap for one brain call (R8). The JSON contract fits well inside it. */
export const DECIDE_MAX_TOKENS = 1200;

export interface LLMCallOptions {
  /** Shared brain time budget (epoch ms). No attempt starts after it. */
  deadline?: number;
  /** Output cap in tokens. Defaults to DECIDE_MAX_TOKENS. */
  maxTokens?: number;
}

/** Same as runLLM, also reporting which model answered (for traces/decision logs). */
export async function runLLMWithMeta(prompt: string, opts: LLMCallOptions = {}): Promise<{ text: string; model?: string }> {
  // Per-job routing: when OPENROUTER_API_KEY is set, the brain uses the
  // `decision` chain (src/lib/ai/models.ts). Otherwise the legacy path below.
  if (isOpenRouterEnabled()) {
    try {
      // COGNITIVE_MODEL_FLOOR=mini also applies to the single pass (cheapest chain entry first).
      const r = await runJobOrThrow("decision", [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content: prompt },
      ], {
        env: isModelFloorMini() ? openRouterEnvForTier("mini") : undefined,
        maxTokens: opts.maxTokens ?? DECIDE_MAX_TOKENS,
        deadline: opts.deadline,
      });
      return { text: r.text, model: r.model };
    } catch (err: any) {
      console.error("[LLM/OpenRouter] Execution Failure:", err.message);
      throw new Error(`LLM_FAILURE: ${err.message}`);
    }
  }
  try {
    const response = await getModel(DEFAULT_MODEL, 0.1).invoke([
      new SystemMessage(SYSTEM_PROMPT),
      new HumanMessage(prompt),
    ]);

    return {
      text: typeof response.content === "string" ? response.content : JSON.stringify(response.content),
    };
  } catch (err: any) {
    console.error("[LLM] Execution Failure:", err.message);
    throw new Error(`LLM_FAILURE: ${err.message}`);
  }
}

/**
 * Executes a free-text generation call to the LLM.
 * Used for content generation (posts, memos) where plain prose is required.
 */
export async function runTextLLM(prompt: string): Promise<string> {
  // Per-job routing: prose generation uses the `ask` chain when OPENROUTER_API_KEY is set.
  if (isOpenRouterEnabled()) {
    try {
      const r = await runJobOrThrow("ask", [{ role: "user", content: prompt }], { temperature: 0.6 });
      return r.text.trim();
    } catch (err: any) {
      console.error("[LLM/Text/OpenRouter] Execution Failure:", err.message);
      throw new Error(`LLM_CALL_FAILED: ${err.message}`);
    }
  }
  try {
    const response = await getModel(DEFAULT_MODEL, 0.6).invoke([
      new HumanMessage(prompt),
    ]);

    const text = typeof response.content === "string"
      ? response.content
      : JSON.stringify(response.content);

    if (!text.trim()) {
      throw new Error("LLM returned empty content");
    }

    return text.trim();
  } catch (err: any) {
    console.error("[LLM/Text] Execution Failure:", err.message);
    throw new Error(`LLM_CALL_FAILED: ${err.message}`);
  }
}
