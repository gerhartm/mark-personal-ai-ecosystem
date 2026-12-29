import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { useQuery } from '../lib/api';
import { formatDate, plural } from '../lib/desk';
import { mapHref } from '../lib/explore';
import { claimSource, labelOf, lowerFirst, speakingTime, stretches, type Cited, type Job, type Marked, type Piece, type Settings, type Setup, type Tone } from '../lib/prep';
import type { Act } from './Prep';
import { AddSource } from './PrepSetup';
import { WorkflowHistory } from './SavedWork';

/** What every view of a saved piece gets. */
export type PieceProps = {
  piece: Piece; setup: Setup; query: ReturnType<typeof useQuery<any>>; job: Job | null; failure: string;
  back: () => void; act: Act; saveText: (hook: string, post: number, text: string) => Promise<void>;
  /** Goes on with a piece of its own: another question, or the same one in another format. */
  next: (change: Partial<Settings>) => void;
  nextFailure: string;
  /** Puts another first line above a post. */
  swap: (hook: string, opening: number) => Promise<void>;
};

/** The piece's question or title, the choices it was made with, and the way back to them. */
export function PieceHead({ piece, setup, query, back, title, also = [] }: Pick<PieceProps, 'piece' | 'setup' | 'query' | 'back'> & { title?: ReactNode; also?: string[] }) {
  const { settings } = piece;
  const ticked = piece.connections.filter((item) => item.picked).length;
  const audience = [labelOf(setup.audiences, settings.audience), settings.audience_note].filter(Boolean).join(': ');
  const chips = [
    labelOf(setup.formats, piece.format), audience ? `For ${lowerFirst(audience)}` : '', settings.tones.map((tone) => labelOf(setup.tones, tone)).join(' + '), `Goal: ${lowerFirst(labelOf(setup.goals, settings.goal))}`,
    ticked ? plural(ticked, 'connection') : '', piece.points ? speakingTime(piece.points.seconds) : '', ...also,
  ].filter(Boolean);
  return (
    <header className="prep-head">
      <div className="prep-headline prep-noprint">
        <button type="button" className="prep-textlink" onClick={back}>← Prep · back to settings</button>
        <WorkflowHistory id={piece.id} query={query} />
      </div>
      <h1 className={piece.points ? '' : 'is-question'}>{title ?? settings.question}</h1>
      <div className="prep-chips prep-noprint">
        {chips.map((chip) => <span key={chip}>{chip}</span>)}
        <button type="button" className="prep-textlink" onClick={back}>Change</button>
      </div>
      {settings.trail ? <p className="prep-mono prep-noprint">From your trail <Link className="prep-link" to={mapHref(settings.trail.id)}>{settings.trail.name}</Link></p> : null}
      {piece.from ? <p className="prep-mono prep-noprint">Made from <Link className="prep-link" to={`/prep?saved=${piece.from.id}`}>an earlier {labelOf(setup.formats, piece.from.format)}</Link></p> : null}
    </header>
  );
}

/** A citation: the number of a claim, or a tag for something from outside the research. Hovering says what it is. */
function Cites({ ids, cited }: { ids: string[]; cited: Cited[] }) {
  return <>{ids.map((id) => {
    const source = cited.find((item) => item.id === id);
    if (!source) return null;
    const { item } = source;
    return <a key={id} href={`#source-${id}`} className={item.kind === 'web' ? 'prep-web' : 'prep-cite'} title={item.kind === 'web' ? `From outside your research: ${item.fact.fact}` : `${item.claim.text} (${claimSource(item.claim)})`}>{source.mark}</a>;
  })}</>;
}

/** A text with its first line in bold, its tones marked and its citations in place. */
export function MarkedText({ marked, cited, bold = 0, marks = true }: { marked: Marked; cited: Cited[]; bold?: number; marks?: boolean }) {
  return <>{stretches(marked, bold).map((part, index) => (
    <span key={index}>
      <span className={[marks && part.tone ? `prep-tone is-${part.tone}` : '', part.bold ? 'prep-opener' : ''].filter(Boolean).join(' ') || undefined} data-tone={marks && part.tone ? part.tone : undefined}>{part.text}</span>
      <Cites ids={part.cites} cited={cited} />
    </span>
  ))}</>;
}

