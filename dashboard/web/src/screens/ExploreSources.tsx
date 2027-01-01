import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ErrorState, LoadingRows } from '../components/Desk';
import { api, invalidate, useQuery } from '../lib/api';
import { formatDate, plural } from '../lib/desk';
import { COST, lookupCost, stopOf, trailHref, type Going, type River, type RiverClaim, type Trail } from '../lib/explore';
import { useJob, type Job } from '../lib/jobs';
import { EXPLORE_JOBS, messageOf } from './Explore';
import { useTrail } from './ExploreStop';
import './explore.css';

const DOT = 16;
const LANE = 19;
/** Claims of one day stand in a block this many high. */
const HIGH = 5;
const DAY = 86_400_000;
const time = (date: string) => Date.parse(`${date.length === 4 ? `${date}-07-01` : date.length === 7 ? `${date}-15` : date}T00:00:00Z`);

/** The marks along the time line: years, or quarters or months when everything was said within a short time. */
function ticksOf(from: number, to: number) {
  const months = (to - from) / DAY / 30.4;
  const step = months > 26 ? 12 : months > 9 ? 3 : 1;
  const ticks: Array<{ at: number; label: string }> = [];
  const first = new Date(from);
  for (let year = first.getUTCFullYear(), month = 0; ; month += step) {
    const at = Date.UTC(year, month, 1);
    if (at > to) break;
    if (at >= from) ticks.push({ at, label: step === 12 ? String(new Date(at).getUTCFullYear()) : new Intl.DateTimeFormat('en', { month: 'short', year: '2-digit', timeZone: 'UTC' }).format(new Date(at)) });
  }
  return ticks.length > 9 ? ticks.filter((_tick, index) => index % 2 === 0) : ticks;
}

/** How everything in his research feeds into one question: each claim a dot, placed when it was said, in the row it is about. */
export function ExploreSources() {
  const { trail: id = '' } = useParams();
  const [params] = useSearchParams();
  const { trail, error } = useTrail(id);
  const stop = trail ? stopOf(trail, params.get('stop')) ?? stopOf(trail, trail.at) : null;
  const query = useQuery<{ question: string; river: River | null }>(stop ? `/explore/trails/${encodeURIComponent(id)}/stops/${stop.id}/sources` : null);
  const [jobId, setJobId] = useState<string | null>(null);
  const [problem, setProblem] = useState('');
  const job = useJob(jobId, (finished) => {
    setJobId(null);
    if (finished.status === 'failed') { setProblem(finished.error?.message ?? 'That did not work. Try again.'); return; }
    invalidate('/explore/trails');
    query.refetch();
  }, EXPLORE_JOBS);
  const sort = async () => {
    setProblem('');
    try { setJobId((await api<Job>(EXPLORE_JOBS, { method: 'POST', body: JSON.stringify({ kind: 'river', trail: id, stop: stop!.id }) })).id); } catch (failure) { setProblem(messageOf(failure)); }
  };
  if (error) return <ErrorState error={error} />;
  if (query.error && !query.data) return <ErrorState error={query.error} retry={query.refetch} />;
  if (!trail || !stop || !query.data) return <LoadingRows rows={6} />;
  const { river } = query.data;
  return (
    <section className="explore" data-testid="explore-sources">
      <div className="explore-bar">
        <p className="explore-mono"><Link className="explore-link" to="/explore">Explore</Link> · <Link className="explore-link" to={trailHref(id, stop.id)}>{trail.name}</Link> · Your sources</p>
        <Link className="explore-button is-plain" to={trailHref(id, stop.id)}>Back to the answer</Link>
      </div>
      <header className="explore-head"><h1 className="explore-title">{query.data.question}</h1>
        {river ? <p className="explore-note">{plural(river.counts.claims, 'claim')} from {plural(river.counts.sources, 'source')}. Each dot is one claim, placed when it was said. Pick a dot to read it, or step through them in order.</p> : null}</header>
      {river ? <><Claims key={river.made_at} river={river} trail={id} stop={stop.id} /><Around river={river} trail={trail} stop={stop.id} /></> : jobId ? (
        <div className="explore-working" role="status"><span className="explore-pulse" aria-hidden="true" /><div><p className="explore-serif">{job?.stage || 'Starting'}…</p><p className="explore-mono">{job ? `${job.seconds} s · ` : ''}takes about a minute. It is kept with the answer.</p></div></div>
      ) : (
        <div className="explore-open">
          <p>Here you see every claim on this question on a time line, sorted into what it is about, with what changed, who disagrees with whom and what is missing.</p>
          {problem ? <p className="explore-alert" role="alert">{problem}</p> : null}
          <div className="explore-actions"><button type="button" className="explore-button" onClick={() => void sort()}>{problem ? 'Try again' : 'Sort my sources'} · {COST.river}</button></div>
        </div>
      )}
    </section>
  );
}

