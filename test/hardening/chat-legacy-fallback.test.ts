import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { chatLegacyFallbackEnabled } from '../../src/lib/ai/legacy-fallback.ts';

describe('chat legacy provider fallback', () => {
  it('is off when OpenRouter is on, so a failed free chain returns the clear limit message', () => {
    assert.equal(chatLegacyFallbackEnabled({ openRouterOn: true, hasLegacyProvider: true, env: {} }), false);
  });

  it('can be switched back on with CHAT_LEGACY_FALLBACK', () => {
    for (const v of ['1', 'on', 'true', ' ON ']) {
      assert.equal(chatLegacyFallbackEnabled({ openRouterOn: true, hasLegacyProvider: true, env: { CHAT_LEGACY_FALLBACK: v } }), true, v);
    }
    assert.equal(chatLegacyFallbackEnabled({ openRouterOn: true, hasLegacyProvider: true, env: { CHAT_LEGACY_FALLBACK: '0' } }), false);
  });

  it('without OpenRouter the legacy provider stays the main path; with none there is nothing to fall back to', () => {
    assert.equal(chatLegacyFallbackEnabled({ openRouterOn: false, hasLegacyProvider: true, env: {} }), true);
    assert.equal(chatLegacyFallbackEnabled({ openRouterOn: true, hasLegacyProvider: false, env: { CHAT_LEGACY_FALLBACK: '1' } }), false);
  });
});