export const Card = ({ title, kind = '', children, id }: { title: ReactNode; kind?: '' | 'good' | 'warning' | 'strong'; children: ReactNode; id?: string }) => (
  <section className={`prep-box${kind ? ` is-${kind}` : ''}`} data-testid={id}><h2 className="prep-label">{title}</h2>{children}</section>
);

/** Every claim and outside fact the piece cites, under its number. */
export function Sources({ cited }: { cited: Cited[] }) {
  const claims = cited.filter(({ item }) => item.kind === 'claim');
  const facts = cited.filter(({ item }) => item.kind === 'web');
  return (
    <Card id="prep-sources" title={`Sources · ${[claims.length ? plural(claims.length, 'claim') : '', facts.length ? plural(facts.length, 'outside fact') : ''].filter(Boolean).join(' and ') || 'none cited'}`}>
      {[...claims, ...facts].map(({ id, mark, item }) => (
        <div key={id} id={`source-${id}`} className="prep-source">
          <span className={item.kind === 'web' ? 'prep-web' : 'prep-cite'}>{mark}</span>
          {item.kind === 'claim'
            ? <span>{item.claim.text} <span className="prep-mono">{claimSource(item.claim)}<span className="prep-noprint"> · <Link className="prep-link" to={`/sources/${encodeURIComponent(item.claim.source_id)}`}>open</Link></span></span></span>
            : <span>{item.fact.fact} <b>Not in your research.</b> <span className="prep-mono">{item.fact.date ? `${formatDate(item.fact.date)} · ` : ''}<a className="prep-link" href={item.fact.url} target="_blank" rel="noreferrer">{item.fact.title}</a><span className="prep-noprint"> · <AddSource url={item.fact.url} title={item.fact.title} /></span></span></span>}
        </div>
      ))}
    </Card>
  );
}

/** What did not pass at first and was put right before Mark saw it, folded away. */
export function Fixed({ piece }: { piece: Piece }) {
  if (!piece.fixed?.length) return null;
  return (
    <details className="prep-fixed" data-testid="prep-fixed">
      <summary>{plural(piece.fixed.length, 'thing')} put right before you saw it</summary>
      <ul className="prep-list">{piece.fixed.map((item) => <li key={item}>{item}</li>)}</ul>
    </details>
  );
}

/** What the site checked, what to look at before using it, and wording that has to stay. */
export function FactCheck({ piece, cited }: { piece: Piece; cited: Cited[] }) {
  const claims = cited.filter(({ item }) => item.kind === 'claim').length;
  const facts = cited.length - claims;
  const edited = piece.drafts.some((draft) => draft.edited);
  const basis = [claims ? `${plural(claims, 'claim')} from your research` : '', facts ? `${plural(facts, 'outside fact')}, marked` : ''].filter(Boolean).join(' and ');
  if (piece.warnings.length) {
    return (
      <Card id="prep-check" title="Check before you use it" kind="warning">
        <ul className="prep-list">{piece.warnings.map((warning) => <li key={warning}>{warning}</li>)}</ul>
        {piece.careful.map((note) => <p key={note} className="prep-note">{note}</p>)}
        <Fixed piece={piece} />
      </Card>
    );
  }
  return (
    <Card id="prep-check" title="Fact check" kind="good">
      <p className="prep-note">Every figure is in the source it cites, and every name is in the evidence: {basis || 'nothing is cited'}.</p>
      {piece.compared === undefined ? null : <p className="prep-note">{piece.compared ? 'A second AI compared each sentence with its source and found nothing wrong.' : edited ? 'You changed the text since a second AI compared it with its sources.' : 'The second AI that compares each sentence with its source did not answer this time, so read it against the sources yourself.'}</p>}
      {piece.careful.map((note) => <p key={note} className="prep-note">{note}</p>)}
      <Fixed piece={piece} />
    </Card>
  );
}

