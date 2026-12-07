"use client";
import React, { useEffect, useRef, useState } from 'react';
import { Mic, MicOff, Loader2 } from 'lucide-react';
import { toast } from 'react-toastify';
import { captureToBuffer } from '@/lib/pwa/capture-client';
import { captureErrorMessage, saveNote } from '@/lib/pwa/capture-note';

/* Web Speech API: Chrome, Edge and Safari. Other browsers can still type and save notes. */
declare global {
  interface Window {
    SpeechRecognition: any;
    webkitSpeechRecognition: any;
  }
}

/** Browser-only check. Read after mount so the server and first client render match. */
function speechSupported(): boolean {
  return typeof window !== 'undefined' && ('SpeechRecognition' in window || 'webkitSpeechRecognition' in window);
}

function appendSpeech(current: string, spoken: string): string {
  return current.trim() ? `${current.trimEnd()} ${spoken}` : spoken;
}

/**
 * Note capture for /buffer: type or speak, then save. One save call, one honest toast.
 * `onCaptured` lets the page refresh its list after a save that reached the buffer or the device queue.
 */
export const VoiceIngestion = ({ onCaptured }: { onCaptured?: () => void }) => {
  const [text, setText] = useState('');
  const [fromVoice, setFromVoice] = useState(false);
  const [recording, setRecording] = useState(false);
  const [saving, setSaving] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const recognitionRef = useRef<any>(null);
  // null until mounted: the server cannot know, so it renders the neutral hint.
  const [supported, setSupported] = useState<boolean | null>(null);
  useEffect(() => setSupported(speechSupported()), []);

  // Stop the microphone if the panel unmounts mid-recording.
  useEffect(() => () => recognitionRef.current?.abort(), []);

  // Warn before leaving the page with an unsaved note.
  useEffect(() => {
    if (!text.trim()) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [text]);

  const startRecording = () => {
    setVoiceError(null);
    try {
      const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
      const recognition = new Recognition();
      recognitionRef.current = recognition;
      recognition.continuous = true;
      recognition.interimResults = false;
      recognition.lang = 'en-US';
      recognition.maxAlternatives = 1;

      let spoken = '';
      let failed = false;

      recognition.onresult = (event: any) => {
        for (let i = event.resultIndex; i < event.results.length; i++) {
          if (event.results[i].isFinal) spoken += `${event.results[i][0].transcript} `;
        }
      };
      recognition.onerror = (event: any) => {
        if (event.error === 'no-speech') return; // non-fatal, the session keeps listening
        failed = true;
        setVoiceError(`Microphone error: ${event.error}`);
      };
      // Reads no component state, so it always ends the recording and never leaves it stuck.
      recognition.onend = () => {
        recognitionRef.current = null;
        setRecording(false);
        const heard = spoken.trim();
        if (heard) {
          setText((prev) => appendSpeech(prev, heard));
          setFromVoice(true);
        } else if (!failed) {
          setVoiceError('No speech heard. Tap Speak and try again.');
        }
      };

      recognition.start();
      setRecording(true);
    } catch {
      recognitionRef.current = null;
      setRecording(false);
      setVoiceError('Could not start the microphone. Check its permission and try again.');
    }
  };

  const toggleRecording = () => {
    if (recording) recognitionRef.current?.stop();
    else startRecording();
  };

  const save = async () => {
    if (saving || !text.trim()) return;
    setSaving(true);
    try {
      const out = await saveNote(text, captureToBuffer, fromVoice ? 'voice' : 'typed');
      if (!out) return;
      if (out.kind === 'sent') {
        toast.success('Note saved to the buffer.');
      } else if (out.kind === 'queued') {
        if (out.reason === 'buffer_full') toast.warning('Buffer full. Your note is kept on this device and will retry.');
        else toast.info('Saved on this device. It will sync when you are back online.');
      } else {
        toast.error(captureErrorMessage(out.status));
      }
      if (out.kind !== 'rejected') {
        setText('');
        setFromVoice(false);
        onCaptured?.();
      }
    } catch (err) {
      const quota = err instanceof Error && err.name === 'QuotaExceededError';
      toast.error(quota
        ? 'This device has no space left to keep the note. Free some space and try again.'
        : 'Could not save the note. Try again.');
    } finally {
      setSaving(false);
    }
  };

  const hint = recording
    ? 'Listening. Speak, then tap Stop.'
    : supported === false
      ? 'Voice input needs Chrome, Edge or Safari. Typing works everywhere.'
      : 'Ctrl or Cmd + Enter also saves.';

  return (
    <section aria-labelledby="note-heading" className="space-y-4">
      <div>
        <h2 id="note-heading" className="text-lg font-semibold text-text-primary">Note</h2>
        <p className="mt-0.5 text-sm text-text-secondary">Type or speak a note, then save it to the buffer.</p>
      </div>

      <div>
        <label htmlFor="note-text" className="block text-sm font-medium text-text-primary">Your note</label>
        <textarea
          id="note-text"
          name="note"
          autoComplete="off"
          readOnly={saving}
          value={text}
          rows={5}
          onChange={(e) => { setText(e.target.value); setFromVoice(false); }}
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void save(); }}
          placeholder="Type a note, for example: call the dentist on Friday…"
          className="mt-2 w-full resize-y rounded-radius-xl border border-border-primary bg-bg-primary px-4 py-3 text-base text-text-primary placeholder:text-text-tertiary focus:border-accent focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        />
      </div>

      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={toggleRecording}
          disabled={supported !== true}
          aria-pressed={recording}
          className={`inline-flex min-h-11 items-center gap-2 rounded-radius-xl border px-4 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50 ${
            recording
              ? 'border-danger text-danger'
              : 'border-border-primary text-text-secondary hover:bg-bg-secondary'
          }`}
        >
          {recording ? <MicOff aria-hidden="true" size={16} /> : <Mic aria-hidden="true" size={16} />}
          {recording ? 'Stop' : 'Speak'}
        </button>
        <button
          type="button"
          onClick={save}
          disabled={saving || !text.trim()}
          className="ml-auto inline-flex min-h-11 items-center gap-2 rounded-radius-xl bg-text-primary px-5 text-sm font-semibold text-bg-primary transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 disabled:opacity-50"
        >
          {saving && <Loader2 aria-hidden="true" size={16} className="motion-safe:animate-spin" />}
          {saving ? 'Saving…' : 'Save note'}
        </button>
      </div>

      <p className="text-sm text-text-secondary">{hint}</p>
      {voiceError && <p role="alert" className="text-sm font-medium text-danger">{voiceError}</p>}
    </section>
  );
};
