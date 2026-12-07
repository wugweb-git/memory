'use client';

import { useCallback, useEffect, useState } from 'react';
import { timeoutSignal } from '@/lib/ui/fetch-timeout';
import { EmptyState } from '@/components/ui/primitives';
import { forecastLine, gateHint, type TraitForecast } from '@/lib/persona/trajectory';
import { decisionKindLabel } from '@/lib/persona/decision-style/kinds';
import type { DecisionPattern } from '@/lib/persona/decision-style/patterns';

/**
 * Digital twin sections on /persona (10-DR1, 10-DR2). Self-contained so the page
 * only mounts it. Owner-only: both endpoints sit behind the admin gate.
 */

interface ForecastResponse {
  available: boolean;
  gate: { minDays: number; minSpanDays: number; horizonDays: number };
  forecasts: TraitForecast[];
}

interface DecisionRow {
  id: string;
  title: string;
  options: string[];
  choice: string;
  kind: string;
  decidedAt: string;
}

interface DecisionResponse {
  available: boolean;
  kinds: Array<{ key: string; label: string; hint: string }>;
  decisions: DecisionRow[];
  summary: { total: number; patterns: DecisionPattern[] };
}

const LEVEL_WORD: Record<string, string> = { low: 'low', medium: 'medium', high: 'high' };

async function getJson<T>(path: string): Promise<T> {
  const t = timeoutSignal(30_000);
  try {
    const r = await fetch(path, { signal: t.signal });
    if (!r.ok) throw new Error(String(r.status));
    return (await r.json()) as T;
  } finally {
    t.clear();
  }
}

