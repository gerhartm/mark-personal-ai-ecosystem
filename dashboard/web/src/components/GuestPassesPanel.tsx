import { useState } from 'react';
import { api, invalidate, useQuery } from '../lib/api';
import { Eyebrow } from './Desk';

type Status = 'unused' | 'active' | 'ended' | 'expired' | 'revoked';
type Pass = {
  id: string;
  label: string;
  status: Status;
  created_at: string;
  expires_at: string;
  used_at: string | null;
  session_until: string | null;
  revoked_at: string | null;
  asks_today: number;
};
type Passes = {
  available: boolean;
  passes: Pass[];
  visibility: { shown: Record<string, number>; hidden: Record<string, number>; mixed_topics?: { count: number; titles: string[] } };
};
type Made = { pass: Pass; password: string };

const ASKS_PER_DAY = 20;
const ORDER: Record<Status, number> = { active: 0, unused: 1, ended: 2, expired: 3, revoked: 4 };
const when = (value: string | null) => {
  const at = value ? new Date(value) : null;
  return at && !Number.isNaN(at.getTime()) ? at.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
};
const describe = (pass: Pass) => {
  if (pass.status === 'active') return `In use until ${when(pass.session_until)} · ${pass.asks_today} of ${ASKS_PER_DAY} questions today`;
  if (pass.status === 'unused') return `Not used yet · expires ${when(pass.expires_at)}`;
  if (pass.status === 'ended') return `Used ${when(pass.used_at)} · ended ${when(pass.session_until)}`;
  if (pass.status === 'expired') return `Never used · expired ${when(pass.expires_at)}`;
  return `Revoked ${when(pass.revoked_at)}`;
};
const counts = (kinds: Record<string, number>) => Object.entries(kinds).sort((a, b) => b[1] - a[1]).map(([kind, n]) => `${kind} ${n}`).join(' · ') || 'none';

/**
 * Guest passes: a one-time password Mark gives a friend for a 24-hour,
 * read-only look at Topics and the Timeline. The password is shown once, when
 * it is made; the server keeps only its hash.
 */
