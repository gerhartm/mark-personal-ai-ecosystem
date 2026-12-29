import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { ErrorState, LoadingRows } from '../components/Desk';
import { api, invalidate, useQuery } from '../lib/api';
import { categoryLabel, formatDate, plural } from '../lib/desk';
import {
  addDays, dayName, isWeekday, labelOf, longDay, lowerFirst, pieceHref, planChanged, planHref, savedOn, SHORT_FORMAT, today, weekLabel, weekOf,
  type BatchRow, type Format, type Job, type PlanCard, type PlanView, type Setup, type Suggestion, type Tone,
} from '../lib/prep';
import { keptSettings, startJob, useJob } from './Prep';
import { changePlan, DaySelect, statusLabels } from './PrepDay';
import './prep.css';

const POSTS: Format[] = ['x', 'linkedin', 'thread'];
/** What a card is called at the top: "Ready · X · Test A", "Meeting · 10:00", "Outline · Blog". */
function tagOf(card: PlanCard) {
  const status = card.status === 'idea' ? 'Idea' : statusLabels(card.format, card.unfinished).find(([id]) => id === card.status)![1];
  if (card.format === 'points' && card.status !== 'idea') return ['Meeting', card.time ?? '', card.status === 'draft' ? '' : status].filter(Boolean).join(' · ');
  return [status, SHORT_FORMAT[card.format], card.test ? `Test ${card.test}` : ''].filter(Boolean).join(' · ');
}
const lookOf = (card: PlanCard) => (card.status === 'posted' ? 'posted' : card.status === 'idea' ? 'idea' : card.format === 'points' ? 'meeting' : card.format === 'blog' ? 'blog' : card.status);

type Actions = {
  busy: boolean;
  change: (card: PlanCard, body: Record<string, unknown>) => void;
  remove: (card: PlanCard) => void;
  write: (card: PlanCard) => void;
};

/**
 * Drafts and planning: what goes out on which day of a week, what waits without
 * a day, and the morning batch that fills the next free days with drafts.
 */
