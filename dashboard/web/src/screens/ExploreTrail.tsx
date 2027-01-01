import { useEffect, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { ErrorState, LoadingRows } from '../components/Desk';
import { api, invalidate } from '../lib/api';
import { plural } from '../lib/desk';
import { answerCost, inOrder, isOpen, tally, trailHref, type Trail, type TrailStop } from '../lib/explore';
import type { Format } from '../lib/prep';
import { messageOf } from './Explore';
import { useTrail } from './ExploreStop';
import './explore.css';

const W = 252, GAP = 48, SEEN = 134, OPEN = 80, ROW = 12;
const WRITE: Array<{ format: Format; label: string; note: string }> = [
  { format: 'x', label: 'X post', note: 'One idea' }, { format: 'thread', label: 'X thread', note: 'The story in five to seven posts' }, { format: 'linkedin', label: 'LinkedIn post', note: 'For people outside crypto' },
  { format: 'points', label: 'Talking points', note: 'For a call or a meeting' }, { format: 'blog', label: 'Blog post', note: 'Your trail as the outline' },
];

/** The whole trail: a map of every question, the story it tells so far, and what can be written from it. */
export function ExploreTrail() {
  const { trail: id = '' } = useParams();
  const { hash } = useLocation();
  const { trail, change, error, refetch } = useTrail(id);
  const ready = Boolean(trail);
  // A new page opens at its top first; the part he asked for comes after that.
  useEffect(() => {
    if (!ready || !hash) return;
    const timer = window.setTimeout(() => document.getElementById(hash.slice(1))?.scrollIntoView({ block: 'start' }), 0);
    return () => window.clearTimeout(timer);
  }, [ready, hash]);
  const [aside, setAside] = useState<TrailStop | null>(null);
  if (error) return <ErrorState error={error} retry={refetch} />;
  if (!trail) return <LoadingRows rows={6} />;
  const count = tally(trail);
  const putAside = async (stop: TrailStop, on: boolean) => { await change({ aside: stop.id, on }).catch(() => undefined); setAside(on ? stop : null); };
  return (
    <section className="explore" data-testid="explore-map">
      <div className="explore-bar">
        <p className="explore-mono"><Link className="explore-link" to="/explore">Explore</Link> · {trail.name} · The whole trail</p>
        <Link className="explore-button is-plain" to={trailHref(id, trail.at)}>Back to where I was</Link>
      </div>
      <Name trail={trail} rename={async (name) => { await change({ name }); invalidate('/explore'); }}>{plural(count.visited, 'stop')}, {plural(count.open, 'question')} still open. Click a stop to go there{count.open ? `, or an open question to have it answered (${answerCost(trail.model)})` : ''}.</Name>
      {aside ? <p className="explore-note" role="status">Taken off the trail: “{aside.question}”. <button type="button" className="explore-textlink" onClick={() => void putAside(aside, false)}>Put it back</button></p> : null}
      <Map trail={trail} aside={(stop) => void putAside(stop, true)} />
      {count.visited ? <Story trail={trail} /> : null}
      <Delete trail={trail} />
    </section>
  );
}

function Name({ trail, rename, children }: { trail: Trail; rename: (name: string) => Promise<void>; children: React.ReactNode }) {
  const [name, setName] = useState<string | null>(null);
  const [problem, setProblem] = useState('');
  const save = async (event: FormEvent) => {
    event.preventDefault();
    try { await rename(name ?? ''); setName(null); setProblem(''); } catch (error) { setProblem(messageOf(error)); }
  };
  return (
    <header className="explore-head">
      {name === null ? <div className="explore-row is-name"><h1 className="explore-title">{trail.name}</h1><button type="button" className="explore-textlink" onClick={() => setName(trail.name)}>Rename</button></div> : (
        <form className="explore-rename" onSubmit={(event) => void save(event)}>
          <input autoFocus aria-label="Name of the trail" maxLength={60} value={name} onChange={(event) => setName(event.target.value)} onKeyDown={(event) => { if (event.key === 'Escape') setName(null); }} />
          <button type="submit" className="explore-button" disabled={name.trim().length < 2}>Save</button><button type="button" className="explore-textlink" onClick={() => setName(null)}>Cancel</button>
        </form>
      )}
      {problem ? <p className="explore-alert" role="alert">{problem}</p> : null}
      <p className="explore-note">{children}</p>
    </header>
  );
}

/** Each stop beside the one it came from; a question that is still open is dashed. */
function Map({ trail, aside }: { trail: Trail; aside: (stop: TrailStop) => void }) {
  const place = new globalThis.Map<string, { x: number; y: number }>();
  const height = (stop: TrailStop) => (isOpen(stop) ? OPEN : SEEN);
  const rows = inOrder(trail);
  const children = (id: string) => rows.filter(({ stop }) => stop.from === id).map(({ stop }) => stop);
  // A stop stands level with the first one that came from it, and its lines run down to the others.
  const put = (stop: TrailStop, depth: number, y: number): number => {
    place.set(stop.id, { x: depth * (W + GAP), y });
    let below = y;
    for (const child of children(stop.id)) below = put(child, depth + 1, below);
    return Math.max(below, y + height(stop) + ROW);
  };
  const root = rows[0].stop;
  const total = put(root, 0, 0);
  const wide = Math.max(...rows.map(({ stop }) => place.get(stop.id)!.x)) + W;
  const at = 30;
  return (
    <div className="explore-map">
      <div role="group" aria-label="Map of the trail" style={{ width: wide, height: total }}>
        {rows.map(({ stop }) => {
          const kids = children(stop.id);
          if (!kids.length) return null;
          const { x, y } = place.get(stop.id)!;
          const last = place.get(kids.at(-1)!.id)!.y + at;
          return <span key={stop.id} aria-hidden="true">
            <i style={{ left: x + W, top: y + at, width: GAP / 2, height: 2 }} />
            {kids.length > 1 ? <i style={{ left: x + W + GAP / 2, top: y + at, width: 2, height: last - y - at + 2 }} /> : null}
            {kids.map((kid) => <i key={kid.id} style={{ left: x + W + GAP / 2, top: place.get(kid.id)!.y + at, width: GAP / 2, height: 2 }} />)}
          </span>;
        })}
        {rows.map(({ stop }) => (
          <div key={stop.id} className={`explore-node${isOpen(stop) ? ' is-open' : ''}${stop.id === trail.at ? ' is-here' : ''}`} style={{ left: place.get(stop.id)!.x, top: place.get(stop.id)!.y, width: W, height: height(stop) }}>
            <Link to={trailHref(trail.id, stop.id)} state={isOpen(stop) ? { open: true } : undefined} title={isOpen(stop) ? `Still open: get the answer, ${answerCost(trail.model)}` : undefined}><span className="explore-clamp">{stop.question}</span>{stop.visited && stop.take ? <small className="explore-clamp">{stop.take}</small> : stop.job ? <small>being answered…</small> : null}</Link>
            {stop.from && isOpen(stop) ? <button type="button" className="explore-aside" aria-label={`Take off the trail: ${stop.question}`} title="Not interested: take it off the trail" onClick={() => aside(stop)}>×</button> : null}
          </div>
        ))}
      </div>
    </div>
  );
}

/** One line from each stop, in the order of the trail; those he keeps go into Prep. */
function Story({ trail }: { trail: Trail }) {
  const navigate = useNavigate();
  const [off, setOff] = useState<string[]>([]);
  const steps = inOrder(trail).map(({ stop }) => stop).filter((stop) => stop.visited);
  const on = steps.filter((stop) => !off.includes(stop.id));
  return (
    <div className="explore-story" id="write">
      <section>
        <h2 className="explore-h2">The story so far</h2>
        <p className="explore-note">One line from each stop, in the order of your trail. Untick what you don't want to use.</p>
        {steps.map((stop) => (
          <label key={stop.id} className={off.includes(stop.id) ? 'is-off' : undefined}>
            <input type="checkbox" checked={!off.includes(stop.id)} onChange={() => setOff((all) => (all.includes(stop.id) ? all.filter((item) => item !== stop.id) : [...all, stop.id]))} />
            <span className="explore-serif">{stop.line ?? stop.take}</span>
          </label>
        ))}
      </section>
      <section>
        <h2 className="explore-h2">Write from it</h2>
        <p className="explore-note">{on.length ? `Takes ${on.length === 1 ? 'the one stop' : `the ${on.length} stops`} you ticked, with their sources, into Prep. You choose the tone and audience there.` : 'Tick at least one stop first.'}</p>
        {WRITE.map((item) => <button key={item.format} type="button" className="explore-write" disabled={!on.length} onClick={() => navigate(`/prep?${new URLSearchParams({ trail: trail.id, stops: on.map((stop) => stop.id).join(','), format: item.format })}`)}><b>{item.label}</b><span>{item.note}</span></button>)}
      </section>
    </div>
  );
}

function Delete({ trail }: { trail: Trail }) {
  const navigate = useNavigate();
  const [asking, setAsking] = useState(false);
  const [problem, setProblem] = useState('');
  const remove = async () => {
    try { await api(`/explore/trails/${encodeURIComponent(trail.id)}`, { method: 'DELETE' }); invalidate('/explore'); navigate('/explore'); } catch (error) { setProblem(messageOf(error)); }
  };
  return (
    <div className="explore-delete">
      {asking ? <><span>Delete “{trail.name}” with {plural(tally(trail).visited, 'answer')}? It can't be brought back.</span><button type="button" className="explore-button is-plain" onClick={() => void remove()}>Delete the trail</button><button type="button" className="explore-textlink" onClick={() => setAsking(false)}>Keep it</button></> : <button type="button" className="explore-textlink" onClick={() => setAsking(true)}>Delete this trail</button>}
      {problem ? <p className="explore-alert" role="alert">{problem}</p> : null}
    </div>
  );
}
