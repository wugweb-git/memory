import crypto from 'crypto';

const ALGORITHM = 'aes-256-gcm';
/** HKDF labels. Changing either one makes every stored secret unreadable. */
const HKDF_SALT = 'identity-prism';
const HKDF_INFO = 'credential-encryption-v1';
/** AUTH_SECRET is only used as key material when it is long enough to be a real secret. */
const MIN_AUTH_SECRET_LENGTH = 32;

/**
 * The 32-byte key used to encrypt stored credentials.
 *
 * 1. MEMORY_ENCRYPTION_KEY (64 hex characters) when it is set: an explicit key always wins.
 * 2. Otherwise a key derived from AUTH_SECRET with HKDF-SHA256. AUTH_SECRET is required in
 *    production already, so no extra setting is needed. The derived key is domain-separated
 *    from session signing by the HKDF labels. Rotating AUTH_SECRET makes stored secrets
 *    unreadable; they then have to be saved again.
 * 3. Neither: null, and secrets cannot be stored.
 */
export function resolveEncryptionKey(env: NodeJS.ProcessEnv = process.env): Buffer | null {
  const explicit = (env.MEMORY_ENCRYPTION_KEY ?? '').trim();
  if (/^[0-9a-fA-F]{64}$/.test(explicit)) return Buffer.from(explicit, 'hex');

  const authSecret = (env.AUTH_SECRET ?? '').trim();
  if (authSecret.length >= MIN_AUTH_SECRET_LENGTH) {
    return Buffer.from(crypto.hkdfSync('sha256', authSecret, HKDF_SALT, HKDF_INFO, 32));
  }
  return null;
}

/** Where the key comes from, for status displays. Never returns key material. */
export function encryptionKeySource(env: NodeJS.ProcessEnv = process.env): 'explicit' | 'auth_secret' | null {
  const explicit = (env.MEMORY_ENCRYPTION_KEY ?? '').trim();
  if (/^[0-9a-fA-F]{64}$/.test(explicit)) return 'explicit';
  return resolveEncryptionKey(env) ? 'auth_secret' : null;
}

export function encrypt(text: string): { content: string; iv: string; tag: string } {
  const key = resolveEncryptionKey();
  if (!key) {
    throw new Error('ENCRYPTION_KEY_MISSING: Cannot process sensitive data without a valid key.');
  }

  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);

  let encrypted = cipher.update(text, 'utf8', 'hex');
  encrypted += cipher.final('hex');

  return {
    content: encrypted,
    iv: iv.toString('hex'),
    tag: cipher.getAuthTag().toString('hex'),
  };
}

export function decrypt(encrypted: { content: string; iv: string; tag: string }): string {
  const key = resolveEncryptionKey();
  if (!key) {
    throw new Error('ENCRYPTION_KEY_MISSING: Decryption blocked.');
  }

  const decipher = crypto.createDecipheriv(ALGORITHM, key, Buffer.from(encrypted.iv, 'hex'));
  decipher.setAuthTag(Buffer.from(encrypted.tag, 'hex'));

  let decrypted = decipher.update(encrypted.content, 'hex', 'utf8');
  decrypted += decipher.final('utf8');

  return decrypted;
}

export function isEncryptionConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return resolveEncryptionKey(env) !== null;
}
