import { useState } from 'react';
import { api, invalidate, useQuery } from '../lib/api';
import { plural } from '../lib/desk';
import { Eyebrow } from './Desk';

type GuestAccess = {
  available: boolean;
  on: boolean;
  sources: { shown: Record<string, number>; kept: Record<string, number> };
  choices: number;
  topics: { shown: number; total: number } | null;
  visits: Record<string, number>;
};

const counts = (kinds: Record<string, number>) => Object.entries(kinds).sort((a, b) => b[1] - a[1]).map(([kind, n]) => `${kind} ${n}`).join(' · ') || 'none';
const total = (kinds: Record<string, number>) => Object.values(kinds).reduce((sum, n) => sum + n, 0);

/** Public guest access: the switch, how many visits it gets, and what guests can and cannot read. */
export function GuestAccessPanel() {
  const access = useQuery<GuestAccess>('/guest-access', [], 60_000);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const data = access.data;
  if (!data) return null;

  const today = data.visits[new Date().toISOString().slice(0, 10)] ?? 0;
  const month = total(data.visits);
  const turn = async (on: boolean) => {
    setBusy(true);
    setMessage(null);
    try {
      await api('/guest-access', { method: 'PUT', body: JSON.stringify({ on }) });
      setMessage({ text: on ? 'Guest access is on. Anyone can come in from the entry page.' : 'Guest access is off. Every guest is signed out.' });
      invalidate('/guest-access');
      access.refetch();
    } catch (failure) {
      setMessage({ text: failure instanceof Error ? failure.message : 'The setting was not saved.', error: true });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="mt-6 rounded-[7px] border-2 border-[var(--line-strong)] bg-[var(--panel)] p-4" data-testid="guest-access">
      <Eyebrow>Public guest access</Eyebrow>
      <p className="mb-3 max-w-[72ch] font-serif text-[13.5px] leading-relaxed text-muted-foreground">
        Anyone can open this site as a guest from the entry page and read Topics and the Timeline for 24 hours, then enter again. They cannot use Ask, the bots, Prep, Saved work, Sources and imports or Control center, or read any source in full.
      </p>
      {data.available ? (
        <div className="flex flex-wrap items-center gap-3">
          <p className={`font-mono text-[11.5px] ${data.on ? 'text-[var(--sage)]' : 'text-[var(--accent-text)]'}`} data-testid="guest-access-state">{data.on ? 'On: open to anyone' : 'Off: only you can sign in'}</p>
          <button type="button" className="desk-button secondary" disabled={busy} onClick={() => void turn(!data.on)}>{data.on ? 'Turn off' : 'Turn on'}</button>
        </div>
      ) : <p className="font-mono text-[11.5px] text-[var(--accent-text)]">Guest access works only with the password sign-in, which this server is not using.</p>}
      {message ? <p className={`mt-3 font-mono text-[11px] ${message.error ? 'text-[var(--danger-text)]' : 'text-[var(--sage)]'}`} role={message.error ? 'alert' : 'status'}>{message.text}</p> : null}

      <dl className="mt-4 grid gap-x-6 gap-y-2 border-t border-[var(--line)] pt-3 font-mono text-[11px] leading-relaxed sm:grid-cols-[max-content_minmax(0,1fr)]" data-testid="guest-visibility">
        <dt className="text-dim">Visits</dt><dd className="text-foreground">{today} today (UTC) · {month} in the last 30 days</dd>
        {data.topics ? <><dt className="text-dim">Topics guests see</dt><dd className="text-foreground">{data.topics.shown} of {data.topics.total}</dd></> : null}
        <dt className="text-dim">Sources they can see</dt><dd className="text-foreground">{total(data.sources.shown)}: {counts(data.sources.shown)}</dd>
        <dt className="text-dim">Kept to you</dt><dd className="text-foreground">{total(data.sources.kept)}: {counts(data.sources.kept)}</dd>
      </dl>
      <p className="mt-3 max-w-[80ch] text-[12.5px] leading-relaxed text-muted-foreground">
        A topic shows only when guests can read every source behind it. To show or hide one source, open it from Sources and imports{data.choices ? ` (you have set ${plural(data.choices, 'source')} yourself)` : ''}. New podcasts, articles and transcripts are public as soon as they are processed, so do not add a private call or recording as a transcript without hiding it.
      </p>
    </section>
  );
}
