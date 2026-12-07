import { parseModelList } from './models';

/**
 * Vercel AI Gateway, used only as the last step of a job chain, after every OpenRouter free model
 * has failed (for example on the free daily limit). OpenAI-compatible, so the same request body works.
 *
 * Auth: AI_GATEWAY_API_KEY when set, otherwise the project's own Vercel OIDC token (no key to manage).
 * Turn it off with AI_GATEWAY_FALLBACK=off. Override the models with GATEWAY_MODELS (comma-separated).
 */
export const GATEWAY_CHAT_URL = 'https://ai-gateway.vercel.sh/v1/chat/completions';

/** One cheap model by default, so the gateway credit lasts. */
export const GATEWAY_DEFAULT_MODELS = ['google/gemini-2.5-flash-lite'];

export function isGatewayFallbackEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env.AI_GATEWAY_FALLBACK || '').toLowerCase() !== 'off';
}

/** Gateway models tried after the OpenRouter chain. Empty when the fallback is off. */
export function getGatewayChain(env: NodeJS.ProcessEnv = process.env): string[] {
  if (!isGatewayFallbackEnabled(env)) return [];
  const override = parseModelList(env.GATEWAY_MODELS);
  return override.length ? override : GATEWAY_DEFAULT_MODELS;
}

type OidcLoader = () => Promise<string>;

async function loadOidcToken(): Promise<string> {
  const { getVercelOidcToken } = await import('@vercel/functions/oidc');
  return getVercelOidcToken();
}

/** Bearer token for the gateway, or null when none is available (the fallback is then skipped). */
export async function gatewayToken(env: NodeJS.ProcessEnv = process.env, oidc: OidcLoader = loadOidcToken): Promise<string | null> {
  if (env.AI_GATEWAY_API_KEY) return env.AI_GATEWAY_API_KEY;
  try {
    const token = await oidc();
    return token || null;
  } catch {
    return null;
  }
}
