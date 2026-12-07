'use client';

import { useCallback, useEffect, useState } from 'react';
import { toast } from 'react-toastify';
import { AppToastContainer } from '@/app/component/AppToastContainer';
import 'react-toastify/dist/ReactToastify.css';
import { AppShell } from '@/app/component/AppShell';
import { M3Button, M3Page, M3State } from '@/components/ui/m3';
import { Card, Section, StatusPill } from '@/components/ui/primitives';
import { ConfirmDialog, useConfirm } from '@/components/ui/confirm-dialog';
import { apiRequest } from '@/lib/ui/api-client';
import { fieldLockReason } from './credential-lock';

type Field = { key: string; label: string; secret: boolean; required: boolean; help: string; source: 'app' | 'env' | null; hint: string | null };
type Account = {
  platform: string;
  label: string;
  note: string;
  keyAt: { label: string; href: string };
  fields: Field[];
  ready: boolean;
};
type Payload = { accounts: Account[]; encryptionReady: boolean };

export type CredentialsFormProps = {
  /** API base for GET, PUT and DELETE, e.g. /api/integrations/credentials. */
  endpoint: string;
  title: string;
  subtitle: string;
  readyLabel: string;
  loadingLabel: string;
  loadErrorLabel: string;
};

const INPUT_CLASS =
  'min-h-12 w-full rounded-xl border border-border-primary bg-bg-elevated px-4 text-base text-text-primary placeholder:text-text-tertiary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-60';

