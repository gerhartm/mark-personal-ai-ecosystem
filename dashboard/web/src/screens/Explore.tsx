import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { ErrorState, LoadingRows } from '../components/Desk';
import { api, invalidate, useQuery } from '../lib/api';
import { formatDate, plural } from '../lib/desk';
import { announceTrail, answerCost, COST, exploreHref, firstQuestion, mapHref, trailHref, whenOf, type ExploreStart, type Going, type Start } from '../lib/explore';
import { useJob, type Job } from '../lib/jobs';
import './explore.css';

export const EXPLORE_JOBS = '/explore/jobs';
export const messageOf = (error: unknown) => (error instanceof Error ? error.message : 'That did not work. Try again.');
const FEW = 4;
const CARDS = 6;

/** Where Explore begins: a question of his own, one his sources have a lot on, or a trail he left. */
export function Explore() {
  const start = useQuery<ExploreStart>('/explore');
  const [all, setAll] = useState(false);
  useEffect(() => { announceTrail(null); }, []);
  if (start.error && !start.data) return <ErrorState error={start.error} retry={start.refetch} />;
  if (!start.data) return <LoadingRows rows={5} />;
  const { trails } = start.data;
  return (
    <section className="explore is-start" data-testid="explore-start">
      <Ask {...start.data} />
      <Ideas start={start.data} refresh={start.refetch} />
      {trails.length ? (
        <section className="explore-block" data-testid="explore-trails">
          <h2 className="explore-h2">Pick up where you left off</h2>
          <div className="explore-cards">
            {(all ? trails : trails.slice(0, CARDS)).map((trail) => (
              <article key={trail.id} className="explore-box explore-card">
                <div className="explore-row"><h3>{trail.name}</h3><span className="explore-mono">{whenOf(trail.updated_at)}</span></div>
                <p className="explore-serif">{trail.question}</p>
                <p className="explore-note explore-tally">
                  {trail.visited + trail.open <= 24 ? <span aria-hidden="true" className="explore-dots">{Array.from({ length: trail.visited + trail.open }, (_, index) => <i key={index} className={index < trail.visited ? 'explore-dot is-seen' : 'explore-dot'} />)}</span> : null}
                  {plural(trail.visited, 'stop')}, {plural(trail.open, 'question')} still open
                </p>
                {trail.last !== trail.question ? <p className="explore-note">You stopped at <b>{trail.last}</b></p> : null}
                <div className="explore-actions"><Link className="explore-button" to={trailHref(trail.id)}>Keep going</Link><Link className="explore-button is-plain" to={mapHref(trail.id)}>See the whole trail</Link></div>
              </article>
            ))}
          </div>
          {trails.length > CARDS && !all ? <div className="explore-actions"><button type="button" className="explore-button is-plain" onClick={() => setAll(true)}>Show all {trails.length} trails</button></div> : null}
        </section>
      ) : null}
      <p className="explore-foot">You can start from anywhere else too. Every topic, source and Timeline event has an <b>Explore</b> button, and on a topic page you can highlight any sentence to start from just that.</p>
    </section>
  );
}

const WHERE: Record<Start['kind'], string> = { topic: 'the topic', source: 'the source', event: 'the Timeline event' };

function Ask({ web, model }: Pick<ExploreStart, 'web' | 'model'>) {
  const navigate = useNavigate();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const kind = params.get('from') as Start['kind'] | null;
  const title = params.get('title') ?? '';
  const from: Start | null = kind && kind in WHERE && params.get('id') ? { kind, id: params.get('id')!, title } : null;
  const passage = from ? String((location.state as { passage?: string } | null)?.passage ?? '') : '';
  const [text, setText] = useState('');
  const [also, setAlso] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const box = useRef<HTMLTextAreaElement>(null);
  // Arriving from another page brings a first question along; he can change it before anything is paid for.
  const arrived = from ? `${from.kind}:${from.id}:${passage}` : '';
  useEffect(() => {
    if (from) { setText(passage ? '' : firstQuestion(from)); box.current?.focus(); }
    // Only when he comes from another place.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [arrived]);

  const send = async (event: FormEvent) => {
    event.preventDefault();
    if (text.trim().length < 3 || busy) return;
    setBusy(true);
    setProblem('');
    try {
      const { trail, stop } = await api<Going>('/explore/trails', { method: 'POST', body: JSON.stringify({ question: text, start: from ? { kind: from.kind, id: from.id } : null, passage: passage || undefined, web: also }) });
      invalidate('/explore');
      navigate(trailHref(trail.id, stop));
    } catch (error) { setProblem(messageOf(error)); setBusy(false); }
  };
  return (
    <form className="explore-block" onSubmit={(event) => void send(event)}>
      <h1 className="explore-title is-large">What do you want to understand?</h1>
      {from ? (
        <p className="explore-note" data-testid="explore-from">Starting from {WHERE[from.kind]} <b>{from.title || 'you opened'}</b>. <button type="button" className="explore-textlink" onClick={() => { setParams({}); setText(''); }}>Start from nothing instead</button></p>
      ) : null}
      {passage ? <blockquote className="explore-passage">{passage}</blockquote> : null}
      <div className="explore-ask is-first">
        <textarea ref={box} aria-label="Your question" rows={2} maxLength={500} value={text} onChange={(event) => setText(event.target.value)} placeholder={passage ? 'What do you want to know about this?' : 'Who decides what a stablecoin company may do, and what do they want?'}
          onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); event.currentTarget.form?.requestSubmit(); } }} />
        <button type="submit" className="explore-button" disabled={text.trim().length < 3 || busy}>{busy ? 'Starting…' : 'Start'}</button>
      </div>
      {problem ? <p className="explore-alert" role="alert">{problem}</p> : null}
      {web ? <label className="explore-check"><input type="checkbox" checked={also} onChange={() => setAlso(!also)} />Also look on the web <span className="explore-mono">{COST.web} more</span></label> : null}
      <p className="explore-note">Ask it the way you'd ask a person. The answer comes from your sources, and anything from the web is marked. {answerCost(model).replace('about', 'About')}.</p>
    </form>
  );
}