/** Harder versions of the question. One click has it answered on a page of its own; this piece stays as it is. */
export function Deeper({ piece, job, next, nextFailure }: Pick<PieceProps, 'piece' | 'job' | 'next' | 'nextFailure'>) {
  if (!piece.deeper?.length) return null;
  const running = Boolean(job && job.status === 'running');
  const writing = running && job!.kind === 'write';
  return (
    <section className="prep-box prep-deeper prep-noprint" data-testid="prep-deeper">
      <h2 className="prep-label">Make the question harder</h2>
      <p className="prep-note">Pick one and Prep answers it the same way, on a page of its own. This one stays in Saved work.</p>
      <ul>{piece.deeper.map((question) => <li key={question}><button type="button" disabled={running} onClick={() => next({ question, topic: piece.settings.topic })}>{question}</button></li>)}</ul>
      {writing ? <p className="prep-mono" role="status"><span className="prep-pulse" aria-hidden="true" /> {job!.stage || 'Starting'}… {job!.seconds} s</p> : null}
      {nextFailure && !running ? <p className="prep-alert" role="alert">{nextFailure}</p> : null}
    </section>
  );
}

/**
 * Asks for a change to the whole piece, in Mark's words or with one of the
 * ready ones. `kind`: what is changed, where that is not the text. `busy`:
 * something else is being written, and is reported elsewhere.
 */
export function ChangeBox({ quick, placeholder, job, failure, act, kind = 'change', label = 'Ask for a change', busy = false }: {
  quick: Array<{ label: string; body: Record<string, unknown> }>; placeholder: string; job: Job | null; failure: string; act: Act; kind?: 'change' | 'outline'; label?: string; busy?: boolean;
}) {
  const [note, setNote] = useState('');
  const running = busy || Boolean(job && job.status === 'running');
  const ran = useRef(false);
  // The words are cleared once the change is there; after a failure they stay, to be sent again.
  useEffect(() => { if (running) { ran.current = true; return; } if (ran.current) { ran.current = false; if (!failure) setNote(''); } }, [running, failure]);
  return (
    <form className="prep-box prep-noprint" data-testid="prep-change" onSubmit={(event) => { event.preventDefault(); if (note.trim() && !running) act(kind, { note: note.trim() }); }}>
      <label htmlFor="prep-change" className="prep-label">{label}</label>
      <div className="prep-ask">
        <input id="prep-change" className="prep-input" maxLength={600} placeholder={placeholder} value={note} onChange={(event) => setNote(event.target.value)} />
        <button type="submit" className="prep-button" disabled={running || !note.trim()}>Rewrite</button>
      </div>
      <div className="prep-quick">{quick.map((item) => <button key={item.label} type="button" className="prep-button is-plain" disabled={running} onClick={() => act(kind, item.body)}>{item.label}</button>)}</div>
      {running && job && job.kind !== 'write' ? <p className="prep-mono" role="status"><span className="prep-pulse" aria-hidden="true" /> {job.stage || 'Starting'}… {job.seconds} s</p> : null}
      {failure && !running ? <p className="prep-alert" role="alert">{failure}</p> : null}
    </form>
  );
}

/** More and less of the first tone, for the ready-made changes. */
export const toneChanges = (setup: Setup, tones: Tone[]) => tones.slice(0, 1).flatMap((tone) => {
  const name = labelOf(setup.tones, tone).toLowerCase();
  return [{ label: `More ${name}`, body: { note: `Make it more ${name}: turn that tone up, within what the evidence allows.` } }, { label: `Less ${name}`, body: { note: `Make it less ${name}: turn that tone down, but keep it noticeable.` } }];
});

/** Copies a text and says so for a moment. */
export function CopyButton({ text, label = 'Copy', plain = false }: { text: string; label?: string; plain?: boolean }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  useEffect(() => { if (state === 'idle') return; const timer = window.setTimeout(() => setState('idle'), 2_500); return () => window.clearTimeout(timer); }, [state]);
  const copy = async () => { try { await navigator.clipboard.writeText(text); setState('copied'); } catch { setState('failed'); } };
  return <button type="button" className={`prep-button${plain ? ' is-plain' : ''}`} onClick={() => void copy()}>{state === 'copied' ? 'Copied' : state === 'failed' ? 'Could not copy' : label}</button>;
}
