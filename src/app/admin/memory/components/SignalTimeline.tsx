'use client';

import React from 'react';
import { Activity, Zap, HelpCircle } from 'lucide-react';

interface Signal {
  id: string;
  type: string;
  category: string;
  intensity_absolute: number;
  confidence: number;
  timestamp: string;
  metadata?: Record<string, unknown> | null;
}

interface SignalTimelineProps {
  signals: Signal[];
  loading?: boolean;
}

const isPrimary = (s: Signal) => (s.metadata as any)?.is_primary === true;
const importance = (s: Signal): number | null => {
  const v = (s.metadata as any)?.decider_importance;
  return typeof v === 'number' ? v : null;
};

/** Primary first, then highest confidence. The stored order is not meaningful (all rows share one timestamp). */
export function orderSignals(signals: Signal[]): Signal[] {
  return [...signals].sort((a, b) => {
    const p = Number(isPrimary(b)) - Number(isPrimary(a));
    return p !== 0 ? p : b.confidence - a.confidence;
  });
}

export function SignalTimeline({ signals, loading }: SignalTimelineProps) {
  if (loading) {
    return (
      <div role="status" aria-label="Loading signals" className="h-32 bg-bg-secondary animate-pulse motion-reduce:animate-none rounded-lg border border-border-secondary" />
    );
  }

  if (!signals || signals.length === 0) {
    return (
      <div className="h-32 flex flex-col items-center justify-center border border-dashed border-border-secondary rounded-lg text-text-tertiary bg-bg-primary px-4 text-center">
        <HelpCircle aria-hidden="true" className="w-6 h-6 mb-2 opacity-40" />
        <p className="text-sm">No signals interpreted yet.</p>
      </div>
    );
  }

  return (
    <section aria-labelledby="signal-timeline-title" className="bg-bg-secondary border border-border-secondary rounded-xl overflow-hidden">
      <div className="py-3 px-4 border-b border-border-secondary">
        <h4 id="signal-timeline-title" className="text-sm font-semibold flex items-center gap-2 text-text-secondary">
          <Zap aria-hidden="true" className="w-4 h-4 text-warning" />
          Signals for this packet
        </h4>
      </div>
      <ul
        tabIndex={0}
        aria-label="Signals for this packet, primary first"
        className="divide-y divide-border-secondary max-h-[300px] overflow-y-auto"
      >
        {orderSignals(signals).map((signal) => {
          const strength = Math.max(0, Math.min(1, Number(signal.intensity_absolute) || 0)).toFixed(2);
          const conf = Math.round(signal.confidence * 100);
          const ai = importance(signal);
          return (
            <li key={signal.id} className="p-3 hover:bg-bg-tertiary transition-colors motion-reduce:transition-none flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className={`p-1.5 rounded-full bg-bg-tertiary ${
                  signal.type === 'work_activity' || signal.type === 'learning' ? 'text-accent-ink' : 'text-text-tertiary'
                }`}>
                  <Activity aria-hidden="true" className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-bold text-text-primary break-words">
                    {signal.category}
                    {isPrimary(signal) && (
                      <span className="ml-2 px-1.5 py-0.5 rounded bg-bg-tertiary border border-border-primary text-accent-ink text-2xs font-semibold">Primary</span>
                    )}
                  </p>
                  <p className="text-xs text-text-tertiary font-mono break-words">{signal.type}</p>
                </div>
              </div>

              <div className="flex items-center gap-4">
                {ai !== null && (
                  <span className="text-2xs text-text-tertiary">AI kept it at {ai.toFixed(2)}</span>
                )}
                <div className="text-right">
                  <span className="text-xs font-mono text-text-primary">{strength}</span>
                  <p className="text-2xs text-text-tertiary">Strength (0 to 1)</p>
                </div>

                <span className="px-2 py-0.5 rounded-full bg-bg-secondary border border-border-secondary text-xs text-text-tertiary font-semibold">
                  {conf}% confidence
                </span>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
