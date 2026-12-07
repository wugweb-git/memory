'use client';

import React, { useEffect, useState } from 'react';
import { Card, Skeleton } from '@/components/ui/primitives';

/** L2.5 health, from /api/semantic/health. Shown under the System layers on the console. */
interface SemanticHealth {
  semantic_enabled: boolean;
  packets: Record<string, number>;
  entities: { total: number; verified: number; fallback: number };
  relationships: { total: number; verified: number };
  pending_edges: number;
  objects: { total: number; fallback: number };
}

const PACKET_LABELS: Array<[string, string]> = [
  ['complete', 'Complete'],
  ['partial', 'Fallback'],
  ['skipped', 'Skipped (empty)'],
  ['pending', 'Waiting'],
  ['failed', 'Failed'],
];

function Stat({ label, value, sub }: { label: string; value: number; sub?: string }) {
  return (
    <div>
      <dt className="text-xs text-text-secondary">{label}</dt>
      <dd className="mt-0.5 font-mono text-base font-medium text-text-primary">{value.toLocaleString()}</dd>
      {sub ? <dd className="text-xs text-text-tertiary">{sub}</dd> : null}
    </div>
  );
}

export function SemanticBlock() {
  const [health, setHealth] = useState<SemanticHealth | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/semantic/health', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('health unavailable'))))
      .then((d: SemanticHealth) => { if (!cancelled) setHealth(d); })
      .catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, []);

  return (
    <section aria-labelledby="console-semantic" className="mt-8">
      <h2 id="console-semantic" className="mb-3 px-1 text-base font-semibold text-text-primary">
        L2.5 semantic graph
      </h2>
      {failed ? (
        <Card role="alert" className="border-danger/30 p-4">
          <p className="text-sm text-text-secondary">The semantic graph could not be checked.</p>
        </Card>
      ) : !health ? (
        <Skeleton className="h-32" />
      ) : (
        <Card className="space-y-4 p-4">
          <p className="flex items-center gap-2 text-sm font-medium text-text-primary">
            <span className={`h-2 w-2 rounded-full ${health.semantic_enabled ? 'bg-success' : 'bg-text-tertiary'}`} aria-hidden="true" />
            {health.semantic_enabled ? 'On' : 'Off'}
          </p>
          <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            {PACKET_LABELS.map(([key, label]) => (
              <Stat key={key} label={label} value={health.packets[key] ?? 0} />
            ))}
          </dl>
          <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <Stat label="Entities" value={health.entities.total} sub={`${health.entities.verified} verified`} />
            <Stat label="Fallback entities" value={health.entities.fallback} sub="never verified" />
            <Stat label="Relationships" value={health.relationships.total} sub={`${health.relationships.verified} verified`} />
            <Stat label="Pending edges" value={health.pending_edges} sub="waiting for verified ends" />
          </dl>
        </Card>
      )}
    </section>
  );
}
