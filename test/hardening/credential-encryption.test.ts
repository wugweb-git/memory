import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encryptionKeySource, isEncryptionConfigured, resolveEncryptionKey } from '../../src/lib/memory/encryption';

const AUTH = 'a'.repeat(48);
const HEX = 'b'.repeat(64);
const env = (e: Record<string, string>) => e as unknown as NodeJS.ProcessEnv;

test('an explicit 64-hex MEMORY_ENCRYPTION_KEY wins', () => {
  const key = resolveEncryptionKey(env({ MEMORY_ENCRYPTION_KEY: HEX, AUTH_SECRET: AUTH }));
  assert.deepEqual(key, Buffer.from(HEX, 'hex'));
  assert.equal(encryptionKeySource(env({ MEMORY_ENCRYPTION_KEY: HEX })), 'explicit');
});

test('without MEMORY_ENCRYPTION_KEY the key is derived from AUTH_SECRET, stable and 32 bytes', () => {
  const a = resolveEncryptionKey(env({ AUTH_SECRET: AUTH }));
  const b = resolveEncryptionKey(env({ AUTH_SECRET: AUTH }));
  assert.ok(a);
  assert.equal(a!.length, 32);
  assert.deepEqual(a, b);
  // Domain-separated: the derived key is not the secret itself.
  assert.notDeepEqual(a, Buffer.from(AUTH).subarray(0, 32));
  assert.equal(encryptionKeySource(env({ AUTH_SECRET: AUTH })), 'auth_secret');
  assert.equal(isEncryptionConfigured(env({ AUTH_SECRET: AUTH })), true);
});

test('a different AUTH_SECRET gives a different key', () => {
  assert.notDeepEqual(resolveEncryptionKey(env({ AUTH_SECRET: AUTH })), resolveEncryptionKey(env({ AUTH_SECRET: 'c'.repeat(48) })));
});

test('a short or missing AUTH_SECRET (including the dev fallback) gives no key', () => {
  assert.equal(resolveEncryptionKey(env({})), null);
  assert.equal(resolveEncryptionKey(env({ AUTH_SECRET: 'short' })), null);
  assert.equal(resolveEncryptionKey(env({ MEMORY_ENCRYPTION_KEY: 'not-hex', AUTH_SECRET: 'short' })), null);
  assert.equal(isEncryptionConfigured(env({})), false);
});

test('encrypt and decrypt round trip with the derived key', async () => {
  const prev = { k: process.env.MEMORY_ENCRYPTION_KEY, a: process.env.AUTH_SECRET };
  delete process.env.MEMORY_ENCRYPTION_KEY;
  process.env.AUTH_SECRET = AUTH;
  try {
    const { encrypt, decrypt } = await import('../../src/lib/memory/encryption');
    const sealed = encrypt('token-123');
    assert.notEqual(sealed.content, 'token-123');
    assert.equal(decrypt(sealed), 'token-123');
  } finally {
    if (prev.k === undefined) delete process.env.MEMORY_ENCRYPTION_KEY; else process.env.MEMORY_ENCRYPTION_KEY = prev.k;
    if (prev.a === undefined) delete process.env.AUTH_SECRET; else process.env.AUTH_SECRET = prev.a;
  }
});