/** One form for every credential source. Used by the credentials and publishing pages. */
export function CredentialsForm({ endpoint, title, subtitle, readyLabel, loadingLabel, loadErrorLabel }: CredentialsFormProps) {
  const [data, setData] = useState<Payload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<Record<string, string>>({});
  const removeConfirm = useConfirm<Field>();

  const load = useCallback(async () => {
    try {
      setData(await apiRequest<Payload>(endpoint));
      setError(null);
    } catch (e: unknown) {
      setError(e instanceof Error && e.message ? e.message : loadErrorLabel);
    }
  }, [endpoint, loadErrorLabel]);

  useEffect(() => { load(); }, [load]);

  async function save(f: Field) {
    const value = (drafts[f.key] ?? '').trim();
    if (!value) { setFieldError((p) => ({ ...p, [f.key]: 'Enter a value first.' })); document.getElementById(`cred-${f.key}`)?.focus(); return; }
    setBusy(f.key);
    setFieldError((p) => ({ ...p, [f.key]: '' }));
    try {
      await apiRequest(endpoint, { method: 'PUT', body: { key: f.key, value }, retries: 0 });
      setDrafts((p) => ({ ...p, [f.key]: '' }));
      toast.success(`${f.label} saved`);
      await load();
    } catch (e: unknown) {
      setFieldError((p) => ({ ...p, [f.key]: e instanceof Error && e.message ? e.message : 'Could not save.' }));
    } finally {
      setBusy(null);
    }
  }

  async function remove(f: Field) {
    removeConfirm.close();
    setBusy(f.key);
    try {
      await apiRequest(`${endpoint}?key=${encodeURIComponent(f.key)}`, { method: 'DELETE', retries: 0 });
      toast.success(`${f.label} removed`);
      await load();
    } catch (e: unknown) {
      toast.error(e instanceof Error && e.message ? e.message : 'Could not remove.');
    } finally {
      setBusy(null);
    }
  }

  const encryptionReady = data?.encryptionReady ?? true;

  return (
    <AppShell>
      <M3Page title={title} subtitle={subtitle}>
        {error ? (
          <div className="space-y-3">
            <M3State state="error" message={error} />
            <M3Button tone="secondary" onClick={() => { setError(null); load(); }}>Try again</M3Button>
          </div>
        ) : null}
        {!data && !error ? <M3State state="loading" message={loadingLabel} /> : null}
        {data && !encryptionReady ? (
          <M3State state="error" message="Tokens are locked: the server has no encryption key, so they cannot be stored safely. IDs can still be saved." />
        ) : null}
        {data?.accounts.map((a) => (
          <Section
            key={a.platform}
            title={a.label}
            description={a.note}
            action={a.ready ? <StatusPill tone="success">{readyLabel}</StatusPill> : <StatusPill tone="warning">Needs setup</StatusPill>}
          >
            <Card className="space-y-3">
              <p className="text-sm text-text-tertiary">
                Get these keys at{' '}
                <a href={a.keyAt.href} target="_blank" rel="noopener noreferrer" className="font-medium text-accent underline underline-offset-2">
                  {a.keyAt.label}
                  <span className="sr-only"> (opens in a new tab)</span>
                </a>
                .
              </p>
              <div className="space-y-5">
                {a.fields.map((f) => {
                  const id = `cred-${f.key}`;
                  const err = fieldError[f.key];
                  const lock = fieldLockReason(f, encryptionReady);
                  const lockId = `${id}-lock`;
                  const describedBy = [`${id}-help`, lock ? lockId : null, err ? `${id}-err` : null].filter(Boolean).join(' ');
                  return (
                    <form
                      key={f.key}
                      aria-label={f.label}
                      className="space-y-2"
                      onSubmit={(e) => { e.preventDefault(); if (!lock) save(f); }}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label htmlFor={id} className="text-sm font-medium text-text-primary">
                          {f.label}{f.required ? '' : ' (optional)'}
                        </label>
                        {f.source ? (
                          <StatusPill tone="success">{(f.source === 'app' ? 'Saved in app' : 'Set in Vercel') + (f.hint ? `, ends in ${f.hint}` : '')}</StatusPill>
                        ) : (
                          <StatusPill tone="neutral">Not set</StatusPill>
                        )}
                      </div>
                      <input
                        id={id}
                        type={f.secret ? 'password' : 'text'}
                        value={drafts[f.key] ?? ''}
                        onChange={(e) => setDrafts((p) => ({ ...p, [f.key]: e.target.value }))}
                        disabled={lock !== null}
                        autoComplete="off"
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                        placeholder={f.source ? 'Enter a new value to replace it' : 'Paste here'}
                        aria-describedby={describedBy}
                        aria-invalid={err ? true : undefined}
                        className={INPUT_CLASS}
                      />
                      <p id={`${id}-help`} className="text-sm text-text-tertiary">{f.help}</p>
                      {lock ? <p id={lockId} className="text-sm text-text-secondary">{lock}</p> : null}
                      {err ? <p id={`${id}-err`} role="alert" className="text-sm text-danger">{err}</p> : null}
                      <div className="flex flex-wrap gap-2">
                        <M3Button
                          type="submit"
                          aria-label={`Save ${f.label}`}
                          loading={busy === f.key}
                          disabled={busy !== null || lock !== null}
                        >
                          Save
                        </M3Button>
                        {f.source === 'app' ? (
                          <M3Button
                            tone="secondary"
                            aria-label={`Remove saved ${f.label}`}
                            onClick={() => removeConfirm.ask(f)}
                            disabled={busy !== null}
                          >
                            Remove
                          </M3Button>
                        ) : null}
                      </div>
                    </form>
                  );
                })}
              </div>
            </Card>
          </Section>
        ))}
        <p className="text-sm text-text-tertiary">A value saved here is used instead of the server setting.</p>
      </M3Page>
      <ConfirmDialog
        open={removeConfirm.open}
        title="Remove this saved value?"
        description={
          removeConfirm.pending
            ? `${removeConfirm.pending.label} is removed from the app. Anything that uses it stops working until you add it again.`
            : ''
        }
        confirmLabel="Remove"
        cancelLabel="Keep it"
        tone="danger"
        onConfirm={() => { if (removeConfirm.pending) void remove(removeConfirm.pending); }}
        onCancel={removeConfirm.close}
      />
      <AppToastContainer />
    </AppShell>
  );
}
