import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, invalidate, useQuery } from '../lib/api';
import { formatDate, plural } from '../lib/desk';

type Correction = { wrong: string; right: string };
type Item = Correction & {
  id: string;
  lead: string;
  tail: string;
  label: string;
  also: string[];
  ready: boolean;
  kind: 'claim' | 'topic';
  source_id: string | null;
  source_title: string | null;
  topic_key: string | null;
  topic_title: string | null;
};
type Proposal = {
  id: string;
  created_at: string;
  groups: Array<Correction & { count: number }>;
  claims: number;
  topics: number;
  items: Item[];
  analysis: Array<{ key: string; title: string; wrong: string[] }>;
};
type NamesStatus = {
  list: { text: string; entries: Correction[]; names: string[]; updated_at: string | null; updated_by: string | null };
  proposal: Proposal | null;
  last: { at: string; changes: number } | null;
};

const joinWords = (words: string[]) => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`);
const lower = (label: string) => `${label.charAt(0).toLowerCase()}${label.slice(1)}`;

/**
 * Name spellings: Mark's list of names a transcript got wrong, a preview of
 * every place a wrong spelling appears in what the site wrote from its
 * sources, and correcting the places he ticks. Quotes and source text keep
 * the transcript's spelling, and the last apply can be undone. The right
 * spellings form the names list he gives ElevenLabs and the cleanup script.
 */
export function NameCorrectionsPanel() {
  const status = useQuery<NamesStatus>('/prompt-controls/names');
  const data = status.data;
  const proposal = data?.proposal ?? null;
  const [draft, setDraft] = useState<string | null>(null);
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [confirm, setConfirm] = useState<'apply' | 'undo' | null>(null);
  const [sending, setSending] = useState(false);
  const [copied, setCopied] = useState(false);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);

  // A wrong spelling can also be a real word ("X Layer"), so a new preview starts with nothing ticked.
  useEffect(() => {
    setTicked(new Set());
    setConfirm(null);
  }, [proposal?.id]);

  const send = async (path: string, init: RequestInit, done: (result: any) => string) => {
    setSending(true);
    setMessage(null);
    try {
      const result = await api<any>(path, init);
      const text = done(result);
      setMessage(text ? { text } : null);
      setConfirm(null);
      for (const prefix of ['/topics', '/timeline', '/sources', '/events', '/prompt-controls/topics']) invalidate(prefix);
      status.refetch();
      return true;
    } catch (failure) {
      setMessage({ text: failure instanceof Error ? failure.message : 'That did not work. Nothing was changed.', error: true });
      return false;
    } finally {
      setSending(false);
    }
  };
  const post = (path: string, body: object, done: (result: any) => string) => send(path, { method: 'POST', body: JSON.stringify(body) }, done);

  const copyNames = async () => {
    try {
      await navigator.clipboard.writeText((data?.list.names ?? []).join(', '));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      setMessage({ text: 'Copy could not reach the clipboard. Select the names and copy them directly.', error: true });
    }
  };

  if (!data) return null;
  const text = draft ?? data.list.text;
  const edited = draft !== null && draft.trim() !== data.list.text.trim();
  const ready = (proposal?.items ?? []).filter((item) => item.ready);
  const chosen = ready.filter((item) => ticked.has(item.id));
  const setMany = (ids: string[], on: boolean) => setTicked((current) => {
    const next = new Set(current);
    for (const id of ids) if (on) next.add(id); else next.delete(id);
    return next;
  });

  return (
    <div className="mt-6 border-t border-[var(--line)] pt-4" data-testid="names-panel">
      <p className="mb-3 max-w-[68ch] font-serif text-[13.5px] leading-relaxed text-muted-foreground">
        Name spellings: correct names a transcript got wrong, such as "Michael Nado" for Michael Nadeau, in claims, explanations, headlines, timeline labels, named entities and topic titles. Quotes and the sources keep the transcript's spelling, and a corrected claim says so beside its quote. Write one correction per line as wrong → right, or a name on its own to add it to the names list. Nothing changes until you apply the places you tick, and the last apply can be undone.
      </p>
      <label htmlFor="name-corrections" className="mb-1.5 block font-mono text-[11px] text-dim">Corrections and names</label>
      <textarea
        id="name-corrections"
        value={text}
        onChange={(event) => { setDraft(event.target.value); setMessage(null); }}
        spellCheck={false}
        rows={Math.min(24, Math.max(6, text.split('\n').length + 1))}
        className="w-full max-w-[52ch] resize-y rounded-[5px] border border-[var(--line-strong)] bg-background px-3.5 py-3 font-mono text-[13px] leading-relaxed text-foreground focus:border-[var(--brass)] focus:outline-none"
      />
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button type="button" className="desk-button secondary" disabled={!edited || sending}
          onClick={async () => {
            if (await send('/prompt-controls/names', { method: 'PUT', body: JSON.stringify({ text }) }, () => 'List saved.')) setDraft(null);
          }}>Save the list</button>
        {edited ? (
          <button type="button" className="font-mono text-[11px] text-dim underline-offset-2 hover:underline" onClick={() => { setDraft(null); setMessage(null); }}>Cancel changes</button>
        ) : (
          <span className="font-mono text-[11px] text-dim">
            {data.list.updated_at ? `Saved ${formatDate(data.list.updated_at)}` : 'Starting list: misspellings found in the research and recent transcripts'} · {plural(data.list.entries.length, 'correction')}
          </span>
        )}
      </div>

      {data.list.names.length ? (
        <div className="mt-4 max-w-[68ch]" data-testid="names-list">
          <p className="mb-1.5 font-mono text-[11px] text-dim">Names list, for ElevenLabs keyterms and the transcript cleanup script</p>
          <p className="rounded-[5px] border border-[var(--line)] px-3 py-2 font-serif text-[13.5px] leading-relaxed text-foreground select-all">{data.list.names.join(', ')}</p>
          <button type="button" className="mt-1.5 font-mono text-[11px] text-[var(--accent-text)] underline-offset-2 hover:underline" onClick={copyNames}>
            {copied ? 'Copied' : 'Copy the names'}
          </button>
        </div>
      ) : null}

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <button type="button" className="desk-button secondary" disabled={edited || sending}
          onClick={() => post('/prompt-controls/names/preview', {}, () => '')}>
          {proposal ? 'Find them again' : 'Find wrong spellings'}
        </button>
        {edited ? <span className="font-mono text-[11px] text-dim">Save the list first.</span> : null}
        {data.last ? (
          confirm === 'undo' ? (
            <span className="flex flex-wrap items-center gap-2 rounded-[5px] border border-[var(--line)] px-2.5 py-2">
              <span className="font-mono text-[11px] text-muted-foreground">Put back the transcript spellings? A place changed since keeps its newer wording.</span>
              <button type="button" className="font-mono text-[11px] text-[var(--accent-text)]" disabled={sending}
                onClick={() => post('/prompt-controls/names/undo', {}, (result) => `Put back the transcript spelling in ${plural(result.restored, 'place')}.${result.skipped ? ` ${plural(result.skipped, 'place')} changed since and kept the newer wording.` : ''}`)}>Confirm</button>
              <button type="button" className="font-mono text-[11px] text-dim" onClick={() => setConfirm(null)}>Cancel</button>
            </span>
          ) : (
            <button type="button" className="font-mono text-[11px] text-[var(--accent-text)] underline-offset-2 hover:underline" onClick={() => setConfirm('undo')}>
              Undo the last correction ({plural(data.last.changes, 'place')}, {formatDate(data.last.at)})
            </button>
          )
        ) : null}
      </div>

      {proposal ? (
        <div className="mt-4" data-testid="names-preview">
          <p className="font-mono text-[11px] leading-relaxed text-[var(--sage)]">
            Preview from {formatDate(proposal.created_at)}: {proposal.items.length ? `${plural(proposal.items.length, 'place')} to correct, in ${plural(proposal.claims, 'claim')}${proposal.topics ? ` and ${plural(proposal.topics, 'topic')}` : ''}.` : 'no wrong spellings found.'}
          </p>
          {proposal.items.length ? (
            <>
              <div className="mt-3 flex flex-wrap gap-3 font-mono text-[11px] text-dim">
                <span>{chosen.length} of {ready.length} ticked</span>
                <button type="button" className="underline-offset-2 hover:underline" onClick={() => setTicked(new Set(ready.map((item) => item.id)))}>Tick all</button>
                <button type="button" className="underline-offset-2 hover:underline" onClick={() => setTicked(new Set())}>Untick all</button>
              </div>
              {proposal.groups.map((group) => {
                const members = proposal.items.filter((item) => item.wrong === group.wrong);
                const open = members.filter((item) => item.ready).map((item) => item.id);
                return (
                  <section key={group.wrong} className="mt-4" data-testid="names-group">
                    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                      <h4 className="text-[14px] font-medium text-foreground">{group.wrong} → {group.right}</h4>
                      <span className="font-mono text-[11px] text-dim">{plural(group.count, 'place')}</span>
                      <button type="button" className="font-mono text-[11px] text-dim underline-offset-2 hover:underline" onClick={() => setMany(open, true)}>Tick these</button>
                      <button type="button" className="font-mono text-[11px] text-dim underline-offset-2 hover:underline" onClick={() => setMany(open, false)}>Untick these</button>
                    </div>
                    <ul className="mt-2 space-y-2">
                      {members.map((item) => (
                        <li key={item.id} className="rounded-[5px] border border-[var(--line)] px-3 py-2.5" data-testid="name-item">
                          <label className="flex cursor-pointer items-start gap-2.5">
                            <input type="checkbox" className="mt-1" disabled={!item.ready} checked={ticked.has(item.id)}
                              onChange={(event) => setMany([item.id], event.target.checked)} />
                            <span className="min-w-0">
                              <span className="block font-mono text-[11px] text-dim">{item.label}{item.also.length ? ` · also the ${joinWords(item.also.map(lower))}` : ''}</span>
                              <span className="mt-0.5 block font-serif text-[14px] leading-relaxed text-foreground">
                                {item.lead}
                                <del className="text-[var(--danger-text)]">{item.wrong}</del>{' '}
                                <ins className="text-[var(--accent-text)] no-underline">{item.right}</ins>
                                {item.tail}
                              </span>
                            </span>
                          </label>
                          <p className="mt-1 pl-6 font-mono text-[11px] text-dim">
                            {item.kind === 'claim' && item.source_title ? `${item.source_title} · ` : ''}
                            {item.topic_key ? (
                              <Link className="text-[var(--accent-text)] underline-offset-2 hover:underline" to={`/topics/${encodeURIComponent(item.topic_key)}`}>
                                {item.kind === 'claim' ? 'Open its topic' : 'Open the topic'}
                              </Link>
                            ) : item.source_id ? (
                              <Link className="text-[var(--accent-text)] underline-offset-2 hover:underline" to={`/sources/${encodeURIComponent(item.source_id)}`}>Open the source</Link>
                            ) : null}
                          </p>
                          {!item.ready ? <p className="mt-1 pl-6 font-mono text-[11px] text-[var(--danger-text)]">This text has changed since the preview, so it can't be corrected from here. Find them again.</p> : null}
                        </li>
                      ))}
                    </ul>
                  </section>
                );
              })}
            </>
          ) : null}

          {proposal.analysis.length ? (
            <div className="mt-4 max-w-[68ch] font-serif text-[13.5px] leading-relaxed text-muted-foreground" data-testid="names-analysis">
              <p>These analysis pages repeat a wrong spelling and are not changed here. Rewrite them under Analysis after correcting, to pick up the right spelling:</p>
              <ul className="mt-1.5 list-disc space-y-0.5 pl-5">
                {proposal.analysis.map((page) => (
                  <li key={page.key}>
                    <Link className="text-[var(--accent-text)] underline-offset-2 hover:underline" to={`/topics/${encodeURIComponent(page.key)}`}>{page.title}</Link>
                    <span className="font-mono text-[11px] text-dim"> ({page.wrong.join(', ')})</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          <div className="mt-4 flex flex-wrap items-center gap-2">
            {ready.length ? (
              confirm === 'apply' ? (
                <span className="flex flex-wrap items-center gap-2 rounded-[5px] border border-[var(--line)] px-2.5 py-2">
                  <span className="font-mono text-[11px] text-muted-foreground">Correct {plural(chosen.length, 'place')}? Quotes and the sources keep the transcript's spelling, and you can undo it.</span>
                  <button type="button" className="font-mono text-[11px] text-[var(--accent-text)]" disabled={sending}
                    onClick={() => post('/prompt-controls/names/apply', { accept: chosen.map((item) => item.id) },
                      (result) => `Corrected ${plural(result.applied, 'place')}.${result.skipped ? ` Skipped ${plural(result.skipped, 'place')} that changed since the preview.` : ''}`)}>Confirm</button>
                  <button type="button" className="font-mono text-[11px] text-dim" onClick={() => setConfirm(null)}>Cancel</button>
                </span>
              ) : (
                <button type="button" className="desk-button" disabled={!chosen.length || sending} onClick={() => setConfirm('apply')}>
                  Correct {plural(chosen.length, 'place')}
                </button>
              )
            ) : null}
            <button type="button" className="font-mono text-[11px] text-dim underline-offset-2 hover:underline" disabled={sending}
              onClick={() => post('/prompt-controls/names/discard', {}, () => 'Preview discarded. Nothing was changed.')}>Discard preview</button>
          </div>
        </div>
      ) : null}
      {message ? <p className={`mt-3 font-mono text-[11px] leading-relaxed ${message.error ? 'text-[var(--danger-text)]' : 'text-[var(--sage)]'}`} role={message.error ? 'alert' : 'status'}>{message.text}</p> : null}
    </div>
  );
}
