/**
 * Storage monitor (M2 R15). Pure: the caller measures used bytes in one SQL query and
 * passes them in. Thresholds: 85% restricts new ingestion; 95% locks it.
 */

export const DEFAULT_STORAGE_CAP_BYTES = 250 * 1024 * 1024;
export const STORAGE_RESTRICT_PERCENT = 85;
export const STORAGE_BLOCK_PERCENT = 95;

export function storageCapBytes(env: Record<string, string | undefined> = process.env): number {
  const n = Number(env.MEMORY_STORAGE_CAP_BYTES);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : DEFAULT_STORAGE_CAP_BYTES;
}

export interface StorageAlert {
  threshold: number;
  level: 'warning' | 'critical';
}

export interface StorageSummary {
  used_bytes: number;
  total_bytes: number;
  remaining_bytes: number;
  usage_percent: number;
  ingestion_restricted: boolean;
  ingestion_blocked: boolean;
  alerts: StorageAlert[];
}

export function storageSummary(usedBytes: number, totalBytes: number): StorageSummary {
  const used = Math.max(0, Math.floor(usedBytes) || 0);
  const total = Math.max(1, totalBytes);
  const pct = Math.min(100, (used / total) * 100);
  const alerts: StorageAlert[] = [];
  if (pct >= STORAGE_RESTRICT_PERCENT) alerts.push({ threshold: STORAGE_RESTRICT_PERCENT, level: 'warning' });
  if (pct >= STORAGE_BLOCK_PERCENT) alerts.push({ threshold: STORAGE_BLOCK_PERCENT, level: 'critical' });
  return {
    used_bytes: used,
    total_bytes: total,
    remaining_bytes: Math.max(0, total - used),
    usage_percent: Number(pct.toFixed(2)),
    ingestion_restricted: pct >= STORAGE_RESTRICT_PERCENT,
    ingestion_blocked: pct >= STORAGE_BLOCK_PERCENT,
    alerts,
  };
}
