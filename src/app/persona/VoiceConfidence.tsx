'use client';

import { useCallback, useEffect, useState } from 'react';
import { timeoutSignal } from '@/lib/ui/fetch-timeout';
import { VOICE_MODES } from '@/lib/persona/voice/modes';
import { VoiceSampleIntake } from './VoiceSampleIntake';
import { MIN_BLIND_TEST_ITEMS, MIN_EXAMPLES_FOR_MEDIUM, type StoredBlindTest, type VoiceConfidenceLevel } from '@/lib/persona/voice/confidenceStandard';

type ModeRow = {
  key: string;
  level: VoiceConfidenceLevel;
  examples: number;
  heldBack: number;
  countedWords: number;
  excluded: { removed: number; notUnedited: number; gateFlagged: number; derived: number; tooShort: number };
  lastBlindTest: StoredBlindTest | null;
};

const LEVEL_TEXT: Record<VoiceConfidenceLevel, string> = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
};

const LEVEL_CLASS: Record<VoiceConfidenceLevel, string> = {
  low: 'bg-bg-tertiary text-text-primary border-border-secondary',
  medium: 'bg-bg-secondary text-text-primary border-text-secondary',
  high: 'bg-text-primary text-bg-primary border-text-primary',
};

const RESULT_TEXT: Record<StoredBlindTest['result'], string> = {
  not_detected: 'Drafts not picked out',
  detected: 'Drafts picked out',
};

function shortDate(iso: string): string {
  const d = new Date(iso);
  return Number.isFinite(d.getTime()) ? d.toLocaleDateString('en-GB') : 'date unknown';
}

/** Plain-text evidence line for one kind of piece. Counts only; never the text itself. */
function evidenceLine(m: ModeRow): string {
  const counted = `${m.examples} counted ${m.examples === 1 ? 'example' : 'examples'}`;
  const held = `${m.heldBack} held back`;
  const removedOrExcluded = Object.values(m.excluded).reduce((a, b) => a + b, 0);
  const left = `${removedOrExcluded} left out`;
  return `${counted}, ${held}, ${left}`;
}

function blindTestLine(test: StoredBlindTest | null): string {
  if (!test) return 'No blind test yet.';
  return `Last blind test ${shortDate(test.testedAt)}: ${test.items} ${test.items === 1 ? 'item' : 'items'}, ${RESULT_TEXT[test.result].toLowerCase()}.`;
}

function levelReason(m: ModeRow): string {
  if (m.examples < MIN_EXAMPLES_FOR_MEDIUM) {
    return `Needs ${MIN_EXAMPLES_FOR_MEDIUM} counted examples to reach medium.`;
  }
  if (m.level === 'high') return 'Passed a blind test.';
  if (m.lastBlindTest && m.lastBlindTest.result === 'detected') {
    return 'The last blind test picked out the drafts, so this stays at medium.';
  }
  return `Blind test needed, at least ${MIN_BLIND_TEST_ITEMS} items, before high.`;
}

export function VoiceConfidence({ userId }: { userId: string }) {
  const [modes, setModes] = useState<ModeRow[] | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(() => {
    if (!userId) return;
    const t = timeoutSignal(30_000);
    fetch('/api/persona/voice-ledger', { signal: t.signal })
      .then((r) => {
        if (!r.ok) throw new Error(String(r.status));
        return r.json();
      })
      .then((data: { modes?: ModeRow[] }) => {
        setModes(Array.isArray(data.modes) ? data.modes : []);
        setFailed(false);
      })
      .catch(() => setFailed(true))
      .finally(t.clear);
  }, [userId]);

  useEffect(() => {
    load();
  }, [load]);

  const labelFor = (key: string) => VOICE_MODES.find((m) => m.key === key)?.name ?? key;

  return (
    <section aria-labelledby="voice-confidence-heading" className="glass-panel rounded-3xl border border-border-secondary p-5 space-y-3">
      <h2 id="voice-confidence-heading" className="text-base font-semibold text-text-primary">Confidence by kind of piece</h2>
      <p className="text-sm text-text-secondary">
        How sure the persona is of your writing, for each kind of piece. A kind reaches medium with {MIN_EXAMPLES_FOR_MEDIUM} counted examples. It reaches high only after a blind test where the drafts were not picked out.
      </p>
      {failed ? (
        <p role="alert" className="text-sm text-danger">Confidence by kind could not be loaded. Try again later.</p>
      ) : modes === null ? (
        <p role="status" className="text-sm text-text-secondary">Loading confidence by kind…</p>
      ) : (
        <ul className="space-y-3">
          {modes.map((m) => (
            <li key={m.key} className="bg-bg-secondary rounded-xl p-3 space-y-2">
              <div className="flex items-start justify-between gap-3">
                <h3 className="min-w-0 break-words text-sm font-semibold text-text-primary">{labelFor(m.key)}</h3>
                <span className={`shrink-0 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${LEVEL_CLASS[m.level]}`}>
                  {LEVEL_TEXT[m.level]}
                </span>
              </div>
              <p className="text-xs text-text-secondary">{evidenceLine(m)}</p>
              <p className="text-xs text-text-secondary">{blindTestLine(m.lastBlindTest)}</p>
              <p className="text-xs text-text-tertiary">{levelReason(m)}</p>
            </li>
          ))}
        </ul>
      )}
      {!failed && modes !== null && <VoiceSampleIntake onSaved={load} />}
    </section>
  );
}
