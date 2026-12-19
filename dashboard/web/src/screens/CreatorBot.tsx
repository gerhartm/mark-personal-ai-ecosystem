import { useWorkflowRestore, WorkflowHistory } from './SavedWork';
import { Children, useEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react';
import { useSearchParams } from 'react-router-dom';
import ReactMarkdown from 'react-markdown';
import { api, invalidate, useQuery } from '../lib/api';
import { Eyebrow, ViewHead } from '../components/Desk';
import { compact, formatDate, sourceKind } from '../lib/desk';
import './creator-bot.css';

const TONES = ['contrarian', 'analytical', 'wry', 'earnest', 'punchy'];
const LENGTHS = ['short', 'medium', 'long'];

type CreatorFormat = 'tweet' | 'blog';
type Citation = {
  id: string;
  quote: string | null;
  inference: string;
  source: {
    id: string;
    kind: 'event' | 'source';
    title: string;
    who: string;
    when: string;
    source_type: string;
    url: string;
  };
};
type Borrowed = { id: string; line: string; use: string; source: { title: string; when: string } | null };
type MarkKind = 'view' | 'words' | 'fact';
type Mark = { span: string; from: MarkKind; id: string; basis?: string; source: { title: string; when: string } | null };
type Output = { text: string; angle: string; citations: Citation[]; borrowed?: Borrowed[]; marks?: Mark[] };
type Side = 'main' | 'second';
type CreatorResult = { id: string; revision: number; outputs: Output[]; format: CreatorFormat; creator?: string; side?: Side; model?: string };
type Material = { episodes: number; models?: { main: string; second: string | null } };
/** One model's version on the page: what it wrote, whether it is writing, and what went wrong. */
type Version = { result: CreatorResult | null; busy: boolean; error: string; seconds: number | null; revising: boolean };

const IDLE: Version = { result: null, busy: false, error: '', seconds: null, revising: false };
const SIDES: Side[] = ['main', 'second'];

/** A fresh key shared by both sides of one request, so Saved work can show them together. */
const pairKey = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `pair-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`);

/** "gpt-6.2-astra" reads as Astra, unless both versions would get the same short name. */
const shortModel = (model: string) => { const last = model.split('-').pop() || model; return last.charAt(0).toUpperCase() + last.slice(1); };
const modelTitle = (model: string | null | undefined, other: string | null | undefined) =>
  !model ? 'Model' : other && shortModel(other) === shortModel(model) ? model : shortModel(model);

