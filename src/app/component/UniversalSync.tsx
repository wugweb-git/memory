"use client";
import React, { useCallback, useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { toast } from 'react-toastify';
import { parseBlobItems } from '@/lib/ui/blob';

function parseLinkUrl(raw: string): URL {
  const trimmed = raw.trim();
  const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  return new URL(withProtocol);
}

function formatRelative(date: Date): string {
  const mins = Math.floor((Date.now() - date.getTime()) / 60_000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs} h ago`;
  return `${Math.floor(hrs / 24)} d ago`;
}

type LinkItem = { id: string; title: string; host: string; added: string };

/**
 * Link capture: the server fetches the page and extracts its readable text into the buffer.
 * `onCaptured` refreshes the page's list after a successful fetch.
 */
export const UniversalSync = ({ onCaptured }: { onCaptured?: () => void }) => {
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [links, setLinks] = useState<LinkItem[]>([]);

  const loadLinks = useCallback(async () => {
    try {
      const res = await fetch('/api/blob?type=article&limit=20', { cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json();
      const items = parseBlobItems<{ id: string; raw_payload?: string; created_at?: string; metadata?: { url?: string; title?: string } }>(data);
      setLinks(items.map((b) => {
        const raw = b.metadata?.url || b.raw_payload || '';
        let host = raw;
        try {
          host = new URL(raw.startsWith('http') ? raw : `https://${raw}`).hostname;
        } catch { /* keep the raw value */ }
        return {
          id: b.id,
          title: b.metadata?.title || host,
          host,
          added: b.created_at ? formatRelative(new Date(b.created_at)) : '',
        };
      }));
    } catch {
      /* the list stays empty; the capture form still works */
    }
  }, []);

  useEffect(() => {
    void loadLinks();
  }, [loadLinks]);

  const handleSubmit = async () => {
    if (!url.trim() || busy) return;
    let href: string;
    try {
      href = parseLinkUrl(url).href;
    } catch {
      toast.error('Enter a valid web address, for example https://example.com.');
      return;
    }
    setBusy(true);
    try {
      const res = await fetch('/api/ingest/article', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ url: href }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.message || err.error || 'Could not add this link. Try again, or check the address.');
      }
      toast.success('Link fetched and added to the buffer for review.');
      setUrl('');
      onCaptured?.();
      await loadLinks();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Could not add this link. Try again, or check the address.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-labelledby="link-heading" className="space-y-4">
      <div>
        <h2 id="link-heading" className="text-lg font-semibold text-text-primary">Link</h2>
        <p className="mt-0.5 text-sm text-text-secondary">Paste a web address. Its readable text is added to the buffer.</p>
      </div>

      <form
        className="flex flex-col gap-2 sm:flex-row"
        onSubmit={(e) => { e.preventDefault(); void handleSubmit(); }}
      >
        <div className="min-w-0 flex-1">
          <label htmlFor="link-url" className="sr-only">Web address</label>
          <input
            id="link-url"
            name="url"
            type="url"
            inputMode="url"
            autoComplete="url"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://example.com/article…"
            className="min-h-11 w-full rounded-radius-xl border border-border-primary bg-bg-primary px-4 text-base text-text-primary placeholder:text-text-tertiary focus:border-accent focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          />
        </div>
        <button
          type="submit"
          disabled={busy || !url.trim()}
          className="inline-flex min-h-11 items-center justify-center gap-2 rounded-radius-xl bg-text-primary px-5 text-sm font-semibold text-bg-primary transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 disabled:opacity-50"
        >
          {busy && <Loader2 aria-hidden="true" size={16} className="motion-safe:animate-spin" />}
          {busy ? 'Fetching…' : 'Add link'}
        </button>
      </form>

      {links.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-sm font-medium text-text-primary">Recent links</h3>
          <ul className="max-h-60 space-y-2 overflow-y-auto pr-1">
            {links.map((item) => (
              <li key={item.id} className="rounded-radius-xl border border-border-primary bg-bg-secondary/40 px-3 py-2">
                <p className="truncate text-sm font-medium text-text-primary">{item.title}</p>
                <p className="text-xs text-text-secondary">{item.host}{item.added ? `, added ${item.added}` : ''}</p>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
};
