import { useEffect, useMemo, useState } from 'react';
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
/** What a card is called at the top: "Ready · X · Post 2", "Meeting · 10:00", "Outline · Blog". */
function tagOf(card: PlanCard) {
  const status = card.status === 'idea' ? 'Idea' : statusLabels(card.format, card.unfinished).find(([id]) => id === card.status)![1];
  if (card.format === 'points' && card.status !== 'idea') return ['Meeting', card.time ?? '', card.status === 'draft' ? '' : status].filter(Boolean).join(' · ');
  return [status, SHORT_FORMAT[card.format], card.name ?? ''].filter(Boolean).join(' · ');
}
const lookOf = (card: PlanCard) => (card.status === 'posted' ? 'posted' : card.status === 'idea' ? 'idea' : card.format === 'points' ? 'meeting' : card.format === 'blog' ? 'blog' : card.status);

type Actions = {
  busy: boolean;
  change: (card: PlanCard, body: Record<string, unknown>) => void;
  remove: (card: PlanCard) => void;
  write: (card: PlanCard) => void;
};

/**
 * Drafts and planning: what goes out on which day of a week, below it what is
 * written and has no day yet, and ideas for the days that are still free.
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
    if (finished.kind === 'batch') { const { written, failed } = finished.result as { written: number; failed: number }; setDone(`${plural(written, 'post')} written${failed ? `. ${plural(failed, 'post')} could not be written and ${failed === 1 ? 'waits on its day as an idea' : 'wait on their days as ideas'}` : written === 1 ? ' and put on its day' : ', each on its day'}.`); }
  });
  // Writing several says how far it is; each time it gets further there is another post to show.
  const stage = job?.stage;
  useEffect(() => { if (stage) plan.refetch(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [stage]);
  // Writing that was started elsewhere is followed until it is done.
  const elsewhere = !jobId && [...(plan.data?.cards ?? []), ...(plan.data?.loose ?? [])].some((card) => card.writing);
  useEffect(() => { if (!elsewhere) return; const timer = window.setInterval(plan.refetch, 4_000); return () => window.clearInterval(timer); }, [elsewhere, plan.refetch]);
  const loaded = Boolean(plan.data && setup.data);
  useEffect(() => { if (loaded && ['#ideas', '#batch'].includes(hash)) document.getElementById('ideas')?.scrollIntoView({ block: 'start' }); }, [loaded, hash]);

  if (plan.error && !plan.data) return <ErrorState error={plan.error} retry={plan.refetch} />;
  if (setup.error) return <ErrorState error={setup.error} retry={setup.refetch} />;
  if (!plan.data || !setup.data) return <LoadingRows rows={4} />;
  const { cards, loose, drafts, missed } = plan.data;

  /** Does one thing and shows the plan as it is then; says whether it went well. */
  const run = async (step: () => Promise<unknown>) => { setProblem(''); setDone(''); let fine = true; try { await step(); } catch (error) { fine = false; setProblem(error instanceof Error ? error.message : 'It could not be saved.'); } again(); return fine; };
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
        <div className="prep-actions"><Link className="prep-button is-plain" to="/prep">New draft</Link><a className="prep-button" href="#ideas">Pick ideas</a></div>
      </header>
      {problem ? <p className="prep-alert" role="alert">{problem}</p> : null}
      <Week days={days} now={now} cards={cards} {...actions} />
      <div className="plan-below">
        <Waiting cards={[...loose.filter((card) => card.status !== 'idea'), ...drafts]} change={actions.change} remove={actions.remove} />
        <Ideas setup={setup.data} kept={loose.filter((card) => card.status === 'idea')} job={job} running={Boolean(jobId) && (job ? job.kind === 'batch' : started !== 'idea')} busy={Boolean(jobId)} done={done} now={now} seen={plan.data} remove={actions.remove}
          start={(body) => run(async () => { setStarted('batch'); setJob((await startJob('batch', body)).id); })} />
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
          {card.status === 'idea' ? <button type="button" className="prep-textlink" disabled={busy} onClick={() => write(card)}>{card.problem ? 'Try again' : 'Write it'}</button> : (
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

/** What is written and still needs a day. */
function Waiting({ cards, change, remove }: { cards: PlanCard[] } & Pick<Actions, 'change' | 'remove'>) {
  const [all, setAll] = useState(false);
  const shown = all ? cards : cards.slice(0, 5);
  return (
    <section className="plan-waiting" aria-labelledby="waiting-title" data-testid="plan-drafts">
      <h2 id="waiting-title">Written, needs a day{cards.length ? <span className="prep-mono"> {cards.length}</span> : null}</h2>
      {cards.length ? shown.map((card) => (
        <div key={card.id ?? card.piece} className="plan-idea">
          <p className="prep-read">{card.writing ? card.text : <Link to={pieceHref(card)}>{card.text}</Link>}</p>
          <p className="prep-mono">{[tagOf(card), card.detail, card.saved ? `saved ${savedOn(card.saved)}` : ''].filter(Boolean).join(' · ')}</p>
          <div className="prep-actions">
            <DaySelect day={null} pick={(day) => change(card, { day })} empty="Pick a day" short label={`Day for ${card.text.slice(0, 40)}`} />
            <button type="button" className="prep-textlink" title="It stays in Saved work" onClick={() => remove(card)}>Not now</button>
          </div>
        </div>
      )) : <p className="prep-note">Nothing is waiting. What you write in Prep shows up here until you give it a day.</p>}
      {cards.length > shown.length ? <button type="button" className="prep-textlink prep-more" onClick={() => setAll(true)}>Show {cards.length - shown.length} more</button> : null}
    </section>
  );
}

/** One line of the ideas: a topic of the site, an idea Mark kept, or a question he typed. */
type Idea = { key: string; title: string; note: string; topic: string | null; card?: PlanCard; own?: boolean };
/** The form a ticked idea is to be written in, and its day when Mark picked one himself; the others get the free days in the order they stand in. */
type Form = { day: string | null; format: Format; tone: Tone | '' };
/** What Mark has ticked and passed on, kept for the day so that looking something up in between loses nothing. */
type Round = { date: string; shown: string[]; passed: string[]; own: string[]; ticked: Record<string, Form> };
const GOAL = 5;
const MOST = 7;
const ROUND = 'intel-desk:ideas';
const EMPTY = { shown: [], passed: [], own: [], ticked: {} };
function readRound(date: string): Round {
  try { const saved = JSON.parse(localStorage.getItem(ROUND) ?? 'null'); if (saved?.date === date) return { ...EMPTY, ...saved }; } catch { /* starts afresh */ }
  return { date, ...EMPTY };
}

/** The next weekdays nothing is to be posted on yet: today as well, in the morning. */
function freeDays(cards: PlanCard[], now: string, count: number) {
  const taken = new Set(cards.filter((card) => POSTS.includes(card.format)).map((card) => card.day));
  const free: string[] = [];
  for (let day = new Date().getHours() < 12 ? now : addDays(now, 1); free.length < count; day = addDays(day, 1)) if (isWeekday(day) && !taken.has(day)) free.push(day);
  return free;
}

/**
 * Ideas from the sources. Nothing here is written yet. Mark ticks what he likes,
 * has the others swapped for new ones until he has five, and has them written.
 */
function Ideas({ setup, kept, job, running, busy, done, now, seen, remove, start }: {
  setup: Setup; kept: PlanCard[]; job: Job | null; running: boolean; busy: boolean; done: string; now: string; seen: PlanView; remove: Actions['remove']; start: (body: Record<string, unknown>) => Promise<boolean>;
}) {
  const last = useMemo(keptSettings, []);
  const suggested = useQuery<{ topics: Suggestion[]; batch: BatchRow[] }>('/prep/suggest', [done]);
  // Where the free days are does not depend on the week that is open.
  const ahead = useQuery<PlanView>(`/prep/plan?from=${now}&to=${addDays(now, 27)}`, [seen]);
  const [round, setRound] = useState<Round>(() => readRound(now));
  const [text, setText] = useState('');
  const [audience, setAudience] = useState(last.audience ?? '');
  useEffect(() => { try { localStorage.setItem(ROUND, JSON.stringify(round)); } catch { /* the page still works for this visit */ } }, [round]);

  const topics = suggested.data?.topics ?? [];
  const batch = suggested.data?.batch ?? [];
  const { passed, own } = round;
  const isTicked = (key: string) => Boolean(round.ticked[key]);
  /** Five topics at a time: those that were shown stay where they are, and an empty place gets the next one down the list. */
  const shown = useMemo(() => {
    const there = round.shown.filter((key) => topics.some((topic) => topic.key === key)).slice(0, GOAL);
    const more = topics.filter((topic) => !there.includes(topic.key) && !passed.includes(topic.key)).map((topic) => topic.key);
    return [...there, ...more].slice(0, GOAL);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [round.shown, passed, suggested.data]);
  const ideas: Idea[] = [
    ...kept.filter((card) => !card.writing).map((card) => ({ key: `kept:${card.id}`, title: card.text, note: `You kept this · ${SHORT_FORMAT[card.format]}`, topic: null, card })),
    ...own.map((title) => ({ key: `own:${title}`, title, note: 'Your own question', topic: null, own: true })),
    ...shown.map((key) => { const topic = topics.find((item) => item.key === key)!; return { key, title: topic.title, note: [categoryLabel(topic.category), plural(topic.claims, 'claim'), `newest ${formatDate(topic.newest)}`].join(' · '), topic: key }; }),
  ];
  const picked = ideas.filter((idea) => isTicked(idea.key));
  const open = shown.filter((key) => !isTicked(key));
  const left = topics.filter((topic) => !shown.includes(topic.key) && !passed.includes(topic.key)).length;

  const days = useMemo(() => {
    const own = picked.flatMap((idea) => round.ticked[idea.key].day ?? []);
    const free = freeDays(ahead.data?.cards ?? [], now, MOST * 2).filter((day) => !own.includes(day));
    return Object.fromEntries(picked.map((idea) => [idea.key, round.ticked[idea.key].day ?? free.shift()!]));
  }, [picked.map((idea) => idea.key).join(), round.ticked, ahead.data, now]);

  /** A format and tone no other ticked idea has yet; they stay as they are while others come and go. */
  const formFor = (idea: Idea, ticked: Record<string, Form>): Form => {
    const forms = Object.values(ticked);
    const row = batch.find((item) => !forms.some((form) => form.format === item.format && form.tone === item.tone)) ?? batch[forms.length % Math.max(batch.length, 1)] ?? { format: 'x' as Format, tone: 'sharp' as Tone };
    return { day: null, format: idea.card?.format ?? row.format, tone: idea.card ? idea.card.tones?.[0] ?? '' : row.tone };
  };
  const tick = (idea: Idea) => setRound((current) => {
    const ticked = { ...current.ticked };
    if (ticked[idea.key]) delete ticked[idea.key]; else if (picked.length < MOST) ticked[idea.key] = formFor(idea, Object.fromEntries(picked.map((item) => [item.key, ticked[item.key]])));
    return { ...current, shown, ticked };
  });
  const change = (key: string, form: Partial<Form>) => setRound((current) => ({ ...current, ticked: { ...current.ticked, [key]: { ...current.ticked[key], ...form } } }));
  /** Swaps every topic that is not ticked for the next one down the list. When there is none left, the round starts from the top again. */
  const suggest = () => setRound((current) => {
    const gone = left ? [...passed, ...open] : [];
    const next = topics.filter((topic) => !shown.includes(topic.key) && !gone.includes(topic.key)).map((topic) => topic.key);
    return { ...current, passed: gone, shown: shown.map((key) => (isTicked(key) ? key : next.shift() ?? key)) };
  });
  const add = () => {
    const title = text.trim();
    if (title.length < 3) return;
    const key = `own:${title}`;
    setRound((current) => ({ ...current, shown, own: current.own.includes(title) ? current.own : [...current.own, title], ticked: picked.length < MOST ? { ...current.ticked, [key]: current.ticked[key] ?? formFor({ key, title, note: '', topic: null }, current.ticked) } : current.ticked }));
    setText('');
  };
  const drop = (idea: Idea) => {
    setRound((current) => { const ticked = { ...current.ticked }; delete ticked[idea.key]; return { ...current, ticked, own: current.own.filter((title) => `own:${title}` !== idea.key) }; });
    if (idea.card) remove(idea.card);
  };
  const note = labelOf(setup.audiences, audience);
  const write = async () => {
    const started = await start({
      rows: picked.map((idea) => ({ ...round.ticked[idea.key], day: days[idea.key], ...(idea.card ? { idea: idea.card.id } : { question: idea.title, topic: idea.topic }) })),
      audience: audience || null, audience_note: note && note === labelOf(setup.audiences, last.audience) ? last.audience_note : '',
    });
    // They are in the plan from here on, each on its day, so the next round starts from new topics.
    if (started) setRound({ date: now, ...EMPTY });
  };
  const ready = picked.length >= GOAL;
  return (
    <section id="ideas" className={`prep-box is-strong plan-ideas${ready ? ' is-ready' : ''}`} aria-labelledby="ideas-title" data-testid="plan-ideas">
      <div className="prep-headline"><h2 id="ideas-title">Ideas from your sources</h2>{running ? null : <span className="prep-mono plan-count" role="status">{picked.length > GOAL ? `${picked.length} picked` : `${picked.length} of ${GOAL} picked`}</span>}</div>
      <p className="prep-note">Nothing here is written yet. Tick the ones you like and have others suggested until you have five. Then Prep writes them, one for each day.</p>
      {done ? <p className="prep-note plan-done" role="status">{done}</p> : null}
      {suggested.error ? <p className="prep-alert" role="alert">The ideas could not be loaded. <button type="button" className="prep-textlink" onClick={suggested.refetch}>Try again</button></p> : null}
      {running ? (
        <div className="prep-working"><span className="prep-pulse" aria-hidden="true" /><div role="status"><p className="prep-working-stage">{job?.stage || 'Starting'}…</p><p className="prep-mono">{job ? `${job.seconds} s · ` : ''}You can leave this page; each post shows up on its day.</p></div></div>
      ) : <>
        <ul className="plan-picks">
          {ideas.map((idea) => {
            const form = round.ticked[idea.key];
            const formats = idea.card && !POSTS.includes(idea.card.format) ? [idea.card.format, ...POSTS] : POSTS;
            // An idea kept with two tones, or none, is written like that unless another one is picked here.
            const own = idea.card?.tones ?? [];
            const toneName = (id: Tone) => (own.length > 1 && id === own[0] ? own.map((tone) => labelOf(setup.tones, tone)).join(' + ') : labelOf(setup.tones, id));
            return (
              <li key={idea.key} className={form ? 'is-picked' : ''} data-testid="plan-idea">
                <label className="prep-tick"><input type="checkbox" checked={Boolean(form)} disabled={!form && picked.length >= MOST} onChange={() => tick(idea)} /><span>{idea.title}<span className="prep-mono is-line">{idea.note}</span></span></label>
                {idea.card || idea.own ? <button type="button" className="plan-drop" aria-label={`Delete ${idea.title.slice(0, 40)}`} title="Delete this idea" onClick={() => drop(idea)}>×</button> : null}
                {idea.card?.problem ? <p className="prep-mono is-over">{idea.card.problem}</p> : null}
                {form ? (
                  <div className="plan-form" data-testid="plan-form">
                    <DaySelect day={days[idea.key]} pick={(day) => { if (day) change(idea.key, { day }); }} empty="Pick a day" short label={`Day for ${idea.title}`} />
                    <select className="prep-select" aria-label={`Format for ${idea.title}`} value={form.format} onChange={(event) => change(idea.key, { format: event.target.value as Format })}>{formats.map((id) => <option key={id} value={id}>{SHORT_FORMAT[id]}</option>)}</select>
                    <select className="prep-select" aria-label={`Tone for ${idea.title}`} value={form.tone} onChange={(event) => change(idea.key, { tone: event.target.value as Tone | '' })}>{idea.card && !own.length ? <option value="">No tone</option> : null}{setup.tones.map((item) => <option key={item.id} value={item.id}>{toneName(item.id)}</option>)}</select>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
        {!ideas.length ? <p className="prep-note">{suggested.data ? 'Nothing new to suggest. Type a question of your own.' : 'Looking for what is new…'}</p> : null}
        <div className="prep-actions">
          {open.length ? <button type="button" className="prep-button is-plain" onClick={suggest}>{left ? `Suggest ${open.length} other${open.length === 1 ? '' : 's'}` : 'Start again from the top'}</button> : null}
          {open.length && topics.length ? <span className="prep-mono">{left ? 'The ones you tick stay. The rest won\'t come back today.' : 'You have seen them all.'}</span> : null}
        </div>
        <div className="prep-ask"><input className="prep-input" aria-label="A question of your own" placeholder="Or add a question of your own" maxLength={setup.limits.question} value={text} onChange={(event) => setText(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); add(); } }} /><button type="button" className="prep-button is-plain" disabled={text.trim().length < 3} onClick={add}>Add</button></div>
        <div className="prep-actions plan-start">
          <button type="button" className="prep-button" disabled={!picked.length || busy} onClick={() => void write()}>{picked.length > 1 ? `Write these ${picked.length}` : picked.length ? 'Write this one' : 'Write them'}</button>
          <label className="plan-for prep-mono">for <select className="prep-select" value={audience} onChange={(event) => setAudience(event.target.value)}><option value="">anyone who follows crypto</option>{setup.audiences.map((item) => <option key={item.id} value={item.id}>{lowerFirst(item.label)}</option>)}</select></label>
          <span className="prep-mono">Takes a few minutes, in the background.</span>
        </div>
      </>}
    </section>
  );
}
