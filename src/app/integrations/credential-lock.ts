/**
 * Why a credential field is locked, or null when it can be saved.
 * Secret values are only stored encrypted, so they stay locked until
 * MEMORY_ENCRYPTION_KEY is set. ID fields are never locked.
 */
export function fieldLockReason(field: { secret: boolean }, encryptionReady: boolean): string | null {
  if (!field.secret || encryptionReady) return null;
  return 'Locked until MEMORY_ENCRYPTION_KEY is set in Vercel (64 hex characters). Secrets are only stored encrypted.';
}
