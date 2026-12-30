import { useCallback, useEffect, useRef, useState, type FormEvent, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ErrorState, LoadingRows } from '../components/Desk';
import { api, invalidate, useQuery } from '../lib/api';
import { formatDate, plural } from '../lib/desk';
import {
  announceTrail, answerCost, childrenOf, COST, inOrder, isOpen, lookupCost, mapHref, nearestOpen, pathTo, riverHref, sourcesOf, stopOf, STRONGER, tally, trailHref,
  type Going, type StopAnswer, type Trail, type TrailStop,
} from '../lib/explore';
import { useHighlight } from '../lib/highlight';
import { useJob, type Job } from '../lib/jobs';
import { stretches, type Marked, type PackItem } from '../lib/prep';
import { topicHref } from '../lib/topics';
import { EXPLORE_JOBS, messageOf } from './Explore';
import { AddSource } from './PrepSetup';
import './explore.css';

/** A trail that follows what he does on it: an action gives it back at once, and asking again brings what happened since. */
export function useTrail(id: string) {
  const query = useQuery<{ trail: Trail }>(`/explore/trails/${encodeURIComponent(id)}`);
  const [trail, setTrail] = useState<Trail | null>(null);
  useEffect(() => { if (query.data) setTrail(query.data.trail); }, [query.data]);
  const now = trail?.id === id ? trail : query.data?.trail.id === id ? query.data.trail : null;
  useEffect(() => { if (now) announceTrail({ id: now.id, name: now.name }); }, [now?.id, now?.name]);
  // Another question of the trail may be answered while he reads this one.
  const busy = Boolean(now?.stops.some((stop) => stop.job));
  useEffect(() => {
    if (!busy) return;
    const timer = window.setInterval(query.refetch, 3_000);
    return () => window.clearInterval(timer);
  }, [busy, query.refetch]);
  const change = useCallback(async (body: Record<string, unknown>) => {
    const changed = (await api<{ trail: Trail }>(`/explore/trails/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(body) })).trail;
    setTrail(changed);
    return changed;
  }, [id]);
  return { trail: now, setTrail, change, error: now ? null : query.error, refetch: query.refetch };
}

const answerPath = (trail: string, stop: string) => `/explore/trails/${encodeURIComponent(trail)}/stops/${encodeURIComponent(stop)}`;

/**
 * One question of a trail: its answer with where each line comes from, where
 * one could go from here, and the trail beside it. The address holds the stop,
 * so the browser's back button goes back along the trail too.
 */
export function ExploreStop() {
  const { trail: id = '' } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  /** From the view of the sources a claim comes along to be asked about, and from the map an open question to be opened. */
  const arrived = useLocation().state as { passage?: string; open?: boolean } | null;
  const { trail, setTrail, change, error, refetch } = useTrail(id);
  const here = trail ? stopOf(trail, params.get('stop')) ?? stopOf(trail, trail.at) ?? trail.stops[0] : null;
  const query = useQuery<{ answer: StopAnswer | null }>(here ? answerPath(id, here.id) : null);
  const answer = here && query.data?.answer?.stop === here.id ? query.data.answer : null;
  const [failed, setFailed] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState('');
  const [ask, setAsk] = useState({ text: '', passage: '' });
  const article = useRef<HTMLElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  /** The job answering each stop, followed to its end even when the trail already says that it is over: only the job knows why it failed. */
  const [following, setFollowing] = useState<Record<string, string>>({});
  const answering = here?.job;
  useEffect(() => { if (here && answering) setFollowing((all) => ({ ...all, [here.id]: answering })); }, [here?.id, answering]); // eslint-disable-line react-hooks/exhaustive-deps
  const jobId = (here && following[here.id]) ?? null;
  const job = useJob(jobId, (finished) => {
    setFollowing(({ [here!.id]: _over, ...rest }) => rest);
    if (finished.status === 'failed') setFailed((all) => ({ ...all, [here!.id]: finished.error?.message ?? 'That did not work. Try again.' }));
    refetch();
    query.refetch();
    invalidate('/explore/trails');
  }, EXPLORE_JOBS);
  const early = Boolean(job?.early);
  useEffect(() => { if (early) { query.refetch(); refetch(); } }, [early]); // eslint-disable-line react-hooks/exhaustive-deps

  // Each stop opens at its top, and is where he stopped the next time he comes back.
  const at = here?.id;
  useEffect(() => {
    if (!at) return;
    window.scrollTo({ top: 0 });
    setProblem('');
    setAsk({ text: '', passage: arrived?.passage ?? '' });
    if (arrived?.passage) window.setTimeout(() => box.current?.focus(), 0);
    if (arrived?.open && here && isOpen(here)) { navigate(trailHref(id, at), { replace: true }); void goOn({ stop: at }); return; }
    if (trail && trail.at !== at) void change({ at }).catch(() => undefined);
  }, [at]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Goes on: a question typed here, a door opened, or this answer asked for again. */
  const goOn = async (body: Record<string, unknown>) => {
    setProblem('');
    try {
      const going = await api<Going>(`/explore/trails/${encodeURIComponent(id)}/stops`, { method: 'POST', body: JSON.stringify(body) });
      setFailed((all) => { const { [going.stop]: _gone, ...rest } = all; return rest; });
      setTrail(going.trail);
      invalidate('/explore');
      if (going.stop !== at) navigate(trailHref(id, going.stop));
      return true;
    } catch (failure) { setProblem(messageOf(failure)); return false; }
  };

  if (error) return <ErrorState error={error} retry={refetch} />;
  if (!trail || !here) return <LoadingRows rows={6} />;
  const path = pathTo(trail, here.id);
  const count = tally(trail);
  // Until the finished answer is here, the one on the page is still being worked on.
  const running = Boolean(jobId) || (answer?.checked === null && query.loading);
  const go = (stop: string) => navigate(trailHref(id, stop));
  /** An open question is opened wherever he clicks it; any other one is there already. */
  const visit = (stop: TrailStop) => (isOpen(stop) && stop.id !== here.id ? void goOn({ stop: stop.id }) : go(stop.id));
  const about = (text: string, passage = '') => { setAsk({ text, passage }); box.current?.focus(); };
  const from = answer ? sourcesOf(answer) : null;
  return (
    <section className="explore" data-testid="explore-stop">
      <div className="explore-bar">
        <p className="explore-mono"><Link className="explore-link" to="/explore">Explore</Link> · {trail.name}{count.visited ? ` · ${plural(count.visited, 'stop')} · ${count.open} still open` : ''}</p>
        <div className="explore-actions" hidden={!count.visited}><Link className="explore-button is-plain" to={mapHref(id)}>See the whole trail</Link><Link className="explore-button" to={`${mapHref(id)}#write`}>Write from this trail</Link></div>
      </div>
      <div className="explore-columns">
        <TrailTree trail={trail} here={here} visit={visit} />
        <article ref={article} className="explore-main" key={here.id}>
          {path.length ? (
            <div className="explore-path" data-testid="explore-path">
              <h2 className="explore-label">How you got here</h2>
              {path.map((stop, index) => <button key={stop.id} type="button" onClick={() => go(stop.id)}><span className="explore-mono">{index + 1}</span><span>{stop.take ?? stop.question}</span></button>)}
            </div>
          ) : null}
          <header className="explore-head">
            {here.passage ? <blockquote className="explore-passage">{here.passage}</blockquote> : null}
            <h1 className="explore-title">{here.question}</h1>
            {here.asked ? <p className="explore-mono">You asked: {here.asked}</p> : null}
            {answer ? <><p className="explore-take" data-testid="explore-take">{answer.take}</p><Doubt answer={answer} at="take" /></> : null}
          </header>
          {!answer && running ? <Working job={job} /> : null}
          {!answer && !running && !query.loading ? (
            <div className="explore-open" data-testid="explore-unanswered">
              {failed[here.id] ? <p className="explore-alert" role="alert">{failed[here.id]}</p> : <p>This question is still open.</p>}
              <div className="explore-actions"><button type="button" className="explore-button" onClick={() => void goOn({ stop: here.id })}>{failed[here.id] ? 'Try again' : `Get the answer · ${answerCost(trail.model)}`}</button></div>
            </div>
          ) : null}
          {answer ? <>
            <Answer answer={answer} marks={from!.marks} />
            <Missing answer={answer} trail={trail} busy={running} search={() => void goOn({ stop: here.id, web: true })} />
            <Checked answer={answer} job={running ? job : null} busy={running} trail={trail} again={(body) => void goOn({ stop: here.id, ...body })} problem={failed[here.id] ?? ''} />
            <Onward trail={trail} here={here} answer={answer} open={visit} go={go} aside={(stop) => void change({ aside: stop })} name={(name) => about(`What do my sources say about ${name}?`)} />
          </> : null}
          {problem ? <p className="explore-alert" role="alert">{problem}</p> : null}
          {answer ? <AskBox box={box} ask={ask} setAsk={setAsk} trail={trail} send={(text, passage, also) => goOn({ from: here.id, question: text, passage: passage || undefined, web: also })} /> : null}
        </article>
        {answer ? <WhereFrom trail={trail} here={here} answer={answer} from={from!} /> : <span />}
      </div>
      <MarkedPill scope={article} ask={(text) => about('', text)} />
    </section>
  );
}

/** The button beside words he marked in the answer. */
function MarkedPill({ scope, ask }: { scope: RefObject<HTMLElement | null>; ask: (text: string) => void }) {
  const { spot, clear } = useHighlight(scope, 132);
  if (!spot || document.activeElement instanceof HTMLTextAreaElement) return null;
  return createPortal(
    <button type="button" data-testid="explore-highlight" className="explore-pill" style={{ left: spot.left, top: spot.top, width: 132 }} onMouseDown={(event) => event.preventDefault()}
      onClick={() => { const { text } = spot; document.getSelection()?.removeAllRanges(); clear(); ask(text); }}>Ask about this</button>, document.body);
}

/* ------------------------------------------------------------------ *
 * The trail beside it
 * ------------------------------------------------------------------ */

function TrailTree({ trail, here, visit }: { trail: Trail; here: TrailStop; visit: (stop: TrailStop) => void }) {
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [here.id]);
  const near = new Set([here.id, ...pathTo(trail, here.id).map((stop) => stop.id)]);
  const count = tally(trail);
  // Open questions far from here are counted at the stop they belong to; the ones on the way are listed.
  const rows = inOrder(trail).filter(({ stop }) => !isOpen(stop) || stop.id === here.id || near.has(stop.from ?? ''));
  return (
    <aside aria-label="Your trail" className={`explore-tree${open ? ' is-open' : ''}`} data-testid="explore-tree">
      <button type="button" className="explore-fold" aria-expanded={open} onClick={() => setOpen(!open)}><span><b>{trail.name}</b> · {plural(count.visited, 'stop')}, {count.open} open</span><span className="explore-mono">{open ? 'Close' : 'See trail'}</span></button>
      <div className="explore-tree-body">
        <h2 className="explore-label">Your trail</h2>
        {rows.map(({ stop, depth }) => {
          const hidden = near.has(stop.id) ? 0 : childrenOf(trail, stop.id).filter(isOpen).length;
          return (
            <button key={stop.id} type="button" className={`explore-stop${stop.id === here.id ? ' is-here' : ''}${isOpen(stop) ? ' is-open' : ''}`} aria-current={stop.id === here.id ? 'page' : undefined} style={{ paddingLeft: 8 + Math.min(depth, 5) * 13 }} title={isOpen(stop) ? `Still open: get the answer, ${answerCost(trail.model)}` : undefined} onClick={() => visit(stop)}>
              <span aria-hidden="true" className={`explore-dot${stop.visited ? ' is-seen' : ''}${stop.job ? ' is-busy' : ''}`} />
              <span><span className="explore-clamp">{stop.question}</span><span className="explore-hidden">{stop.visited ? ' (visited)' : stop.job ? ' (being answered)' : ' (still open)'}</span>{stop.visited && stop.take ? <small className="explore-clamp">{stop.take}</small> : null}{hidden ? <small className="explore-mono">+ {hidden} open</small> : null}</span>
            </button>
          );
        })}
        <p className="explore-mono explore-legend"><span><i className="explore-dot is-seen" />visited</span><span><i className="explore-dot" />still open: a click gets the answer, {answerCost(trail.model)}</span></p>
      </div>
    </aside>
  );
}

function Working({ job }: { job: Job | null }) {
  return (
    <div className="explore-working" role="status" data-testid="explore-working">
      <span className="explore-pulse" aria-hidden="true" />
      <div><p className="explore-serif">{job?.stage || 'Starting'}…</p><p className="explore-mono">{job ? `${job.seconds} s · ` : ''}takes about a minute. You can go on or leave: the answer is kept on your trail.</p></div>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * The answer
 * ------------------------------------------------------------------ */

/** Which claim or fact is shown below its line. */
type Shown = { at: string; ids: string[] } | null;

function Answer({ answer, marks }: { answer: StopAnswer; marks: Map<string, string> }) {
  const [shown, setShown] = useState<Shown>(null);
  const line = (marked: Marked, at: string, below = true) => <Line key={at} answer={answer} marks={marks} marked={marked} at={at} shown={shown} show={setShown} below={below} />;
  const { table, parts } = answer;
  return (
    <div className="explore-answer" data-testid="explore-answer">
      {table ? (
        <div className="explore-table" data-columns={table.columns.length}>
          <div className="explore-table-head" aria-hidden="true"><p className="explore-label" />{table.columns.map((column, cell) => <p key={cell} className="explore-label">{column}</p>)}</div>
          {table.groups.map((group, index) => (
            <section key={index}>
              <div className="explore-group">{group.mark ? <span className={`explore-state${group.tone ? ` is-${group.tone}` : ''}`}>{group.mark}</span> : null}<h2>{group.name}</h2></div>
              <Doubt answer={answer} at={`g${index}`} />
              {group.rows.map((row, at) => (
                <div key={at} className="explore-table-row">
                  <div><b>{row.name}</b>{row.who ? <span className="explore-who">{row.who}</span> : null}<Doubt answer={answer} at={`g${index}.${at}`} /><Doubt answer={answer} at={`g${index}.${at}.who`} /></div>
                  {table.columns.map((column, cell) => <div key={cell}><span className="explore-label explore-cap">{column}</span>{row.cells[cell] ? line(row.cells[cell]!, `g${index}.${at}.${cell}`, false) : <p className="explore-none">{answer.looked_up ? 'Not found' : 'Not in your sources'}</p>}</div>)}
                  {shown?.at.startsWith(`g${index}.${at}.`) ? <Below answer={answer} shown={shown} /> : null}
                </div>
              ))}
            </section>
          ))}
        </div>
      ) : null}
      {parts.map((part, index) => (
        <section key={index} className="explore-part">
          <h2>{part.head}</h2>
          <Doubt answer={answer} at={`p${index}`} />
          {part.lines.map((marked, at) => line(marked, `p${index}.${at}`))}
        </section>
      ))}
    </div>
  );
}

/** What a number stands for, right below the line it is in. */
const Below = ({ answer, shown }: { answer: StopAnswer; shown: NonNullable<Shown> }) => <div className="explore-evidence" data-testid="explore-evidence" data-unquoted>{shown.ids.flatMap((id) => answer.items.find((item) => item.id === id) ?? []).map((item) => <Evidence key={item.id} item={item} />)}</div>;

/** One line with the numbers of its sources. Pressing a number shows the claim behind it, `below` the line itself or below the row of the table it is in. */
function Line({ answer, marks, marked, at, shown, show, below }: { answer: StopAnswer; marks: Map<string, string>; marked: Marked; at: string; shown: Shown; show: (shown: Shown) => void; below: boolean }) {
  return (
    <div className="explore-line">
      <p>{stretches(marked).map((part, index) => {
        // Two claims of one source stand behind one number.
        const groups = new Map<string, string[]>();
        for (const id of part.cites) { const mark = marks.get(id); if (mark) groups.set(mark, [...(groups.get(mark) ?? []), id]); }
        // The last word and its numbers stay together, so that no number starts a line.
        const cut = groups.size ? part.text.trimEnd().lastIndexOf(' ') + 1 : part.text.length;
        return <span key={index}>{part.text.slice(0, cut)}<span className="explore-nowrap">{part.text.slice(cut)}{[...groups].map(([mark, ids]) => {
          const on = shown?.at === at && shown.ids.join() === ids.join();
          return <button key={mark} type="button" data-unquoted className={mark === 'web' ? 'explore-web' : 'explore-cite'} aria-expanded={on} aria-label={mark === 'web' ? 'From the web: show it' : `Source ${mark}: show what it says`} title={titleOf(answer, ids)} onClick={() => show(on ? null : { at, ids })}>{mark}</button>;
        })}</span></span>;
      })}</p>
      {below && shown?.at === at ? <Below answer={answer} shown={shown} /> : null}
      <Doubt answer={answer} at={at} />
    </div>
  );
}
const titleOf = (answer: StopAnswer, ids: string[]) => ids.flatMap((id) => { const item = answer.items.find((known) => known.id === id); return item ? [item.kind === 'web' ? `From the web: ${item.fact.fact}` : item.claim.text] : []; }).join('\n');

function Evidence({ item }: { item: PackItem }) {
  if (item.kind === 'web') return <p>{item.fact.fact} <b>Not in your research.</b> <span className="explore-mono">{item.fact.date ? `${formatDate(item.fact.date)} · ` : ''}<a className="explore-link" href={item.fact.url} target="_blank" rel="noreferrer">{item.fact.title}</a> · <AddSource url={item.fact.url} title={item.fact.title} /></span></p>;
  return <p>{item.claim.text} <span className="explore-mono">{item.claim.source}{item.claim.said ? ` · ${formatDate(item.claim.said)}` : ''} · <Link className="explore-link" to={`/sources/${encodeURIComponent(item.claim.source_id)}`}>open</Link></span></p>;
}

/** What did not hold up about the text at one place, if anything. */
function Doubt({ answer, at }: { answer: StopAnswer; at: string }) {
  const doubt = answer.doubts.find((item) => item.at === at);
  return doubt ? <p className="explore-doubt" data-testid="explore-doubt" data-unquoted>{doubt.text}</p> : null;
}

/** What he asked that his sources do not say, with the two ways to get it. */
function Missing({ answer, trail, busy, search }: { answer: StopAnswer; trail: Trail; busy: boolean; search: () => void }) {
  if (!answer.open && !answer.no_web) return null;
  const looked = answer.looked_up ? formatDate(answer.looked_up) : '';
  return (
    <div className="explore-open" data-testid="explore-missing">
      {answer.open ? <p>{answer.open}</p> : null}
      {answer.no_web ? <p className="explore-alert" role="alert">The web could not be searched this time.</p> : looked ? <p className="explore-mono">Searched the web on {looked}{answer.found ? '' : ' and found nothing certain'}.</p> : null}
      <div className="explore-actions">
        {trail.web ? <button type="button" className="explore-button" disabled={busy} title={answer.search ? `Searches the web for: ${answer.search}` : undefined} onClick={search}>{looked ? 'Search again' : 'Look it up on the web'} · {lookupCost(trail.model)}</button> : null}
        <Link className="explore-button is-plain" to="/sources">Add a source</Link>
      </div>
    </div>
  );
}

/** Whether the lines were compared with their sources, who answered, and the ways to have it answered again. */
function Checked({ answer, job, busy, trail, again, problem }: { answer: StopAnswer; job: Job | null; busy: boolean; trail: Trail; again: (how: Record<string, unknown>) => void; problem: string }) {
  const state = busy
    ? <><span className="explore-pulse" aria-hidden="true" /> {job?.stage || 'Starting'}… {job ? `${job.seconds} s` : ''}</>
    : answer.checked ? <>Each line was compared with its source{answer.fixed ? `, and ${answer.fixed === 1 ? 'one was' : `${answer.fixed} were`} put right` : ''}.</>
      : answer.checked === null ? 'The site restarted before the lines were compared with their sources, so check them against the numbers.' : 'The lines could not be compared with their sources this time, so check them against the numbers.';
  return (
    <div className="explore-checked" data-testid="explore-checked">
      <p className="explore-mono" role="status">{state}</p>
      {busy ? null : (
        <p className="explore-mono">
          Answered {formatDate(answer.answered_at.slice(0, 10))} by {answer.model} · <button type="button" className="explore-textlink" onClick={() => again({ again: true })}>Answer again</button>
          {answer.model === STRONGER || trail.model === STRONGER ? null : <> · <button type="button" className="explore-textlink" title={`Has ${STRONGER} answer it, ${answerCost(STRONGER)}`} onClick={() => again({ stronger: true })}>Answer again with Astra</button></>}
          {trail.web && !answer.open && !answer.looked_up ? <> · <button type="button" className="explore-textlink" title={`Searches the web and answers it again, ${lookupCost(trail.model)}`} onClick={() => again({ web: true })}>Also look on the web</button></> : null}
        </p>
      )}
      {problem ? <p className="explore-alert" role="alert">{problem}</p> : null}
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * Going on
 * ------------------------------------------------------------------ */

function Onward({ trail, here, answer, open, go, aside, name }: { trail: Trail; here: TrailStop; answer: StopAnswer; open: (stop: TrailStop) => void; go: (stop: string) => void; aside: (stop: string) => void; name: (name: string) => void }) {
  const [opening, setOpening] = useState('');
  const doors = childrenOf(trail, here.id);
  const left = doors.some(isOpen);
  const fork = left ? null : nearestOpen(trail, here.id);
  return (
    <section className="explore-onward" data-testid="explore-onward">
      <div className="explore-row"><h2 className="explore-h2">Where you can go from here</h2>{left ? <span className="explore-mono">{answerCost(trail.model)} each</span> : null}</div>
      {doors.length ? <div className="explore-doors">{doors.map((stop) => (
        <div key={stop.id} className="explore-door">
          <button type="button" disabled={Boolean(opening)} onClick={() => { if (isOpen(stop)) setOpening(stop.id); open(stop); window.setTimeout(() => setOpening(''), 4_000); }}><span>{stop.question}</span><span className="explore-mono">{opening === stop.id ? 'opening…' : stop.visited ? 'visited' : stop.job ? 'being answered' : stop.claims ? plural(stop.claims, 'claim') : 'no claims yet'}</span></button>
          {isOpen(stop) ? <button type="button" className="explore-aside" aria-label={`Put aside: ${stop.question}`} title="Not interested: take it off the trail" onClick={() => aside(stop.id)}>×</button> : null}
        </div>
      ))}</div> : null}
      {left ? null : fork ? (
        <div className="explore-fork" data-testid="explore-fork">
          <p>That's everything here. “{fork.stop.question}” still has {plural(fork.open, 'question')} open.</p>
          <button type="button" className="explore-button" onClick={() => go(fork.stop.id)}>Take me back there</button>
        </div>
      ) : <p className="explore-note">That's every question on this trail. Ask your own below, or write from what you have.</p>}
      {answer.topics.length ? (
        <div className="explore-chips"><h3 className="explore-label">Topics it touches</h3>
          <div>{answer.topics.map((topic) => <Link key={topic.key} className="explore-chip" to={topicHref(topic.key)}><span>{topic.title}</span><span className="explore-mono">{plural(topic.claims, 'claim')}</span></Link>)}{answer.more_topics ? <span className="explore-mono">and {plural(answer.more_topics, 'more topic')}</span> : null}</div></div>
      ) : null}
      {answer.names.length ? (
        <div className="explore-chips"><h3 className="explore-label">Names and terms, and how many claims mention them</h3>
          <div>{answer.names.map((item) => <button key={item.name} type="button" className="explore-chip" title={`Ask about ${item.name}`} onClick={() => name(item.name)}><span>{item.name}</span><span className="explore-mono">{item.claims}</span></button>)}</div></div>
      ) : null}
    </section>
  );
}

function AskBox({ box, ask, setAsk, trail, send }: { box: RefObject<HTMLTextAreaElement | null>; ask: { text: string; passage: string }; setAsk: (ask: { text: string; passage: string }) => void; trail: Trail; send: (text: string, passage: string, web: boolean) => Promise<boolean> }) {
  const [also, setAlso] = useState(false);
  const [busy, setBusy] = useState(false);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (ask.text.trim().length < 3 || busy) return;
    setBusy(true);
    if (await send(ask.text, ask.passage, also)) setAlso(false);
    setBusy(false);
  };
  return (
    <form className="explore-askbox" onSubmit={(event) => void submit(event)} data-testid="explore-ask">
      {ask.passage ? <p className="explore-about"><span className="explore-clamp">About “{ask.passage}”</span><button type="button" aria-label="Ask about the whole answer instead" onClick={() => setAsk({ ...ask, passage: '' })}>×</button></p> : null}
      <label htmlFor="explore-follow">Ask a follow-up</label>
      <textarea id="explore-follow" ref={box} rows={1} maxLength={500} value={ask.text} onChange={(event) => setAsk({ ...ask, text: event.target.value })} placeholder={ask.passage ? 'What do you want to know about this?' : 'What does this mean for a payments company?'}
        onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); event.currentTarget.form?.requestSubmit(); } }} />
      <button type="submit" className="explore-button" disabled={ask.text.trim().length < 3 || busy}>{busy ? 'Asking…' : 'Ask'}</button>
      {trail.web && (ask.text.trim() || ask.passage) ? <span className="explore-check"><label><input type="checkbox" checked={also} onChange={() => setAlso(!also)} />Also look on the web</label><span className="explore-mono">A question costs {answerCost(trail.model)}{also ? `, the web ${COST.web} more` : ''}</span></span> : null}
    </form>
  );
}

/* ------------------------------------------------------------------ *
 * Where it comes from
 * ------------------------------------------------------------------ */

/** Some sources have a title of several lines; here its beginning is enough to know which one it is. */
const shortTitle = (title: string) => (title.length > 80 ? `${title.slice(0, 74).replace(/[\s,:;(—–-]+\S*$/, '')} …` : title);

function WhereFrom({ trail, here, answer, from }: { trail: Trail; here: TrailStop; answer: StopAnswer; from: ReturnType<typeof sourcesOf> }) {
  const [open, setOpen] = useState(false);
  const { sources, pages } = from;
  const cited = sources.reduce((sum, source) => sum + source.claims.length, 0);
  // Claims can be gone from the research since; what the answer cites is kept with it.
  const counts = { ...answer.counts, claims: Math.max(answer.counts.claims, cited), sources: Math.max(answer.counts.sources, sources.length) };
  const says = counts.claims ? `${plural(counts.claims, 'claim')} from ${plural(counts.sources, 'source')} ${counts.claims === 1 ? 'bears' : 'bear'} on this${counts.since && counts.claims > 6 ? `, going back to ${formatDate(counts.since.slice(0, 7))}` : ''}.${counts.claims > cited && cited ? ' The answer leans on these.' : ''}` : 'Nothing in your sources.';
  return (
    <aside aria-label="Where this comes from" className={`explore-from${open ? ' is-open' : ''}`} data-testid="explore-from-sources">
      <button type="button" className="explore-fold" aria-expanded={open} onClick={() => setOpen(!open)}><span>{says}</span><span className="explore-mono">{open ? 'Hide' : 'Show'}</span></button>
      <div className="explore-from-body">
        <section className="explore-box">
          <h2 className="explore-label">Where this comes from</h2>
          <p className="explore-note">{says}</p>
          {sources.map((source) => (
            <div key={source.id} className="explore-source"><span className="explore-mono">{source.n}</span><span><Link to={`/sources/${encodeURIComponent(source.id)}`} title={source.title}>{shortTitle(source.title)}</Link> <span className="explore-mono is-date">{source.said ? formatDate(source.said) : ''}</span>{source.gives ? <><br />{source.gives}</> : null}</span></div>
          ))}
          {counts.claims ? <Link className="explore-button is-plain" to={riverHref(trail.id, here.id)}>{answer.river ? `See how all ${counts.claims} feed this` : 'See how all your sources feed this'}</Link> : null}
        </section>
        {pages.length ? (
          <section className="explore-box is-web">
            <h2 className="explore-label">Not in your research</h2>
            <p className="explore-note">From the web{answer.looked_up ? `, looked up ${formatDate(answer.looked_up)}` : ''}, and marked in the answer.</p>
            {pages.map((page) => <p key={page.url} className="explore-page"><a className="explore-link" href={page.url} target="_blank" rel="noreferrer">{page.title}</a> <span className="explore-mono">{page.date ? `${formatDate(page.date)} · ` : ''}<AddSource url={page.url} title={page.title} /></span></p>)}
          </section>
        ) : null}
      </div>
    </aside>
  );
}