function ForecastSection() {
  const [data, setData] = useState<ForecastResponse | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    getJson<ForecastResponse>('/api/persona/forecast').then(setData).catch(() => setFailed(true));
  }, []);

  const traitName = (k: string) => k.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());

  return (
    <section aria-labelledby="twin-forecast-heading" className="glass-panel rounded-3xl border border-border-secondary p-5 space-y-3">
      <h2 id="twin-forecast-heading" className="text-base font-semibold text-text-primary">30-day forecast</h2>
      <p className="text-sm text-text-secondary">
        A projection of each trait if its recent trend continues. Shown only once a trait has enough history.
      </p>
      {failed ? (
        <p role="alert" className="text-sm text-text-secondary">The forecast could not be loaded. Try again later.</p>
      ) : !data ? (
        <p className="text-sm text-text-secondary">Loading the forecast.</p>
      ) : data.forecasts.length === 0 ? (
        <EmptyState title="No traits to forecast yet" hint="Traits appear once enough of your writing has been analysed." />
      ) : (
        <ul className="space-y-3">
          {data.forecasts.map((f) => (
            <li key={f.traitName} className="bg-bg-secondary rounded-xl p-3 space-y-1">
              <p className="text-sm font-medium text-text-primary">{traitName(f.traitName)}</p>
              {f.shown ? (
                <p className="text-sm text-text-primary tabular-nums">{forecastLine(f)}</p>
              ) : (
                <>
                  <p className="text-sm text-text-secondary">Not enough history yet</p>
                  <p className="text-xs text-text-secondary">{gateHint(f)}</p>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {data && (
        <p className="text-xs text-text-secondary">
          A forecast needs readings on at least {data.gate.minDays} days, spanning {data.gate.minSpanDays} days, with at least 3 examples behind the trait.
          Confidence is the number of reading days, graded by the same standard as the voice skill.
        </p>
      )}
    </section>
  );
}

function DecisionStyleSection() {
  const [data, setData] = useState<DecisionResponse | null>(null);
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [title, setTitle] = useState('');
  const [options, setOptions] = useState('');
  const [choice, setChoice] = useState('');
  const [kind, setKind] = useState('');
  const [decidedAt, setDecidedAt] = useState(() => new Date().toISOString().slice(0, 10));

  const load = useCallback(() => {
    getJson<DecisionResponse>('/api/persona/decisions').then(setData).catch(() => setFailed(true));
  }, []);
  useEffect(load, [load]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    setMessage(null);
    const optionList = options.split('\n').map((o) => o.trim()).filter(Boolean);
    try {
      const res = await fetch('/api/persona/decisions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title, options: optionList, choice: choice.trim(), kind, decidedAt }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMessage({ kind: 'error', text: typeof body.error === 'string' ? body.error : 'The decision could not be saved.' });
        return;
      }
      setTitle('');
      setOptions('');
      setChoice('');
      setKind('');
      setMessage({ kind: 'ok', text: 'Decision saved.' });
      load();
    } catch {
      setMessage({ kind: 'error', text: 'The decision could not be saved. Check your connection.' });
    } finally {
      setSaving(false);
    }
  }

  async function remove(id: string) {
    const res = await fetch(`/api/persona/decisions?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
    if (res.ok) {
      setMessage({ kind: 'ok', text: 'Decision removed.' });
      load();
    } else {
      setMessage({ kind: 'error', text: 'The decision could not be removed.' });
    }
  }

  const inputClass =
    'w-full min-h-11 rounded-xl border border-border-primary bg-bg-primary px-3 py-2 text-sm text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent';

  return (
    <section aria-labelledby="twin-decision-heading" className="glass-panel rounded-3xl border border-border-secondary p-5 space-y-4">
      <h2 id="twin-decision-heading" className="text-base font-semibold text-text-primary">How you decide</h2>
      <p className="text-sm text-text-secondary">
        Built only from decisions you label yourself. It is never shared with the writing skill or used in drafts.
      </p>

      {failed ? (
        <p role="alert" className="text-sm text-text-secondary">Decision style could not be loaded. Try again later.</p>
      ) : !data ? (
        <p className="text-sm text-text-secondary">Loading decision style.</p>
      ) : data.available === false ? (
        <p role="alert" className="text-sm text-text-secondary">Labelled decisions are not available yet on this database.</p>
      ) : (
        <>
          {data.summary.patterns.length === 0 ? (
            <EmptyState title="No patterns yet" hint="Label a few decisions to see how you tend to decide. Patterns need at least 2 decisions behind them." />
          ) : (
            <ul className="space-y-2">
              {data.summary.patterns.map((p) => (
                <li key={p.id} className="bg-bg-secondary rounded-xl p-3 space-y-1">
                  <p className="text-sm text-text-primary">{p.statement}</p>
                  <p className="text-xs text-text-secondary">
                    Backed by {p.backedBy} labelled {p.backedBy === 1 ? 'decision' : 'decisions'}. {LEVEL_WORD[p.level]} confidence.
                  </p>
                </li>
              ))}
            </ul>
          )}

          <form onSubmit={save} className="space-y-3 border-t border-border-secondary pt-4" aria-label="Label a decision">
            <h3 className="text-sm font-semibold text-text-primary">Label a decision</h3>
            <div className="space-y-1">
              <label htmlFor="decision-title" className="text-sm text-text-primary">What was decided</label>
              <input id="decision-title" className={inputClass} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} required />
            </div>
            <div className="space-y-1">
              <label htmlFor="decision-options" className="text-sm text-text-primary">Options you weighed, one per line</label>
              <textarea id="decision-options" className={`${inputClass} min-h-24`} value={options} onChange={(e) => setOptions(e.target.value)} required />
            </div>
            <div className="space-y-1">
              <label htmlFor="decision-choice" className="text-sm text-text-primary">Your choice, exactly as written above</label>
              <input id="decision-choice" className={inputClass} value={choice} onChange={(e) => setChoice(e.target.value)} required />
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <label htmlFor="decision-kind" className="text-sm text-text-primary">Kind of decision</label>
                <select id="decision-kind" className={inputClass} value={kind} onChange={(e) => setKind(e.target.value)} required>
                  <option value="" disabled>Choose a kind</option>
                  {data.kinds.map((k) => (
                    <option key={k.key} value={k.key}>{k.label}</option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label htmlFor="decision-date" className="text-sm text-text-primary">Date decided</label>
                <input id="decision-date" type="date" className={inputClass} value={decidedAt} onChange={(e) => setDecidedAt(e.target.value)} required />
              </div>
            </div>
            <button
              type="submit"
              disabled={saving}
              className="min-h-11 px-4 rounded-xl bg-accent text-accent-ink text-sm font-medium disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              {saving ? 'Saving' : 'Save decision'}
            </button>
            <p role="status" aria-live="polite" className={message?.kind === 'error' ? 'text-sm text-danger' : 'text-sm text-text-secondary'}>
              {message?.text ?? ''}
            </p>
          </form>

          {data.decisions.length > 0 && (
            <div className="space-y-2 border-t border-border-secondary pt-4">
              <h3 className="text-sm font-semibold text-text-primary">Labelled decisions</h3>
              <ul className="space-y-2">
                {data.decisions.map((d) => (
                  <li key={d.id} className="bg-bg-secondary rounded-xl p-3 flex items-start justify-between gap-3">
                    <div className="space-y-0.5 min-w-0">
                      <p className="text-sm text-text-primary break-words">{d.title}</p>
                      <p className="text-xs text-text-secondary">
                        {decisionKindLabel(d.kind)}, chose {d.choice}, {new Date(d.decidedAt).toISOString().slice(0, 10)}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => remove(d.id)}
                      aria-label={`Remove decision: ${d.title}`}
                      className="min-h-11 shrink-0 px-3 rounded-xl border border-border-primary text-sm text-text-primary hover:bg-bg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                    >
                      Remove
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </section>
  );
}

export function TwinSections() {
  return (
    <>
      <ForecastSection />
      <DecisionStyleSection />
    </>
  );
}