const amount = ({ claims, sources, newest }: { claims: number; sources: number; newest: string | null }) => `${plural(claims, 'claim')} from ${plural(sources, 'source')}${newest ? `, newest ${formatDate(newest)}` : ''}`;

/** Questions his sources have a lot on, four at a time. Until they were written once, his strongest topics stand here. */
function Ideas({ start, refresh }: { start: ExploreStart; refresh: () => void }) {
  const [from, setFrom] = useState(0);
  const [jobId, setJobId] = useState<string | null>(null);
  const [problem, setProblem] = useState('');
  const navigate = useNavigate();
  const [opening, setOpening] = useState('');
  const job = useJob(jobId, (finished: Job) => {
    setJobId(null);
    if (finished.status === 'failed') { setProblem(finished.error?.message ?? 'That did not work. Try again.'); return; }
    setFrom(0);
    refresh();
  }, EXPLORE_JOBS);
  const think = async () => {
    setProblem('');
    try { setJobId((await api<Job>(EXPLORE_JOBS, { method: 'POST', body: JSON.stringify({ kind: 'ideas' }) })).id); } catch (error) { setProblem(messageOf(error)); }
  };
  const open = async (question: string) => {
    if (opening) return;
    setOpening(question);
    setProblem('');
    try {
      const { trail, stop } = await api<Going>('/explore/trails', { method: 'POST', body: JSON.stringify({ question }) });
      invalidate('/explore');
      navigate(trailHref(trail.id, stop));
    } catch (error) { setProblem(messageOf(error)); setOpening(''); }
  };
  const { ideas, topics } = start;
  if (!ideas.length && !topics.length) return null;
  const at = from < ideas.length ? from : 0;
  const more = ideas.length > at + FEW;
  return (
    <section className="explore-block" data-testid="explore-ideas">
      <h2 className="explore-h2">Your sources have a lot on these</h2>
      <div className="explore-ideas">
        {ideas.length ? ideas.slice(at, at + FEW).map((idea) => (
          <button key={idea.question} type="button" disabled={Boolean(opening)} onClick={() => void open(idea.question)}><span>{idea.question}</span><span className="explore-mono">{opening === idea.question ? 'Starting…' : amount(idea)}</span></button>
        )) : topics.map((topic) => <Link key={topic.key} to={exploreHref({ kind: 'topic', id: topic.key, title: topic.title })}><span>{topic.title}</span><span className="explore-mono">{amount(topic)}</span></Link>)}
      </div>
      <div className="explore-actions">
        {more || at > 0 ? <button type="button" className="explore-button is-plain" onClick={() => setFrom(more ? at + FEW : 0)}>{more ? `Show me ${ideas.length - at - FEW < FEW ? `the last ${ideas.length - at - FEW}` : 'four others'}` : 'Back to the first ones'}</button> : null}
        {!more ? <button type="button" className="explore-button is-plain" disabled={Boolean(jobId)} onClick={() => void think()}>{jobId ? `${job?.stage || 'Starting'}… ${job ? `${job.seconds} s` : ''}` : ideas.length || start.made_at ? `Think of new questions · ${COST.ideas}` : `Find questions in all my topics · ${COST.ideas}`}</button> : null}
        {ideas.length ? <span className="explore-mono">A click starts a trail, {answerCost(start.model)}</span> : null}
      </div>
      {problem ? <p className="explore-alert" role="alert">{problem}</p> : null}
    </section>
  );
}