type Placed = { claim: RiverClaim; row: number; x: number; lane: number };

function Claims({ river, trail, stop }: { river: River; trail: string; stop: string }) {
  const navigate = useNavigate();
  const track = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  useLayoutEffect(() => {
    const element = track.current;
    if (!element) return;
    const measure = () => setWidth(Math.max(160, element.clientWidth));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const { dated, undated, from, to } = useMemo(() => {
    const all = river.rows.flatMap((row, index) => row.claims.map((claim) => ({ claim, row: index })));
    const known = all.filter((item) => item.claim.said);
    const times = known.map((item) => time(item.claim.said!));
    const first = Math.min(...times), last = Math.max(...times);
    const room = Math.max(20 * DAY, (last - first) * 0.04);
    return { dated: known, undated: all.filter((item) => !item.claim.said), from: first - room, to: last + room };
  }, [river]);
  const placed = useMemo(() => {
    // One long show can bring a dozen claims to one row: they stand side by side, so that the row stays low.
    const days = new Map<string, typeof dated>();
    for (const item of dated) { const day = `${item.row} ${item.claim.said}`; days.set(day, [...(days.get(day) ?? []), item]); }
    const spots = [...days.values()].flatMap((items) => {
      const x = ((time(items[0].claim.said!) - from) / (to - from)) * (width - DOT);
      const more = (Math.ceil(items.length / HIGH) - 1) * (DOT + 2);
      const left = Math.max(0, Math.min(x - more / 2, width - DOT - more));
      return items.map((item, index) => ({ ...item, x: left + Math.floor(index / HIGH) * (DOT + 2) }));
    });
    const lanes: number[][] = river.rows.map(() => []);
    return spots.sort((a, b) => a.x - b.x).map(({ claim, row, x }): Placed => {
      const free = lanes[row].findIndex((last) => x - last >= DOT + 2);
      const lane = free < 0 ? lanes[row].length : free;
      lanes[row][lane] = x;
      return { claim, row, x, lane };
    });
  }, [dated, river, from, to, width]);
  /** Read in the order they were said, across all rows. */
  const order = useMemo(() => [...dated].sort((a, b) => a.claim.said!.localeCompare(b.claim.said!) || a.row - b.row).concat(undated), [dated, undated]);
  const [at, setAt] = useState(() => Math.max(0, order.findIndex((item) => item.claim.said) >= 0 ? dated.length - 1 : 0));
  const now = order[Math.min(at, order.length - 1)];
  const pick = (ref: string) => setAt(order.findIndex((item) => item.claim.ref === ref));
  const height = (row: number) => Math.max(58, (Math.max(-1, ...placed.filter((item) => item.row === row).map((item) => item.lane)) + 1) * LANE + 26);
  const ticks = dated.length ? ticksOf(from, to) : [];
  const share = (moment: number) => `calc(${DOT / 2}px + ${((moment - from) / (to - from)).toFixed(4)} * (100% - ${DOT}px))`;
  const marks = river.events.map((event) => ({ ...event, at: time(event.date) })).filter((event) => event.at >= from && event.at <= to);
  const dot = (claim: RiverClaim, style: React.CSSProperties | undefined) => <button key={claim.ref} type="button" className={`explore-pt${now.claim.ref === claim.ref ? ' is-on' : ''}`} aria-pressed={now.claim.ref === claim.ref} aria-label={`${claim.said ? formatDate(claim.said) : 'Day unknown'}: ${claim.text}`} title={`${claim.said ? formatDate(claim.said) : 'Day unknown'} · ${claim.source}\n${claim.text}`} style={style} onClick={() => pick(claim.ref)} />;
  return (
    <div className="explore-river">
      <div className="explore-rows" role="group" aria-label="Claims over time">
        <div className="explore-river-row is-scale" aria-hidden="true"><div /><div className="explore-track">{ticks.map((tick) => <span key={tick.at} className="explore-mono" style={{ left: share(tick.at) }}>{tick.label}</span>)}</div></div>
        {river.rows.map((row, index) => (
          <div key={index} className="explore-river-row">
            <div><h2>{row.name}</h2><p>{[row.note, plural(row.claims.length, 'claim')].filter(Boolean).join(' · ')}</p></div>
            <div className="explore-track" ref={index ? undefined : track} style={{ height: height(index) }}>
              {ticks.map((tick) => <i key={tick.at} aria-hidden="true" style={{ left: share(tick.at) }} />)}
              {marks.map((mark) => <i key={mark.date} aria-hidden="true" className="is-event" style={{ left: share(mark.at) }} />)}
              {placed.filter((item) => item.row === index).map((item) => dot(item.claim, { left: item.x, top: (height(index) - DOT) / 2 + (item.lane - Math.max(0, ...placed.filter((other) => other.row === index).map((other) => other.lane)) / 2) * LANE }))}
            </div>
          </div>
        ))}
        {marks.length ? <div className="explore-river-row is-events" aria-hidden="true"><div /><div className="explore-track">{marks.map((mark, index) => { const right = (mark.at - from) / (to - from) > 0.6; return <span key={mark.date} style={{ top: (index % 3) * 17, ...(right ? { right: `calc(100% - ${share(mark.at)})` } : { left: share(mark.at) }) }}>{mark.label}</span>; })}</div></div> : null}
        {undated.length ? <div className="explore-undated"><span className="explore-mono">Day unknown</span>{undated.map((item) => dot(item.claim, undefined))}</div> : null}
      </div>
      <aside className="explore-picked" aria-label="The claim you picked" aria-live="polite" data-testid="explore-picked">
        <h2 className="explore-label">{river.rows[now.row].name}</h2>
        <p className="explore-serif">{now.claim.text}</p>
        <p className="explore-note">{now.claim.said ? formatDate(now.claim.said) : 'Day unknown'}<br /><Link className="explore-link" to={`/sources/${encodeURIComponent(now.claim.source_id)}`}>{now.claim.source}</Link></p>
        <div className="explore-actions">
          <button type="button" className="explore-button is-plain" disabled={at <= 0} onClick={() => setAt(at - 1)}>Earlier</button>
          <button type="button" className="explore-button is-plain" disabled={at >= order.length - 1} onClick={() => setAt(at + 1)}>Later</button>
          <button type="button" className="explore-button" onClick={() => navigate(trailHref(trail, stop), { state: { passage: now.claim.text } })}>Ask about this</button>
        </div>
        <p className="explore-mono">{at + 1} of {order.length}, oldest first</p>
      </aside>
    </div>
  );
}

/** What changed, who disagrees, and what nobody says. */
function Around({ river, trail, stop }: { river: River; trail: Trail; stop: string }) {
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const search = async () => {
    setBusy(true);
    setProblem('');
    try {
      // What is missing becomes the next question on the trail, looked up on the web.
      const going = await api<Going>(`/explore/trails/${encodeURIComponent(trail.id)}/stops`, { method: 'POST', body: JSON.stringify({ from: stop, question: river.search, web: true }) });
      invalidate('/explore');
      navigate(trailHref(trail.id, going.stop));
    } catch (error) { setProblem(messageOf(error)); setBusy(false); }
  };
  if (!river.changed && !river.apart.length && !river.missing) return null;
  return (
    <div className="explore-around">
      {river.changed ? <section><h2 className="explore-h2">What changed</h2><p>{river.changed}</p></section> : null}
      {river.apart.length ? (
        <section className="is-wide"><h2 className="explore-h2">Where they disagree</h2>
          {river.apart.map((item, index) => (
            <div key={index} className="explore-apart"><h3>{item.q}</h3><div>{item.sides.map((side, at) => (
              <div key={at}><p className="explore-label">{side.say}</p>{side.lines.map((line, place) => <p key={place}>{line.text} <Link className="explore-mono explore-link" to={`/sources/${encodeURIComponent(line.claim.source_id)}`} title={line.claim.text}>{line.claim.source}{line.claim.said ? `, ${formatDate(line.claim.said)}` : ''}</Link></p>)}</div>
            ))}</div></div>
          ))}</section>
      ) : null}
      {river.missing ? (
        <section><h2 className="explore-h2">What's missing</h2><p>{river.missing}</p>
          {trail.web && river.search ? <button type="button" className="explore-button is-plain" disabled={busy} title={`Asks on your trail: ${river.search}`} onClick={() => void search()}>{busy ? 'Starting…' : `Look it up on the web · ${lookupCost(trail.model)}`}</button> : null}
          {problem ? <p className="explore-alert" role="alert">{problem}</p> : null}</section>
      ) : null}
    </div>
  );
}