export function GuestPassesPanel() {
  const passes = useQuery<Passes>('/guest-passes', [], 60_000);
  const [label, setLabel] = useState('');
  const [made, setMade] = useState<Made | null>(null);
  const [copied, setCopied] = useState<'password' | 'invite' | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const data = passes.data;
  if (!data) return null;

  const refresh = () => { invalidate('/guest-passes'); passes.refetch(); };
  const make = async () => {
    setBusy(true);
    setMessage(null);
    setCopied(null);
    try {
      setMade(await api<Made>('/guest-passes', { method: 'POST', body: JSON.stringify({ label }) }));
      setLabel('');
      refresh();
    } catch (failure) {
      setMessage({ text: failure instanceof Error ? failure.message : 'The guest pass was not made.', error: true });
    } finally {
      setBusy(false);
    }
  };
  const revoke = async (pass: Pass) => {
    setConfirming(null);
    setMessage(null);
    try {
      await api(`/guest-passes/${encodeURIComponent(pass.id)}/revoke`, { method: 'POST', body: '{}' });
      if (made?.pass.id === pass.id) setMade(null);
      setMessage({ text: pass.status === 'active' ? `${pass.label} is signed out now.` : `${pass.label}'s password no longer works.` });
      refresh();
    } catch (failure) {
      setMessage({ text: failure instanceof Error ? failure.message : 'The pass was not revoked.', error: true });
    }
  };
  const invite = (password: string) => `Here's a pass to my crypto research site: ${window.location.origin}\nUsername: guest\nPassword: ${password}\nIt works once and stays open for 24 hours on the browser you sign in with.`;
  const copy = async (what: 'password' | 'invite', text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(what);
    } catch {
      setMessage({ text: 'Copying was blocked by the browser. Select the password and copy it instead.', error: true });
    }
  };
  const listed = [...data.passes].sort((a, b) => ORDER[a.status] - ORDER[b.status] || b.created_at.localeCompare(a.created_at));

  return (
    <section className="mt-6 rounded-[7px] border-2 border-[var(--line-strong)] bg-[var(--panel)] p-4" data-testid="guest-passes">
      <Eyebrow>Guest passes</Eyebrow>
      <p className="mb-3 max-w-[72ch] font-serif text-[13.5px] leading-relaxed text-muted-foreground">
        Give a friend a one-time password for a read-only look at Topics, topic pages and the Timeline. They sign in with the username <span className="font-mono text-[12.5px] text-foreground">guest</span> and the password. It works once, keeps them signed in for 24 hours on that browser, and expires after 7 days if it is never used. Guests can ask up to {ASKS_PER_DAY} questions a day. They never see the Haseeb or Tarun bot, Prep, Saved work, Sources and imports, Control center, your notes, your Telegram messages or the media archive.
      </p>
      {!data.available ? (
        <p className="font-mono text-[11.5px] text-[var(--accent-text)]">Guest passes work only with the password sign-in, which this server is not using.</p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="guest-pass-label" className="sr-only">Who the pass is for</label>
            <input id="guest-pass-label" value={label} maxLength={60} onChange={(event) => setLabel(event.target.value)} placeholder="Who it's for (optional)"
              onKeyDown={(event) => { if (event.key === 'Enter' && !busy) void make(); }}
              className="min-h-9 w-64 max-w-full rounded-md border border-[var(--line-strong)] bg-background px-3 text-[13.5px] text-foreground placeholder:text-dim focus:border-[var(--brass)] focus:outline-none" />
            <button type="button" className="desk-button secondary" disabled={busy} onClick={make}>{busy ? 'Making' : 'Make a guest pass'}</button>
          </div>

          {made ? (
            <div className="mt-3 rounded-[5px] border border-[var(--brass)] bg-background px-3.5 py-3" data-testid="guest-pass-made">
              <p className="font-mono text-[11px] tracking-[0.08em] uppercase text-dim">Password for {made.pass.label}</p>
              <p className="mt-1 select-all font-mono text-[20px] tracking-[0.08em] text-foreground" data-testid="guest-pass-password">{made.password}</p>
              <p className="mt-1 font-mono text-[11px] leading-relaxed text-muted-foreground">Shown only now. Username: guest · works once · expires unused {when(made.pass.expires_at)}.</p>
              <div className="mt-2 flex flex-wrap items-center gap-3">
                <button type="button" className="font-mono text-[11.5px] text-[var(--accent-text)] underline underline-offset-2" onClick={() => void copy('password', made.password)}>{copied === 'password' ? 'Password copied' : 'Copy password'}</button>
                <button type="button" className="font-mono text-[11.5px] text-[var(--accent-text)] underline underline-offset-2" onClick={() => void copy('invite', invite(made.password))}>{copied === 'invite' ? 'Invite copied' : 'Copy an invite message'}</button>
                <button type="button" className="font-mono text-[11.5px] text-dim" onClick={() => { setMade(null); setCopied(null); }}>Done</button>
              </div>
            </div>
          ) : null}

          {listed.length ? (
            <ul className="mt-4 divide-y divide-[var(--line)] rounded-[5px] border border-[var(--line)]" data-testid="guest-pass-list">
              {listed.map((pass) => (
                <li key={pass.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 px-3 py-2.5">
                  <div className="min-w-0">
                    <p className={`text-[13.5px] ${pass.status === 'active' || pass.status === 'unused' ? 'text-foreground' : 'text-muted-foreground'}`}>{pass.label}</p>
                    <p className={`font-mono text-[11px] ${pass.status === 'active' ? 'text-[var(--sage)]' : 'text-dim'}`}>{describe(pass)}</p>
                  </div>
                  {pass.status === 'active' || pass.status === 'unused' ? (
                    confirming === pass.id ? (
                      <span className="flex items-center gap-2 font-mono text-[11px]">
                        <span className="text-muted-foreground">{pass.status === 'active' ? 'Sign them out now?' : 'Cancel this password?'}</span>
                        <button type="button" className="text-[var(--accent-text)]" onClick={() => void revoke(pass)}>Revoke</button>
                        <button type="button" className="text-dim" onClick={() => setConfirming(null)}>Keep</button>
                      </span>
                    ) : (
                      <button type="button" className="font-mono text-[11px] text-[var(--accent-text)] underline underline-offset-2" onClick={() => setConfirming(pass.id)}>Revoke</button>
                    )
                  ) : null}
                </li>
              ))}
            </ul>
          ) : <p className="mt-3 font-mono text-[11px] text-dim">No guest passes yet.</p>}
        </>
      )}
      {message ? <p className={`mt-3 font-mono text-[11px] ${message.error ? 'text-[var(--danger-text)]' : 'text-[var(--sage)]'}`} role={message.error ? 'alert' : 'status'}>{message.text}</p> : null}

      <div className="mt-4 border-t border-[var(--line)] pt-3 font-mono text-[11px] leading-relaxed" data-testid="guest-visibility">
        <p className="text-muted-foreground">Sources guests can read: <span className="text-foreground">{counts(data.visibility.shown)}</span></p>
        <p className="text-muted-foreground">Kept to you: <span className="text-foreground">{counts(data.visibility.hidden)}</span></p>
        <p className="mt-1 text-dim">Podcasts and articles you sent through Satoshi count as podcasts and articles. Your notes on claims and your reading marks are never shown, and an analysis written from any of your own material is left off the guest's page.</p>
        {data.visibility.mixed_topics?.count ? (
          <p className="mt-1 text-dim" data-testid="guest-mixed-topics">
            {data.visibility.mixed_topics.count === 1 ? '1 topic mixes' : `${data.visibility.mixed_topics.count} topics mix`} your own material with public sources. Guests see only the public claims, but the topic's title was written from all of them{data.visibility.mixed_topics.titles.length ? <>, for example: <span className="text-muted-foreground">{data.visibility.mixed_topics.titles.map((title) => `“${title}”`).join(', ')}</span></> : null}.
          </p>
        ) : null}
      </div>
    </section>
  );
}