export function CreatorBot({ creator }: { creator: 'Haseeb' | 'Tarun' }) {
  const material = useQuery<Material>(`/creator/material?creator=${creator}`);
  const [prompt, setPrompt] = useState('');
  const [format, setFormat] = useState<CreatorFormat>('tweet');
  const [count, setCount] = useState('3');
  const [tone, setTone] = useState(creator === 'Haseeb' ? 'contrarian' : 'analytical');
  const [length, setLength] = useState('medium');
  const [customTone, setCustomTone] = useState('');
  const [versions, setVersions] = useState<Record<Side, Version>>({ main: IDLE, second: IDLE });
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  const [copied, setCopied] = useState<string | null>(null);
  // The settings the drafts on screen were written from, so edits mark them out of date instead of clearing them.
  const [basis, setBasis] = useState<string | null>(null);
  const [showMarks, setShowMarks] = useState(true);
  const [pair, setPair] = useState('');
  const [params, setParams] = useSearchParams();
  const current = useRef(versions);
  current.current = versions;
  const ids = useRef<Partial<Record<Side, string>>>({});
  // What each side last asked for (the revision notes, or none), for Try again.
  const lastAsk = useRef<Record<Side, string>>({ main: '', second: '' });
  const versionsArea = useRef<HTMLDivElement>(null);
  const post = useYourPost(creator);

  const models = material.data?.models;
  const sides: Side[] = models?.second || versions.second.result || versions.second.busy || versions.second.error ? SIDES : ['main'];
  const sideBySide = sides.length > 1;
  const modelOf = (side: Side) => versions[side].result?.model ?? (side === 'main' ? models?.main : models?.second) ?? null;
  const titleOf = (side: Side) => modelTitle(modelOf(side), modelOf(side === 'main' ? 'second' : 'main'));
  const settingsKey = JSON.stringify([prompt.trim(), format, count, tone, length, customTone.trim()]);
  const anyResult = sides.some((side) => versions[side].result?.outputs.length);
  const busy = sides.some((side) => versions[side].busy);
  const stale = Boolean(anyResult && basis && basis !== settingsKey);
  const renderedFormat = SIDES.map((side) => versions[side].result?.format).find(Boolean) ?? format;
  const ready = Boolean(material.data || material.error);

  const copy = async (text: string, key: string) => {
    try { await navigator.clipboard.writeText(text); setCopied(key); window.setTimeout(() => setCopied(null), 2500); }
    catch { setError('Copy could not access the clipboard. Select the output text and copy it directly.'); }
  };

  /** Puts a saved draft in its own model's column; a draft already on screen (just written here) is left as it is. */
  const place = (result: CreatorResult, input: any) => {
    const side: Side = input?.side === 'second' || result?.side === 'second' ? 'second' : 'main';
    const shown = current.current[side].result;
    if (current.current[side].busy || (shown && shown.id === result.id && shown.revision === result.revision)) return;
    setVersions((state) => ({ ...state, [side]: { ...IDLE, result } }));
    ids.current[side] = result.id;
    setPrompt(input.prompt); setFormat(input.format); setCount(String(input.count)); setTone(input.tone); setLength(input.length); setCustomTone(input.customTone || '');
    if (input.pair) setPair(input.pair);
    setBasis(JSON.stringify([String(input.prompt ?? '').trim(), input.format, String(input.count), input.tone, input.length, String(input.customTone ?? '').trim()]));
  };
  const saved = useWorkflowRestore((result, input) => {
    if (result.creator !== creator) { setError('This saved draft belongs to another creator. Open it from Saved work.'); return; }
    place(result, input);
  });
  // The other side of a saved pair opens next to it, at the same revision where it has one.
  const alsoId = params.get('also');
  const also = useQuery<any>(alsoId ? `/workflows/${encodeURIComponent(alsoId)}` : null);
  const revisionParam = params.get('revision');
  useEffect(() => {
    const list = also.data?.revisions ?? [];
    const chosen = (revisionParam != null && list.find((item: any) => item.revision === Number(revisionParam))) || list[0];
    if (chosen && chosen.result?.creator === creator) place(chosen.result, chosen.input);
    // place reads the latest state through refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [also.data, revisionParam, creator]);

  /** Keeps both drafts in the address, so a refresh or the back button reopens the pair. */
  const rememberDrafts = () => {
    const [first, other] = [ids.current.main, ids.current.second].filter(Boolean) as string[];
    const next = new URLSearchParams();
    if (first) next.set('saved', first);
    if (other) next.set('also', other);
    setParams(next, { replace: true });
  };

  /** Writes one side's version: a new draft, or a revision of the one on screen when there are notes. */
  const write = async (side: Side, key: string, notes = ''): Promise<boolean> => {
    const prior = current.current[side].result;
    lastAsk.current[side] = notes;
    setVersions((state) => ({ ...state, [side]: { ...state[side], busy: true, error: '', revising: Boolean(notes && prior), ...(notes && prior ? {} : { result: null, seconds: null }) } }));
    const started = performance.now();
    try {
      const response = await api<CreatorResult>('/creator', {
        method: 'POST',
        body: JSON.stringify({
          creator,
          format,
          count: Number(count),
          tone,
          custom_tone: customTone.trim(),
          length,
          prompt: prompt.trim(),
          side,
          pair: key,
          feedback: notes && prior ? notes : '',
          prior_output: notes && prior ? prior.outputs.map((output) => output.text) : [],
          draft_id: notes && prior ? prior.id : undefined,
        }),
      });
      setVersions((state) => ({ ...state, [side]: { ...IDLE, result: response, seconds: Math.round((performance.now() - started) / 1000) } }));
      ids.current[side] = response.id;
      rememberDrafts();
      // Both saved drafts are read again, so the revision list and the other side stay current.
      invalidate('/workflows/');
      saved.query.refetch();
      also.refetch();
      return true;
    } catch (failure) {
      setVersions((state) => ({ ...state, [side]: { ...state[side], busy: false, revising: false, error: failure instanceof Error ? failure.message : 'Generation failed' } }));
      return false;
    }
  };

  const generate = () => {
    if (!prompt.trim() || busy || !ready) return;
    const key = pairKey();
    setPair(key);
    setError('');
    setBasis(settingsKey);
    ids.current = {};
    setParams(new URLSearchParams(), { replace: true });
    for (const side of sides) void write(side, key);
  };

  const revise = async () => {
    const notes = feedback.trim();
    const targets = sides.filter((side) => current.current[side].result?.outputs.length);
    if (!notes || busy || !targets.length) return;
    const key = pair || pairKey();
    setPair(key);
    setError('');
    setBasis(settingsKey);
    const done = await Promise.all(targets.map((side) => write(side, key, notes)));
    if (done.every(Boolean)) setFeedback('');
  };

  const retry = (side: Side) => {
    if (busy || !prompt.trim()) return;
    const key = pair || pairKey();
    setPair(key);
    void write(side, key, lastAsk.current[side]);
  };

  const anyMarks = sides.some((side) => versions[side].result?.outputs.some((output) => output.marks?.length));
  const shown = sides.some((side) => versions[side].result || versions[side].busy || versions[side].error);
  return (
    <section>
      <ViewHead title={`${creator} bot`} />
      <WorkflowHistory id={ids.current.main ?? ids.current.second} query={saved.query} />
      <div className="creator-bot-wrap">
        <div className="creator-bot-card">
          <Eyebrow>What's your post about?</Eyebrow>
          <textarea
            className="creator-prompt"
            rows={3}
            value={prompt}
            onChange={(event) => { setPrompt(event.target.value); setError(''); }}
            placeholder={creator === 'Haseeb'
              ? 'e.g. why perp DEX fee compression is a distribution story, not an execution story'
              : 'e.g. why token governance is really a legitimacy problem, not a voting problem'}
          />
          <OptionRow label="Format" values={['tweet', 'blog post']} active={format === 'tweet' ? 'tweet' : 'blog post'} setActive={(value) => { setFormat(value === 'tweet' ? 'tweet' : 'blog'); setVersions({ main: IDLE, second: IDLE }); ids.current = {}; setFeedback(''); setError(''); }} />
          {format === 'tweet' ? <OptionRow label="Tweets" values={['1', '3', '5']} active={count} setActive={setCount} /> : null}
          <OptionRow label="Tone" values={TONES} active={tone} setActive={setTone} />
          <label className="creator-custom">
            <span>Your own tone</span>
            <textarea
              rows={2}
              value={customTone}
              onChange={(event) => setCustomTone(event.target.value)}
              placeholder={creator === 'Haseeb'
                ? 'Describe the voice you want in your own words — e.g. blunter, more first-principles, fewer hedges, one concrete example per point.'
                : 'Describe the voice you want in your own words — e.g. more patient, more first-principles, fewer asides, one concrete example per point.'}
            />
          </label>
          <div className="creator-last-row">
            <OptionRow label="Length" values={LENGTHS} active={length} setActive={setLength} />
            <button type="button" onClick={generate} disabled={busy || !prompt.trim() || !ready}>{busy ? 'Writing…' : 'Generate'}</button>
          </div>
          <p className="creator-count">
            {material.data
              ? `Works ${creator}'s lines and opinions from ${material.data.episodes} episode${material.data.episodes === 1 ? '' : 's'} he speaks on into your post${models?.second ? `, written by ${titleOf('main')} and ${titleOf('second')} side by side` : ''}`
              : 'Reading the episodes…'}
          </p>
        </div>
      </div>

      <div className={sideBySide ? 'creator-bot-wide' : 'creator-bot-wrap'}>
        <div className="creator-bot-card creator-output">
          <div className="flex items-center gap-3">
            <Eyebrow>{sideBySide ? 'Both versions' : 'Output'}</Eyebrow>
            {anyMarks ? (
              <label className="ml-auto flex items-center gap-1.5 font-mono text-[11px] text-dim">
                <input type="checkbox" checked={showMarks} onChange={(event) => setShowMarks(event.target.checked)} />
                Show where it came from
              </label>
            ) : null}
          </div>
          {showMarks && anyMarks ? <MarkLegend creator={creator} /> : null}
          {error ? <p className="creator-error" role="alert">{error}</p> : null}
          {stale && !busy ? <p role="status" className="mb-3 rounded-[5px] border border-dashed border-[var(--brass)] px-3 py-2 text-[13px] text-muted-foreground">You changed the prompt or settings since {sideBySide ? 'these drafts' : 'this draft'}. Generate to write new ones, or revise below.</p> : null}
          {!shown ? <p className="creator-empty">Nothing generated yet — write a prompt above and hit Generate.</p> : null}
          {shown ? (
            <div ref={versionsArea} className={sideBySide ? 'creator-columns' : ''} data-testid="creator-versions">
              {sides.map((side) => (
                <VersionColumn
                  key={side}
                  side={side}
                  title={sideBySide ? titleOf(side) : null}
                  model={modelOf(side)}
                  version={versions[side]}
                  format={versions[side].result?.format ?? renderedFormat}
                  creator={creator}
                  showMarks={showMarks}
                  copied={copied}
                  onCopy={copy}
                  onAdd={post.add}
                  onRetry={() => retry(side)}
                  canRetry={!busy && Boolean(prompt.trim())}
                />
              ))}
            </div>
          ) : null}
          {anyResult ? (
            <div data-testid="creator-feedback" className="mt-4 border-t border-[var(--line)] pt-4">
              <Eyebrow>Feedback · suggest changes</Eyebrow>
              <textarea className="mt-1.5 w-full resize-none rounded-[5px] border border-[var(--line)] bg-[var(--panel-2)] px-3 py-2 text-[12.5px] leading-relaxed text-foreground placeholder:text-dim focus-visible:border-[var(--brass)] focus-visible:outline-none" rows={2} value={feedback} onChange={(event) => setFeedback(event.target.value)} placeholder="e.g. make the second angle sharper and cut the final sentence" />
              <div className="mt-2 flex items-center gap-3">
                <p className="m-0 font-mono text-[11px] text-dim">{sideBySide ? 'Regenerates both versions above with your notes applied' : 'Regenerates the draft above with your notes applied'}</p>
                <button className="ml-auto rounded border border-[var(--brass)] px-[13px] py-1.5 font-mono text-[11.5px] tracking-[0.05em] text-[var(--accent-text)] transition-colors disabled:opacity-40" type="button" onClick={revise} disabled={busy || !feedback.trim()}>{busy ? 'Revising…' : sideBySide ? 'Revise both' : 'Revise'}</button>
              </div>
            </div>
          ) : null}
          <SelectionAdd area={versionsArea} onAdd={post.add} />
        </div>
        {anyResult || post.text ? <YourPost post={post} format={renderedFormat} /> : null}
      </div>
    </section>
  );
}

/** One model's version: its drafts with their marks, Copy and Add on each, and the works it cited. */
function VersionColumn({ side, title, model, version, format, creator, showMarks, copied, onCopy, onAdd, onRetry, canRetry }: {
  side: Side;
  title: string | null;
  model: string | null;
  version: Version;
  format: CreatorFormat;
  creator: string;
  showMarks: boolean;
  copied: string | null;
  onCopy: (text: string, key: string) => void;
  onAdd: (text: string) => void;
  onRetry: () => void;
  canRetry: boolean;
}) {
  const outputs = version.result?.outputs ?? [];
  const name = title ?? 'this model';
  return (
    <div className="creator-column" data-testid="creator-column" data-side={side}>
      {title ? (
        <div className="creator-column-head">
          <b>{title}</b>
          <small>{model && model !== title ? model : ''}{version.seconds ? `${model && model !== title ? ' · ' : ''}${version.seconds} s` : ''}</small>
        </div>
      ) : null}
      {version.error ? (
        <div className="creator-column-error" role="alert">
          <p>{title ? `${title}: ` : ''}{version.error}</p>
          <button type="button" onClick={onRetry} disabled={!canRetry}>Try again</button>
        </div>
      ) : null}
      {version.busy ? <p className="creator-empty" role="status">{version.revising ? `Revising with ${name}…` : `Writing with ${name}…`}</p> : null}
      {outputs.map((output, index) => {
        const key = `${side}-${index}`;
        return (
          <article data-testid="creator-draft" className={`mb-2.5 rounded-[7px] border border-[var(--line)] bg-card px-[14px] py-[13px] transition-colors last:mb-0 hover:border-[var(--brass)]${version.revising ? ' opacity-60' : ''}`} key={`${output.angle}-${index}`}>
            <div className="mb-2 flex items-center gap-2">
              <span className="min-w-0 truncate font-mono text-[11px] tracking-[0.09em] uppercase text-dim">{output.angle || `angle ${index + 1}`}</span>
              <small className="ml-auto shrink-0 font-mono text-[11px] text-dim">{format === 'blog' ? `${output.text.trim().split(/\s+/).length} words` : `${output.text.length}/280`}</small>
              <button className="shrink-0 rounded border border-[var(--line)] px-2 py-[3px] font-mono text-[11px] text-muted-foreground transition-colors hover:border-[var(--brass)] hover:text-foreground" type="button" onClick={() => onCopy(output.text, key)}>{copied === key ? 'Copied' : 'Copy'}</button>
              <button data-testid="creator-add-output" className="shrink-0 rounded border border-[var(--line)] px-2 py-[3px] font-mono text-[11px] text-muted-foreground transition-colors hover:border-[var(--brass)] hover:text-foreground" type="button" title={`Add this whole ${format === 'blog' ? 'post' : 'tweet'} to your post`} onClick={() => onAdd(output.text)}>Add</button>
            </div>
            {format === 'blog'
              ? <BlogOutput text={output.text} marks={showMarks ? output.marks : undefined} creator={creator} />
              : <p data-testid="creator-tweet" className="m-0 text-[15px] leading-[1.55] text-pretty text-foreground">{showMarks ? markText(output.text, output.marks, creator) : output.text}</p>}
            {output.marks?.length ? <MarkSources marks={output.marks} creator={creator} /> : output.borrowed?.length ? (
              <div data-testid="creator-borrowed" className="mt-3 border-t border-dashed border-[var(--line)] pt-2.5">
                <p className="m-0 mb-1.5 font-mono text-[11px] tracking-[0.09em] uppercase text-dim">Lines from {creator}</p>
                <ul className="m-0 list-none space-y-1.5 p-0">
                  {output.borrowed.map((item, lineIndex) => (
                    <li key={`${index}-${lineIndex}`} className="text-[13px] leading-relaxed text-muted-foreground">
                      <span className="font-serif text-foreground">“{item.line}”</span>
                      <span className="ml-1.5 font-mono text-[11px] text-dim">{item.use}{item.source?.title ? ` · ${compact(item.source.title, 70)}` : ''}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </article>
        );
      })}
      {outputs.length ? <WorksCited outputs={outputs} /> : null}
    </div>
  );
}

/** The sources behind one version, folded away until opened. */
function WorksCited({ outputs }: { outputs: Output[] }) {
  const total = new Set(outputs.flatMap((output) => output.citations.map((citation) => citation.id))).size;
  return (
    <details className="creator-cited">
      <summary>Works cited · {total} source{total === 1 ? '' : 's'}</summary>
      <div className="mt-2 space-y-4">
        {outputs.map((output, outputIndex) => (
          <section key={`citations-${outputIndex}`}>
            {outputs.length > 1 ? <p className="mb-1.5 font-mono text-[11px] tracking-[0.12em] uppercase text-dim">{output.angle} · {output.citations.length} source{output.citations.length === 1 ? '' : 's'}</p> : null}
            <div className="space-y-2.5">
              {output.citations.map((citation) => (
                <div data-testid="creator-citation" className="border-l-2 border-[var(--brass)] pl-3" key={`${outputIndex}-${citation.id}`}>
                  <p className="m-0 font-mono text-[11px] tracking-[0.09em] uppercase text-[var(--accent-text)]">{sourceKind(citation.source.source_type)} · {compact(citation.source.title, 110)}</p>
                  {citation.quote ? <blockquote className="mt-1 mb-0 font-serif text-[13.5px] leading-relaxed text-muted-foreground">“{citation.quote}”</blockquote> : null}
                  <p className="mt-1 mb-0 text-[12.5px] leading-relaxed text-muted-foreground"><span className="font-mono text-[11px] tracking-[0.09em] uppercase text-dim">Inference · </span>{citation.inference}</p>
                  <small className="mt-1 block font-mono text-[11px] text-dim">{citation.source.who}{citation.source.when ? ` · ${formatDate(citation.source.when)}` : ''}</small>
                  {citation.source.url ? <a className="mt-1 inline-block font-mono text-[11px] text-[var(--accent-text)] no-underline" href={citation.source.url} target="_blank" rel="noreferrer">Open original</a> : null}
                </div>
              ))}
            </div>
          </section>
        ))}
      </div>
    </details>
  );
}

/**
 * Your post: the lines picked from either version, kept in this browser for
 * each bot so they survive a refresh. Adding opens it and says so.
 */
function useYourPost(creator: string) {
  const key = `intel-desk:your-post:${creator.toLowerCase()}`;
  const [text, setText] = useState(() => { try { return localStorage.getItem(key) ?? ''; } catch { return ''; } });
  const [open, setOpen] = useState(() => Boolean(text));
  const [added, setAdded] = useState(0);
  const [undo, setUndo] = useState<string | null>(null);
  useEffect(() => { try { if (text) localStorage.setItem(key, text); else localStorage.removeItem(key); } catch { /* the post still works for this visit */ } }, [key, text]);
  useEffect(() => { if (!added) return; const timer = window.setTimeout(() => setAdded(0), 2000); return () => window.clearTimeout(timer); }, [added]);
  useEffect(() => { if (undo == null) return; const timer = window.setTimeout(() => setUndo(null), 6000); return () => window.clearTimeout(timer); }, [undo]);
  return {
    text,
    setText,
    open,
    setOpen,
    added,
    undo,
    add: (piece: string) => {
      const clean = piece.trim();
      if (!clean) return;
      setText((value) => (value.trim() ? `${value.trimEnd()}\n\n${clean}` : clean));
      setOpen(true);
      setAdded(Date.now());
      setUndo(null);
    },
    clear: () => { setUndo(text); setText(''); },
    restore: () => { if (undo != null) setText(undo); setUndo(null); },
  };
}

function YourPost({ post, format }: { post: ReturnType<typeof useYourPost>; format: CreatorFormat }) {
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState(false);
  const words = post.text.trim() ? post.text.trim().split(/\s+/).length : 0;
  const copy = async () => {
    try { await navigator.clipboard.writeText(post.text.trim()); setCopied(true); setCopyError(false); window.setTimeout(() => setCopied(false), 2500); }
    catch { setCopyError(true); }
  };
  return (
    <div className="creator-your-post" data-testid="creator-your-post">
      <div className="creator-your-post-head">
        <Eyebrow>Your post</Eyebrow>
        <span className="creator-your-post-count">
          {post.text.trim() ? (format === 'tweet' ? `${post.text.trim().length}/280` : `${words} word${words === 1 ? '' : 's'}`) : 'Select words in either version and press Add, or use Add on a whole draft'}
        </span>
        {post.added ? <span className="creator-your-post-added" role="status">Added</span> : null}
        <span className="creator-your-post-actions">
          {post.undo != null ? <button type="button" onClick={post.restore}>Undo clear</button> : null}
          {post.open && post.text ? <button type="button" onClick={post.clear}>Clear</button> : null}
          {post.text.trim() ? <button type="button" className="is-primary" onClick={copy}>{copied ? 'Copied' : 'Copy'}</button> : null}
          <button type="button" aria-expanded={post.open} onClick={() => post.setOpen(!post.open)}>{post.open ? 'Hide' : 'Show'}</button>
        </span>
      </div>
      {copyError ? <p className="creator-your-post-error" role="alert">Copy could not access the clipboard. Select the text and copy it directly.</p> : null}
      {post.open ? (
        <textarea
          aria-label="Your post"
          rows={3}
          value={post.text}
          onChange={(event) => post.setText(event.target.value)}
          placeholder="The lines you pick land here. Edit them into your post, then copy it."
        />
      ) : null}
    </div>
  );
}

/** A small Add button over any words selected inside the versions. */
function SelectionAdd({ area, onAdd }: { area: RefObject<HTMLDivElement | null>; onAdd: (text: string) => void }) {
  const [spot, setSpot] = useState<{ top: number; left: number; text: string } | null>(null);
  useEffect(() => {
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const selection = window.getSelection();
        const box = area.current;
        if (!selection || selection.isCollapsed || !selection.rangeCount || !box) { setSpot(null); return; }
        const range = selection.getRangeAt(0);
        if (!box.contains(range.commonAncestorContainer)) { setSpot(null); return; }
        const text = selection.toString().replace(/[ \t]+\n/g, '\n').trim();
        if (!text) { setSpot(null); return; }
        const rect = range.getBoundingClientRect();
        setSpot({
          top: rect.top > 56 ? rect.top - 40 : rect.bottom + 8,
          left: Math.min(Math.max(rect.left + rect.width / 2, 80), window.innerWidth - 80),
          text,
        });
      });
    };
    document.addEventListener('selectionchange', update);
    window.addEventListener('scroll', update, true);
    window.addEventListener('resize', update);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('selectionchange', update);
      window.removeEventListener('scroll', update, true);
      window.removeEventListener('resize', update);
    };
  }, [area]);
  if (!spot) return null;
  return (
    <button
      type="button"
      data-testid="creator-add-selection"
      className="creator-add-selection"
      style={{ top: spot.top, left: spot.left }}
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => { onAdd(spot.text); window.getSelection()?.removeAllRanges(); setSpot(null); }}
    >
      Add to your post
    </button>
  );
}

/** How each kind of mark is drawn, and what it is called. */
const MARK_STYLE: Record<MarkKind, { label: (creator: string) => string; style: CSSProperties }> = {
  view: { label: (creator) => `${creator}'s stated view`, style: { textDecorationLine: 'underline', textDecorationStyle: 'solid', textDecorationColor: '#1D9E75', textDecorationThickness: '2px', textUnderlineOffset: '4px' } },
  words: { label: (creator) => `${creator}'s words`, style: { textDecorationLine: 'underline', textDecorationStyle: 'dotted', textDecorationColor: '#7F77DD', textDecorationThickness: '2px', textUnderlineOffset: '4px' } },
  fact: { label: () => 'Fact from your research', style: { textDecorationLine: 'underline', textDecorationStyle: 'dashed', textDecorationColor: 'var(--dim)', textDecorationThickness: '1.5px', textUnderlineOffset: '4px' } },
};

const markTitle = (mark: Mark, creator: string) => mark.from === 'fact'
  ? `Fact from your research${mark.source?.title ? `: ${mark.source.title}` : ''}`
  : `${MARK_STYLE[mark.from].label(creator)}: “${mark.basis ?? ''}”${mark.source?.title ? ` · ${mark.source.title}` : ''}`;

/** The text with each marked stretch underlined in its kind's style; hovering shows his words or the research it came from. */
function markText(text: string, marks: Mark[] | undefined, creator: string): ReactNode {
  if (!marks?.length) return text;
  const found = marks
    .map((mark) => ({ mark, start: text.indexOf(mark.span) }))
    .filter((item) => item.mark.span && item.start >= 0)
    .sort((a, b) => a.start - b.start);
  const pieces: ReactNode[] = [];
  let cursor = 0;
  for (const { mark, start } of found) {
    if (start < cursor) continue;
    if (start > cursor) pieces.push(text.slice(cursor, start));
    pieces.push(<span key={`${start}-${mark.from}`} data-mark={mark.from} style={MARK_STYLE[mark.from].style} title={markTitle(mark, creator)}>{mark.span}</span>);
    cursor = start + mark.span.length;
  }
  if (cursor < text.length) pieces.push(text.slice(cursor));
  return pieces;
}

/** Marks the plain-text pieces of rendered Markdown (a mark never crosses a line or Markdown formatting). */
const marked = (children: ReactNode, marks: Mark[] | undefined, creator: string) =>
  marks?.length ? Children.map(children, (child) => typeof child === 'string' ? markText(child, marks, creator) : child) : children;

function MarkLegend({ creator }: { creator: string }) {
  return (
    <p data-testid="creator-mark-legend" className="mt-2 mb-3 flex flex-wrap gap-x-4 gap-y-1 font-mono text-[11px] text-dim">
      {(['view', 'words', 'fact'] as MarkKind[]).map((kind) => (
        <span key={kind}><span style={MARK_STYLE[kind].style}>&nbsp;&nbsp;&nbsp;&nbsp;</span> {MARK_STYLE[kind].label(creator)}</span>
      ))}
      <span>Unmarked: reasoned in {creator}'s style</span>
    </p>
  );
}

/** Each draft's marks in the order they appear: his views and words with his exact words, and the research facts. */
function MarkSources({ marks, creator }: { marks: Mark[]; creator: string }) {
  return (
    <div data-testid="creator-sources" className="mt-3 border-t border-dashed border-[var(--line)] pt-2.5">
      <p className="m-0 mb-1.5 font-mono text-[11px] tracking-[0.09em] uppercase text-dim">Where this came from</p>
      <ul className="m-0 list-none space-y-1.5 p-0">
        {marks.map((mark, index) => (
          <li key={`${index}-${mark.id}`} className="text-[13px] leading-relaxed text-muted-foreground">
            <span className="mr-1.5 font-mono text-[11px] uppercase tracking-[0.06em]" style={{ color: mark.from === 'view' ? '#0F6E56' : mark.from === 'words' ? '#534AB7' : 'var(--dim)' }}>
              {mark.from === 'view' ? 'His view' : mark.from === 'words' ? 'His words' : 'Fact'}
            </span>
            {mark.from === 'fact'
              ? <span className="text-foreground">{mark.span}</span>
              : <span className="font-serif text-foreground">“{mark.basis}”</span>}
            {mark.source?.title ? <span className="ml-1.5 font-mono text-[11px] text-dim">· {compact(mark.source.title, 70)}</span> : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

function BlogOutput({ text, marks, creator }: { text: string; marks?: Mark[]; creator: string }) {
  return <div className="font-serif text-[15.5px] leading-[1.7] text-foreground"><ReactMarkdown components={{
    h1: ({ children }) => <h3 className="mt-5 mb-1.5 font-sans text-[13px] tracking-[0.02em] text-[var(--accent-text)] first:mt-0">{children}</h3>,
    h2: ({ children }) => <h3 className="mt-5 mb-1.5 font-sans text-[13px] tracking-[0.02em] text-[var(--accent-text)] first:mt-0">{children}</h3>,
    h3: ({ children }) => <h3 className="mt-5 mb-1.5 font-sans text-[13px] tracking-[0.02em] text-[var(--accent-text)] first:mt-0">{children}</h3>,
    p: ({ children }) => <p className="mb-3 text-pretty last:mb-0">{marked(children, marks, creator)}</p>,
    li: ({ children }) => <li>{marked(children, marks, creator)}</li>,
    strong: ({ children }) => <strong>{marked(children, marks, creator)}</strong>,
    em: ({ children }) => <em>{marked(children, marks, creator)}</em>,
    ul: ({ children }) => <ul className="mb-3 list-disc space-y-1 pl-5 text-pretty">{children}</ul>,
    ol: ({ children }) => <ol className="mb-3 list-decimal space-y-1 pl-5 text-pretty">{children}</ol>,
    a: ({ children, href }) => <a className="text-[var(--accent-text)] underline underline-offset-2" href={href} target="_blank" rel="noreferrer">{children}</a>,
  }}>{text}</ReactMarkdown></div>;
}

function OptionRow({ label, values, active, setActive }: { label: string; values: string[]; active: string; setActive: (value: string) => void }) {
  return <div className="creator-option-row"><span>{label}</span>{values.map((value) => <button key={value} type="button" className={active === value ? 'is-active' : ''} onClick={() => setActive(value)}>{value}</button>)}</div>;
}
