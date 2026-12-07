/**
 * When OpenRouter is configured, the old provider keys (OpenAI, Groq, AI Gateway)
 * are NOT used as an automatic fallback for chat: production showed the OpenAI key
 * has no credits, so every fallback ended in an `insufficient_quota` stream error
 * instead of the clear "daily limit reached" message. CLAUDE.md: the legacy keys
 * are used only when OPENROUTER_API_KEY is absent.
 *
 * Opt back in with CHAT_LEGACY_FALLBACK=1 (for example after adding credits).
 */
export function chatLegacyFallbackEnabled(input: {
  openRouterOn: boolean;
  hasLegacyProvider: boolean;
  env?: Record<string, string | undefined>;
}): boolean {
  if (!input.hasLegacyProvider) return false;
  if (!input.openRouterOn) return true; // no OpenRouter: the legacy provider is the main path
  const flag = (input.env ?? process.env).CHAT_LEGACY_FALLBACK?.trim().toLowerCase();
  return flag === '1' || flag === 'on' || flag === 'true';
}
