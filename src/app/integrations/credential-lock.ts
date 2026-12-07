/**
 * Why a credential field is locked, or null when it can be saved.
 * Secret values are only stored encrypted. The key comes from AUTH_SECRET (or
 * MEMORY_ENCRYPTION_KEY), so this only locks when the server has neither. ID fields are never locked.
 */
export function fieldLockReason(field: { secret: boolean }, encryptionReady: boolean): string | null {
  if (!field.secret || encryptionReady) return null;
  return 'Locked: the server has no encryption key, so secrets cannot be stored safely. IDs can still be saved.';
}