export function PrepPlan() {
  const [params, setParams] = useSearchParams();
  const { hash } = useLocation();
  const now = today();
  const monday = weekOf(/^\d{4}-\d{2}-\d{2}$/.test(params.get('week') ?? '') ? params.get('week')! : now);
  const plan = useQuery<PlanView>(`/prep/plan?from=${monday}&to=${addDays(monday, 6)}`);
  const setup = useQuery<Setup>('/prep/setup');
  const [problem, setProblem] = useState('');
  const [done, setDone] = useState('');
  const jobId = params.get('job');
  /** What was started from this page; the address only says that something was. */
  const [started, setStarted] = useState<'batch' | 'idea' | ''>('');
  const again = () => { planChanged(); plan.refetch(); };
  const setJob = (id: string | null) => setParams((current) => { const next = new URLSearchParams(current); if (id) next.set('job', id); else next.delete('job'); return next; }, { replace: true });
  const job = useJob(jobId, (finished) => {
    setJob(null);
    invalidate('/workflows');
    again();
    if (finished.status === 'failed') { setProblem(finished.error?.message ?? 'That did not work. Try again.'); return; }
    if (finished.kind === 'batch') { const { written, failed } = finished.result as { written: number; failed: number }; setDone(`${plural(written, 'draft')} written${failed ? `. ${plural(failed, 'draft')} could not be written and ${failed === 1 ? 'waits on its day as an idea' : 'wait on their days as ideas'}` : ', each on its day'}.`); }
  });
  // A batch says how far it is; each time it gets further there is another draft to show.
  const stage = job?.stage;
  useEffect(() => { if (stage) plan.refetch(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [stage]);
  // Writing that was started elsewhere is followed until it is done.
  const elsewhere = !jobId && [...(plan.data?.cards ?? []), ...(plan.data?.loose ?? [])].some((card) => card.writing);
  useEffect(() => { if (!elsewhere) return; const timer = window.setInterval(plan.refetch, 4_000); return () => window.clearInterval(timer); }, [elsewhere, plan.refetch]);
  const loaded = Boolean(plan.data && setup.data);
  useEffect(() => { if (loaded && hash === '#batch') document.getElementById('batch')?.scrollIntoView({ block: 'start' }); }, [loaded, hash]);

  if (plan.error && !plan.data) return <ErrorState error={plan.error} retry={plan.refetch} />;
  if (setup.error) return <ErrorState error={setup.error} retry={setup.refetch} />;
  if (!plan.data || !setup.data) return <LoadingRows rows={4} />;
  const { cards, loose, drafts, missed } = plan.data;

  const run = async (step: () => Promise<unknown>) => { setProblem(''); setDone(''); try { await step(); } catch (error) { setProblem(error instanceof Error ? error.message : 'It could not be saved.'); } again(); };
  const actions: Actions = {
    busy: Boolean(jobId),
    change: (card, body) => void run(() => changePlan(card.id ? { id: card.id, ...body } : { piece: card.piece, hook: card.hook, ...body })),
    remove: (card) => void run(() => (card.id && !card.piece ? api(`/prep/plan/${encodeURIComponent(card.id)}`, { method: 'DELETE' }) : changePlan(card.id ? { id: card.id, day: null, aside: true } : { piece: card.piece, hook: card.hook, aside: true }))),
    write: (card) => void run(async () => { setStarted('idea'); setJob((await startJob('idea', { id: card.id })).id); }),
  };
  const go = (week: string | null) => setParams((current) => { const next = new URLSearchParams(current); if (week) next.set('week', week); else next.delete('week'); return next; });
  const days = Array.from({ length: 7 }, (_, index) => addDays(monday, index));
  const is = (test: (card: PlanCard) => boolean) => cards.filter(test).length;
  const counts = [
    [is((card) => card.status === 'posted'), 'posted'], [is((card) => card.status === 'ready' && card.format !== 'points'), 'ready'],
    [is((card) => card.status === 'draft' && POSTS.includes(card.format)), 'draft', 'drafts'], [is((card) => card.format === 'points' && !['posted', 'idea'].includes(card.status)), 'meeting', 'meetings'],
    [is((card) => card.format === 'blog' && card.status === 'draft'), 'blog post', 'blog posts'], [is((card) => card.status === 'idea'), 'idea', 'ideas'],
  ].filter(([number]) => number).map(([number, one, many]) => `${number} ${number === 1 || !many ? one : many}`);
  return (
    <section className="prep prep-plan" data-testid="prep-plan">
      <header className="plan-head">
        <div>
          <div className="plan-title">
            <h1>Drafts and planning</h1>
            <span className="plan-weeks">
              <button type="button" className="prep-button is-plain" aria-label="Previous week" onClick={() => go(addDays(monday, -7))}>‹</button>
              <span className="prep-mono" data-testid="plan-week">{weekLabel(monday)}</span>
              <button type="button" className="prep-button is-plain" aria-label="Next week" onClick={() => go(addDays(monday, 7))}>›</button>
              {monday === weekOf(now) ? null : <button type="button" className="prep-textlink prep-mono" onClick={() => go(null)}>This week</button>}
            </span>
          </div>
          <p className="prep-mono">{counts.length ? `${counts.join(' · ')}. ` : 'Nothing is planned for this week yet. '}Nothing posts on its own.</p>
          {missed && monday === weekOf(now) ? <p className="prep-mono">{missed.count} from before {missed.count === 1 ? 'is' : 'are'} not posted yet. <Link className="prep-link" to={planHref(missed.day)}>See the week of {longDay(weekOf(missed.day))}</Link></p> : null}
        </div>
        <div className="prep-actions"><Link className="prep-button is-plain" to="/prep">New draft</Link><a className="prep-button" href="#batch">Morning batch: 5 drafts</a></div>
      </header>
      {problem ? <p className="prep-alert" role="alert">{problem}</p> : null}
      <Week days={days} now={now} cards={cards} {...actions} />
      <div className="plan-below">
        <div className="plan-loose">
          <Loose title="Ideas · not on a day yet" cards={loose.filter((card) => card.status === 'idea')} {...actions} empty="Ideas you keep in Prep or on a topic page wait here." />
          <Loose title="Drafts · not on a day yet" cards={[...loose.filter((card) => card.status !== 'idea'), ...drafts]} {...actions} empty="What you write in Prep shows up here until it has a day." />
        </div>
        <Batch setup={setup.data} job={job} running={Boolean(jobId) && (job ? job.kind === 'batch' : started !== 'idea')} busy={Boolean(jobId)} done={done} now={now} seen={plan.data} start={(body) => void run(async () => { setStarted('batch'); setJob((await startJob('batch', body)).id); })} />
      </div>
    </section>
  );
}

/** Seven days next to each other, or below each other on a phone. A card can be dragged to another day. */
function Week({ days, now, cards, ...actions }: { days: string[]; now: string; cards: PlanCard[] } & Actions) {
  const [drag, setDrag] = useState<PlanCard | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const end = () => { setDrag(null); setOver(null); };
  return (
    <div className="plan-days" data-testid="plan-days">
      {days.map((day) => {
        const own = cards.filter((card) => card.day === day);
        return (
          <section key={day} aria-label={longDay(day)} data-day={day} className={['plan-day', day === now ? 'is-today' : '', day < now ? 'is-past' : '', over === day ? 'is-over' : '', own.length ? '' : 'is-empty'].filter(Boolean).join(' ')}
            onDragOver={(event) => { if (!drag) return; event.preventDefault(); setOver(day); }} onDrop={(event) => { event.preventDefault(); if (drag && drag.day !== day) actions.change(drag, { day }); end(); }}>
            <h2><span>{dayName(day)}{day === now ? ' · today' : ''}</span>{own.length ? <span className="prep-mono">{own.length}</span> : null}</h2>
            {own.map((card) => <Card key={card.id} card={card} grab={() => setDrag(card)} end={end} {...actions} />)}
          </section>
        );
      })}
    </div>
  );
}

function Card({ card, grab, end, busy, change, remove, write }: { card: PlanCard; grab: () => void; end: () => void } & Actions) {
  const text = card.writing ? <span>{card.text}</span> : card.piece ? <Link to={pieceHref(card)} draggable={false}>{card.text}</Link> : <span>{card.text}</span>;
  return (
    <article className={`plan-card is-${lookOf(card)}`} data-testid="plan-card" draggable={!card.writing} onDragStart={(event) => { event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', card.text); grab(); }} onDragEnd={end}>
      <p className="plan-tag">{tagOf(card)}</p>
      <p className="plan-text">{text}</p>
      <p className="prep-mono">{card.detail}</p>
      {card.warnings ? <p className="prep-mono is-flag">{plural(card.warnings, 'thing')} to check</p> : null}
      {card.writing ? <p className="prep-mono" role="status"><span className="prep-pulse" aria-hidden="true" /> Being written…</p> : null}
      {card.problem ? <p className="prep-mono is-over">{card.problem}</p> : null}
      {card.news ? <div className="plan-news"><p>New since you drafted it: {card.news.text}</p><Link className="prep-link prep-mono" to={`/sources/${encodeURIComponent(card.news.source_id)}`}>Open its source</Link></div> : null}
      {card.writing ? null : (
        <div className="plan-tools">
          {card.status === 'idea' ? <button type="button" className="prep-textlink" disabled={busy} onClick={() => write(card)}>{card.problem ? 'Try again' : 'Draft it'}</button> : (
            <select className="plan-select" aria-label={`Status of ${card.text.slice(0, 40)}`} value={card.status} onChange={(event) => change(card, { status: event.target.value })}>{statusLabels(card.format, card.unfinished).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select>
          )}
          {/* The column says which day it is; this only moves it. */}
          <DaySelect day={null} pick={(day) => change(card, { day })} empty="Move" none="No day" label={`Move ${card.text.slice(0, 40)}`} />
          <button type="button" className="plan-drop" aria-label={`Take ${card.text.slice(0, 40)} off the plan`} title={card.piece ? 'Take it off the plan. It stays in Saved work.' : 'Delete this idea'} onClick={() => remove(card)}>×</button>
        </div>
      )}
    </article>
  );
}

function Loose({ title, cards, empty, busy, change, remove, write }: { title: string; cards: PlanCard[]; empty: string } & Actions) {
  const [all, setAll] = useState(false);
  const shown = all ? cards : cards.slice(0, 4);
  return (
    <section data-testid={/^Ideas/.test(title) ? 'plan-ideas' : 'plan-drafts'}>
      <h2 className="prep-label">{title}</h2>
      {cards.length ? shown.map((card) => (
        <div key={card.id ?? card.piece} className="plan-idea">
          <p className="prep-read">{card.piece && !card.writing ? <Link to={pieceHref(card)}>{card.text}</Link> : card.text}</p>
          <p className="prep-mono">{card.status === 'idea' ? card.detail : [tagOf(card), card.detail, card.saved ? `saved ${savedOn(card.saved)}` : ''].filter(Boolean).join(' · ')}</p>
          {card.problem ? <p className="prep-mono is-over">{card.problem}</p> : null}
          {card.writing ? <p className="prep-mono" role="status"><span className="prep-pulse" aria-hidden="true" /> Being written…</p> : (
            <div className="prep-actions">
              {card.status === 'idea' ? <button type="button" className="prep-button is-plain" disabled={busy} onClick={() => write(card)}>{card.problem ? 'Try again' : 'Draft it'}</button> : null}
              <DaySelect day={null} pick={(day) => change(card, { day })} empty="Pick a day" short label={`Day for ${card.text.slice(0, 40)}`} />
              <button type="button" className="prep-textlink" onClick={() => remove(card)}>{card.status === 'idea' ? 'Delete' : 'Not now'}</button>
            </div>
          )}
        </div>
      )) : <p className="prep-note">{empty}</p>}
      {cards.length > shown.length ? <button type="button" className="prep-textlink prep-more" onClick={() => setAll(true)}>Show {cards.length - shown.length} more</button> : null}
    </section>
  );
}

type Topic = { key: string; title: string; note: string; own?: boolean };
type Edit = Partial<BatchRow> & { day?: string };

/** The next weekdays nothing is to be posted on yet: today as well, in the morning. */
function freeDays(cards: PlanCard[], now: string, count: number) {
  const taken = new Set(cards.filter((card) => POSTS.includes(card.format)).map((card) => card.day));
  const free: string[] = [];
  for (let day = new Date().getHours() < 12 ? now : addDays(now, 1); free.length < count; day = addDays(day, 1)) if (isWeekday(day) && !taken.has(day)) free.push(day);
  return free;
}

/** Five drafts over coffee: pick the topics, change the plan where it does not fit, and have them written. */
function Batch({ setup, job, running, busy, done, now, seen, start }: { setup: Setup; job: Job | null; running: boolean; busy: boolean; done: string; now: string; seen: PlanView; start: (body: Record<string, unknown>) => void }) {
  const kept = useMemo(keptSettings, []);
  const suggested = useQuery<{ topics: Suggestion[]; batch: BatchRow[] }>('/prep/suggest', [done]);
  // Where the free days are does not depend on the week that is open.
  const ahead = useQuery<PlanView>(`/prep/plan?from=${now}&to=${addDays(now, 27)}`, [seen]);
  const [picked, setPicked] = useState<string[] | null>(null);
  const [own, setOwn] = useState<Topic[]>([]);
  const [text, setText] = useState('');
  const [edits, setEdits] = useState<Record<string, Edit>>({});
  const [audience, setAudience] = useState(kept.audience ?? '');
  // What was written is in the plan now, so the next batch starts from new topics.
  useEffect(() => { if (done) { setPicked(null); setOwn([]); setEdits({}); } }, [done]);
  const topics: Topic[] = [...(suggested.data?.topics ?? []).map((topic) => ({ key: topic.key, title: topic.title, note: [categoryLabel(topic.category), plural(topic.claims, 'claim'), `newest ${formatDate(topic.newest)}`].join(' · ') })), ...own];
  const first = topics.filter((topic) => !topic.own).slice(0, 5).map((topic) => topic.key);
  const chosen = (picked ?? first).filter((key) => topics.some((topic) => topic.key === key));
  const free = freeDays(ahead.data?.cards ?? [], now, 7);
  const batch = suggested.data?.batch ?? [];
  const rows = batch.length ? chosen.map((key, index) => ({ topic: topics.find((topic) => topic.key === key)!, day: free[index], ...batch[index % batch.length], ...edits[key] })) : [];
  const edit = (key: string, change: Edit) => setEdits((current) => ({ ...current, [key]: { ...current[key], ...change } }));
  const tick = (key: string) => setPicked(chosen.includes(key) ? chosen.filter((item) => item !== key) : [...chosen, key].slice(-7));
  const add = () => { const title = text.trim(); if (title.length < 3) return; const key = `own:${title}`; if (!own.some((topic) => topic.key === key)) setOwn([...own, { key, title, note: 'your own', own: true }]); setPicked([...chosen.filter((item) => item !== key), key].slice(-7)); setText(''); };
  const days = rows.map((row) => row.day).sort();
  const note = labelOf(setup.audiences, audience);
  return (
    <section id="batch" className="prep-box is-strong plan-batch" aria-labelledby="batch-title" data-testid="plan-batch">
      <div className="prep-headline"><h2 id="batch-title">Morning batch</h2>{days.length ? <span className="prep-mono">Fills {longDay(days[0])}{days.length > 1 ? ` – ${longDay(days.at(-1)!)}` : ''}</span> : null}</div>
      <p className="prep-note">Five drafts over coffee. Each lands on its day as a draft for you to edit; nothing posts on its own.</p>
      {done ? <p className="prep-note plan-done" role="status">{done}</p> : null}
      {suggested.error ? <p className="prep-alert" role="alert">The topics could not be loaded. <button type="button" className="prep-textlink" onClick={suggested.refetch}>Try again</button></p> : null}
      {running ? (
        <div className="prep-working"><span className="prep-pulse" aria-hidden="true" /><div role="status"><p className="prep-working-stage">{job?.stage || 'Starting'}…</p><p className="prep-mono">{job ? `${job.seconds} s · ` : ''}You can leave this page; each draft shows up on its day.</p></div></div>
      ) : <>
        <div className="plan-steps">
          <Step title="1 · Pick the topics">
            {topics.length ? topics.map((topic) => <label key={topic.key} className="prep-tick"><input type="checkbox" checked={chosen.includes(topic.key)} onChange={() => tick(topic.key)} /><span>{topic.title}<span className="prep-mono is-line">{topic.note}</span></span></label>) : <p className="prep-note">{suggested.data ? 'Nothing new to suggest. Type a question of your own.' : 'Looking for what is new…'}</p>}
            {picked && first.length ? <button type="button" className="prep-textlink prep-mono" onClick={() => { setPicked(null); setEdits({}); }}>Suggest five from what's new</button> : null}
            <div className="prep-ask"><input className="prep-input" aria-label="A question of your own" placeholder="Or a question of your own" maxLength={setup.limits.question} value={text} onChange={(event) => setText(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); add(); } }} /><button type="button" className="prep-button is-plain" disabled={text.trim().length < 3} onClick={add}>Add</button></div>
          </Step>
          <Step title="2 · The plan · change any of it">
            {rows.map(({ topic, day, format, tone }) => (
              <div key={topic.key} className="plan-row" data-testid="plan-row">
                <DaySelect day={day} pick={(value) => { if (value) edit(topic.key, { day: value }); }} empty="Pick a day" short label={`Day for ${topic.title}`} />
                <select className="prep-select" aria-label={`Format for ${topic.title}`} value={format} onChange={(event) => edit(topic.key, { format: event.target.value as Format })}>{POSTS.map((id) => <option key={id} value={id}>{SHORT_FORMAT[id]}</option>)}</select>
                <select className="prep-select" aria-label={`Tone for ${topic.title}`} value={tone} onChange={(event) => edit(topic.key, { tone: event.target.value as Tone })}>{setup.tones.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}</select>
                <p>{topic.title}</p>
              </div>
            ))}
            {rows.length ? <>
              <label className="plan-for prep-mono">For <select className="prep-select" value={audience} onChange={(event) => setAudience(event.target.value)}><option value="">anyone who follows crypto</option>{setup.audiences.map((item) => <option key={item.id} value={item.id}>{lowerFirst(item.label)}</option>)}</select></label>
              <p className="prep-mono">Four hook versions each, one of them drafted, with another opener and tone each day.</p>
            </> : <p className="prep-note">Tick a topic to plan it.</p>}
          </Step>
        </div>
        <div className="prep-actions plan-start">
          <button type="button" className="prep-button" disabled={!rows.length || busy} onClick={() => start({ rows: rows.map(({ topic, day, format, tone }) => ({ day, format, tone, question: topic.title, topic: topic.own ? null : topic.key })), audience: audience || null, audience_note: note && note === labelOf(setup.audiences, kept.audience) ? kept.audience_note : '' })}>3 · Write {plural(rows.length, 'draft')}</button>
          <span className="prep-mono">Takes a few minutes · runs in the background on {setup.models.write}</span>
        </div>
      </>}
    </section>
  );
}
const Step = ({ title, children }: { title: string; children: ReactNode }) => <div className="prep-stack"><h3 className="prep-label">{title}</h3>{children}</div>;
