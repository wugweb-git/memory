'use client';

import React from 'react';
import { BrainCircuit, Activity, LineChart, ShieldAlert } from 'lucide-react';

/**
 * Per-packet totals only. Work and health scores were removed (R4): no caller ever computed them
 * for a single packet, so the meters were always empty.
 */
interface IntelMetrics {
  total_signals: number;
  avg_intensity: number;
}

interface IntelPanelProps {
  metrics: IntelMetrics | null;
  loading?: boolean;
}

export function IntelPanel({ metrics, loading }: IntelPanelProps) {
  if (loading) {
    return (
      <div role="status" aria-label="Loading intelligence metrics" className="h-48 bg-bg-secondary animate-pulse motion-reduce:animate-none rounded-xl border border-border-secondary" />
    );
  }

  if (!metrics) {
    return (
      <div className="border border-border-secondary border-dashed rounded-xl h-48 flex flex-col items-center justify-center text-text-tertiary text-sm bg-bg-primary px-6 text-center">
        <BrainCircuit aria-hidden="true" className="w-8 h-8 mb-2 opacity-40" />
        <p>No intelligence metrics yet. They appear once signals have been processed.</p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <section aria-labelledby="intel-panel-title" className="bg-bg-secondary border border-border-secondary rounded-xl overflow-hidden">
        <div className="py-3 px-4 flex flex-row items-center justify-between gap-3 border-b border-border-secondary">
          <h4 id="intel-panel-title" className="text-sm font-semibold flex items-center gap-2 text-text-secondary">
            <BrainCircuit aria-hidden="true" className="w-4 h-4 text-accent" />
            Intelligence layer 2
          </h4>
          <span className="px-2 py-0.5 rounded border border-border-primary text-xs font-bold text-accent-ink bg-bg-secondary">
            Rule engine 1.0
          </span>
        </div>
        <div className="p-4">
          <dl className="grid grid-cols-2 gap-6">
            <div className="space-y-1">
              <dt className="flex items-center gap-2 text-text-tertiary">
                <Activity aria-hidden="true" className="w-3 h-3" />
                <span className="text-xs font-semibold">Signals on this packet</span>
              </dt>
              <dd className="text-2xl font-mono text-text-primary tracking-tight">{metrics.total_signals}</dd>
            </div>

            <div className="space-y-1">
              <dt className="flex items-center gap-2 text-text-tertiary">
                <LineChart aria-hidden="true" className="w-3 h-3" />
                <span className="text-xs font-semibold">Mean strength</span>
              </dt>
              <dd className="text-2xl font-mono text-text-primary tracking-tight">{Number(metrics.avg_intensity ?? 0).toFixed(2)}</dd>
            </div>
          </dl>
        </div>
      </section>

      <div className="p-3 bg-bg-secondary border border-border-primary rounded-lg flex items-start gap-3">
        <ShieldAlert aria-hidden="true" className="w-4 h-4 text-warning shrink-0 mt-0.5" />
        <p className="text-xs text-text-secondary leading-relaxed">
          Rules decide which signals are kept. An AI check, when it is on, can drop weak secondary ones; a kept signal then shows its score.
        </p>
      </div>
    </div>
  );
}
