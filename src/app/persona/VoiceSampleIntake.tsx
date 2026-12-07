'use client';

import { useState } from 'react';
import { timeoutSignal } from '@/lib/ui/fetch-timeout';
import { VOICE_MODES } from '@/lib/persona/voice/modes';
import {
  buildIntakeBody,
  EMPTY_INTAKE,
  INTAKE_EDIT_STATUSES,
  INTAKE_MAX_SOURCE_CHARS,
  INTAKE_MAX_TEXT_CHARS,
  intakeResultMessage,
  type IntakeFields,
  type IntakeMessage,
} from '@/lib/persona/voice/sampleIntake';

const inputClass =
  'w-full min-h-11 rounded-xl border border-border-primary bg-bg-primary px-3 py-2 text-sm text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent';

/**
 * Files one piece of the owner's own writing in the voice ledger, through the
 * admin-gated POST /api/persona/voice-ledger. The pasted text goes in the request
 * body only: it is never shown back, logged or put in a URL.
 */
export function VoiceSampleIntake({ onSaved }: { onSaved: () => void }) {
  const [fields, setFields] = useState<IntakeFields>(EMPTY_INTAKE);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<IntakeMessage | null>(null);

  const set = <K extends keyof IntakeFields>(key: K, value: IntakeFields[K]) => setFields((f) => ({ ...f, [key]: value }));

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    const built = buildIntakeBody(fields);
    if (!built.ok) {
      setMessage({ kind: 'error', text: built.error });
      return;
    }
    setSaving(true);
    setMessage(null);
    const t = timeoutSignal(60_000);
    try {
      const res = await fetch('/api/persona/voice-ledger', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(built.body),
        signal: t.signal,
      });
      const answer = await res.json().catch(() => null);
      const result = intakeResultMessage(res.ok, answer);
      setMessage(result);
      if (res.ok && result.kind === 'ok') {
        setFields(EMPTY_INTAKE);
        onSaved();
      }
    } catch {
      setMessage({ kind: 'error', text: 'The piece could not be saved. Check your connection and try again.' });
    } finally {
      t.clear();
      setSaving(false);
    }
  }

  return (
    <form onSubmit={save} className="space-y-3 border-t border-border-secondary pt-4" aria-labelledby="voice-intake-heading" noValidate>
      <h3 id="voice-intake-heading" className="text-sm font-semibold text-text-primary">Add a piece of your own writing</h3>
      <p id="voice-intake-help" className="text-sm text-text-secondary">
        Paste only your own writing. Typos are fine. Leave out other people&apos;s words.
      </p>
      <div className="space-y-1">
        <label htmlFor="voice-intake-text" className="text-sm text-text-primary">The text</label>
        <textarea
          id="voice-intake-text"
          className={`${inputClass} min-h-40`}
          value={fields.text}
          onChange={(e) => set('text', e.target.value)}
          maxLength={INTAKE_MAX_TEXT_CHARS}
          aria-describedby="voice-intake-help"
          autoComplete="off"
          spellCheck={false}
          required
        />
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <label htmlFor="voice-intake-mode" className="text-sm text-text-primary">Kind of piece</label>
          <select id="voice-intake-mode" className={inputClass} value={fields.mode} onChange={(e) => set('mode', e.target.value)} required>
            <option value="" disabled>Choose a kind</option>
            {VOICE_MODES.map((m) => (
              <option key={m.key} value={m.key}>{m.name}</option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <label htmlFor="voice-intake-edit" className="text-sm text-text-primary">How it was written</label>
          <select id="voice-intake-edit" className={inputClass} value={fields.editStatus} onChange={(e) => set('editStatus', e.target.value)} required>
            <option value="" disabled>Choose one</option>
            {INTAKE_EDIT_STATUSES.map((s) => (
              <option key={s.value} value={s.value}>{s.label}</option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <label htmlFor="voice-intake-source" className="text-sm text-text-primary">Where the original lives</label>
          <input
            id="voice-intake-source"
            className={inputClass}
            value={fields.source}
            onChange={(e) => set('source', e.target.value)}
            maxLength={INTAKE_MAX_SOURCE_CHARS}
            aria-describedby="voice-intake-source-help"
            required
          />
          <p id="voice-intake-source-help" className="text-xs text-text-tertiary">For example: service page, Strategy.</p>
        </div>
        <div className="space-y-1">
          <label htmlFor="voice-intake-date" className="text-sm text-text-primary">Date written, if you know it</label>
          <input id="voice-intake-date" type="date" className={inputClass} value={fields.writtenAt} onChange={(e) => set('writtenAt', e.target.value)} />
        </div>
      </div>
      <div className="space-y-1">
        <label htmlFor="voice-intake-held" className="flex min-h-11 items-center gap-3 text-sm text-text-primary">
          <input
            id="voice-intake-held"
            type="checkbox"
            className="h-5 w-5 shrink-0 accent-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            checked={fields.heldBack}
            onChange={(e) => set('heldBack', e.target.checked)}
          />
          Hold back for the blind test
        </label>
        <label htmlFor="voice-intake-derived" className="flex min-h-11 items-center gap-3 text-sm text-text-primary">
          <input
            id="voice-intake-derived"
            type="checkbox"
            className="h-5 w-5 shrink-0 accent-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            checked={fields.derived}
            onChange={(e) => set('derived', e.target.checked)}
          />
          This is a rework of a piece already filed
        </label>
      </div>
      <button
        type="submit"
        disabled={saving}
        className="min-h-11 px-4 rounded-xl bg-accent text-accent-ink text-sm font-medium disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      >
        {saving ? 'Saving' : 'Save piece'}
      </button>
      <p role="status" aria-live="polite" className={message?.kind === 'error' ? 'text-sm text-danger' : 'text-sm text-text-secondary'}>
        {message?.text ?? ''}
      </p>
    </form>
  );
}
