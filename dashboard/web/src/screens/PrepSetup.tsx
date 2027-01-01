import { useEffect, useId, useRef, useState, type Dispatch, type ReactNode, type SetStateAction } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ViewHead } from '../components/Desk';
import { api, useQuery } from '../lib/api';
import { formatDate, plural } from '../lib/desk';
import { mapHref } from '../lib/explore';
import { claimSource, COST, labelOf, planChanged, sameSubject, type Coverage, type Job, type Outside, type Preset, type Research, type Settings, type Setup, type Tone } from '../lib/prep';
import { startJob, useJob, type Kept } from './Prep';

const FORMAT_WRITES: Record<Settings['format'], string> = {
  x: 'Answer it and write two posts', thread: 'Answer it and write a thread', linkedin: 'Answer it and write two posts', points: 'Write the talking points', blog: 'Write the titles and the outline',
};
/** The shortest question worth looking through the research for by itself. */
const ENOUGH = 8;

/**
 * What happens when a field is left. A button that is pressed takes the focus
 * off the field first, and what changes on the page then could move that button
 * away under the pointer, so it waits until the button is let go and has done
 * its own work, and is not done at all when that was a link to another page.
 * `now` does what is still waiting, for a button that needs it done.
 */
function useLeaving(leave: () => void) {
  const latest = useRef(leave);
  latest.current = leave;
  const pressed = useRef(false);
  /** The page the field was left on, as long as that still has to be dealt with. */
  const due = useRef<string | null>(null);
  const now = () => { const page = due.current; due.current = null; if (page === window.location.href) latest.current(); };
  useEffect(() => {
    const down = () => { pressed.current = true; };
    const up = () => { pressed.current = false; window.setTimeout(now); };
    window.addEventListener('mousedown', down, true);
    window.addEventListener('mouseup', up, true);
    return () => { due.current = null; window.removeEventListener('mousedown', down, true); window.removeEventListener('mouseup', up, true); };
  // `now` only reads what the refs hold.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return { left: () => { due.current = window.location.href; if (!pressed.current) now(); }, now };
}

/**
 * Setting up a piece: the choices on the left, and on the right what the
 * research holds on the question. That starts by itself when Mark leaves the
 * question, so the claims are there by the time the choices are made.
 */
export function PrepSetup({ setup, refreshSetup, kept, setKept, failure, start }: {
  setup: Setup; refreshSetup: () => void; kept: Kept; setKept: Dispatch<SetStateAction<Kept>>; failure: string;
  start: (kind: string, body: Record<string, unknown>) => Promise<void>;
}) {
  const { settings } = kept;
  const [params, setParams] = useSearchParams();
  const [looking, setLooking] = useState<{ id: string; question: string; more: boolean } | null>(null);
  const [lookError, setLookError] = useState('');
  const [searching, setSearching] = useState<string | null>(null);
  const [webError, setWebError] = useState('');
  /** Write was pressed while the claims were still being looked for; it goes on once they are there. */
  const [waiting, setWaiting] = useState(false);
  const [sending, setSending] = useState(false);
  const set = (change: Partial<Settings>) => setKept((current) => ({ ...current, settings: { ...current.settings, ...change } }));
  const question = settings.question.trim();
  const found = kept.found && kept.found.question === question ? kept.found.research : null;
  const latest = useRef(kept);
  latest.current = kept;
  /** The question being sent off to look for: pressing Write takes the focus off the question and starts that first. */
  const pending = useRef<string | null>(null);

  const look = async (for_: string, topic: string | null, more = false) => {
    setLookError('');
    if (!more) pending.current = for_;
    try {
      const { format, audience, audience_note, goal } = latest.current.settings;
      const exclude = more ? (latest.current.found?.research.connections ?? []).map((item) => item.ref) : [];
      const job = await startJob('connections', { settings: { question: for_, topic, format, audience, audience_note, goal, tones: [] }, exclude });
      // Another question, or a trail that was taken back, may have come in between.
      if (more || pending.current === for_) setLooking({ id: job.id, question: for_, more });
    } catch (error) { setLookError(error instanceof Error ? error.message : 'That did not work. Try again.'); setWaiting(false); }
    if (pending.current === for_) pending.current = null;
  };
  const write = async (state: Kept) => {
    const research = state.found && state.found.question === state.settings.question.trim() ? state.found.research : null;
    setSending(true);
    await start('write', { settings: state.settings, connections: research?.connections ?? [], coverage: research?.coverage ?? null, outside: state.outside });
    setSending(false);
  };
  const lookJob = useJob(looking?.id ?? null, (job) => {
    const asked = looking!;
    setLooking(null);
    if (job.status === 'failed') { setLookError(job.error?.message ?? 'That did not work. Try again.'); setWaiting(false); return; }
    const research = job.result as Research;
    const before = latest.current;
    const next: Kept = asked.more && before.found?.question === asked.question
      ? { ...before, found: { question: asked.question, research: { ...before.found.research, connections: [...before.found.research.connections, ...research.connections.filter((item) => !before.found!.research.connections.some((there) => there.ref === item.ref))] } } }
      : { ...before, found: { question: asked.question, research } };
    setKept(next);
    if (asked.more && !research.connections.length) setLookError('Nothing else in your research connects with this question.');
    if (waiting) { setWaiting(false); if (next.found?.question === next.settings.question.trim()) void write(next); }
  });
  const webJob = useJob(searching, (job) => {
    setSearching(null);
    if (job.status === 'failed') { setWebError(job.error?.message ?? 'That did not work. Try again.'); return; }
    const facts = (job.result as { facts: Outside[] }).facts;
    if (!facts.length) { setWebError('Nothing certain turned up. Try again with other words in the question, or add a source.'); return; }
    setKept((current) => ({ ...current, outside: [...current.outside, ...facts.filter((fact) => !current.outside.some((there) => there.fact === fact.fact))] }));
  });

  const ask = (text: string, topic: string | null) => {
    const clean = text.trim();
    // Outside facts belong to the question they were looked up for, and so does the trail it came from.
    setKept((current) => ({ ...current, settings: { ...current.settings, question: text, topic, trail: undefined }, left: undefined, outside: current.found?.question === clean ? current.outside : [] }));
    if (clean.length >= 3) void look(clean, topic);
  };
  // "Prep from this" on a topic page: its title is the question, and its claims are looked at first.
  const arrived = params.get('topic');
  const from = params.get('from');
  useEffect(() => {
    if (!arrived) return;
    setParams({}, { replace: true });
    if (kept.found?.question === arrived.trim()) set({ question: arrived.trim(), topic: from }); else ask(arrived, from);
    // Once, for the link that was followed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [arrived]);

  // "Write from this trail": what its answers rest on is there already, so nothing has to be looked for.
  const trailId = params.get('trail');
  const [fetching, setFetching] = useState(false);
  useEffect(() => {
    if (!trailId) return;
    const format = setup.formats.find((item) => item.id === params.get('format'))?.id;
    const stops = params.get('stops') ?? '';
    setParams({}, { replace: true });
    setFetching(true);
    setLookError('');
    api<{ question: string; trail: NonNullable<Settings['trail']>; connections: Research['connections']; outside: Outside[]; coverage: Coverage }>(`/explore/trails/${encodeURIComponent(trailId)}/prep?stops=${encodeURIComponent(stops)}`)
      .then(({ question: asked, trail, connections, outside, coverage }) => setKept((current) => ({
        settings: { ...current.settings, question: asked, topic: null, trail, ...(format ? { format } : {}) }, asked, outside, found: { question: asked.trim(), research: { coverage, connections, model: '' } },
      })))
      .catch((error) => setLookError(error instanceof Error ? error.message : 'That did not work. Try again.'))
      .finally(() => setFetching(false));
    // Once, for the link that was followed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trailId]);

  const leaveQuestion = () => {
    if (question.length < ENOUGH || pending.current === question) return;
    const { trail } = settings;
    // The same question in other words keeps the trail and its claims. One about something else is answered from its own.
    const away = trail && !sameSubject(question, [kept.asked, trail.name, ...trail.story].join(' '));
    if (!away && (found || looking?.question === question)) return;
    setKept((current) => ({
      ...current, outside: [], left: away ? { trail, asked: current.asked, found: current.found, outside: current.outside } : undefined,
      ...(away ? { found: null, settings: { ...current.settings, trail: undefined } } : {}),
    }));
    void look(question, settings.topic);
  };
  const leaving = useLeaving(leaveQuestion);
  const takeBack = ({ trail, asked, found: claims, outside }: NonNullable<Kept['left']>) => {
    pending.current = null;
    setLooking(null);
    setLookError('');
    setWaiting(false);
    // The question he keeps the trail for counts as one it is about from now on.
    setKept((current) => ({ ...current, settings: { ...current.settings, trail }, asked: `${asked ?? ''} ${question}`, outside, left: undefined, found: claims && { ...claims, question } }));
  };
  const submit = () => {
    if (question.length < 3 || waiting || sending) return;
    leaving.now();
    if (pending.current === question || (looking && !looking.more && looking.question === question)) { setWaiting(true); return; }
    void write(kept);
  };

  const { tones, clash } = setup;
  const pickTone = (id: Tone) => set({
    tones: settings.tones.includes(id) ? settings.tones.filter((tone) => tone !== id) : [...settings.tones.filter((tone) => tone !== clash[id]), id].slice(-setup.limits.tones),
  });
  const format = setup.formats.find((item) => item.id === settings.format)!;
  const blog = settings.format === 'blog';
  const others = (setup.topics ?? []).filter((topic) => topic.title !== question);
  const busy = waiting || sending;

  return (
    <section className="prep" data-testid="prep-setup">
      <ViewHead title="Prep" actions={<span className="prep-actions"><Link className="prep-link prep-mono" to="/saved">Saved work</Link><Link className="prep-button is-plain" to="/prep/plan#ideas">Pick ideas for the week</Link></span>}>Ask a question. Prep answers it from your research and turns the answer into posts, talking points or a blog post.</ViewHead>
      <div className="prep-columns">
        <form className="prep-form" onSubmit={(event) => { event.preventDefault(); submit(); }}>
          <Presets setup={setup} refresh={refreshSetup} apply={(preset) => set(preset.settings)} />
          <Field early label="What are you making?">
            <Choices list={setup.formats} on={(id) => id === settings.format} pick={(id) => set({ format: id as Settings['format'] })} />
            <p className="prep-mono">{format.note}</p>
          </Field>

          <div className="prep-field is-early">
            <label htmlFor="prep-question" className="prep-label">Question or topic</label>
            <textarea id="prep-question" className="prep-question" rows={2} maxLength={setup.limits.question} value={settings.question} placeholder="e.g. What does a market that never closes mean for stablecoin payments?"
              // Claims that came from a trail stay when the question is only put in other words.
              onChange={(event) => { const { value } = event.target; setKept((current) => ({ ...current, settings: { ...current.settings, question: value, topic: null }, found: current.settings.trail && current.found ? { ...current.found, question: value.trim() } : current.found })); }} onBlur={leaving.left}
              onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); event.currentTarget.blur(); } }} />
            {fetching ? <p className="prep-mono" role="status"><span className="prep-pulse" aria-hidden="true" /> Taking your trail along…</p> : null}
            {settings.trail ? (
              <div className="prep-box is-good" data-testid="prep-trail">
                <h2 className="prep-label">From your trail <Link className="prep-link" to={mapHref(settings.trail.id)}>{settings.trail.name}</Link></h2>
                <ol className="prep-list is-numbered">{settings.trail.story.map((step) => <li key={step}>{step}</li>)}</ol>
                <p className="prep-note">{blog ? 'The outline follows these steps.' : settings.format === 'points' ? 'The points follow these steps.' : 'The answer holds all of it, and each post takes the step or two it needs.'} <button type="button" className="prep-textlink" onClick={() => set({ trail: undefined })}>Leave the steps out</button></p>
              </div>
            ) : null}
            {kept.left ? <p className="prep-note" role="status" data-testid="prep-left">This question is about something else, so your trail “{kept.left.trail.name}” stayed out of it. <button type="button" className="prep-textlink" onClick={() => takeBack(kept.left!)}>Take it back</button></p> : null}
            {others.length && !settings.trail ? <div className="prep-mono prep-starts">Or start from a topic:{others.map((topic) => <button key={topic.key} type="button" className="prep-textlink" onClick={() => ask(topic.title, topic.key)}>{topic.title}</button>)}</div> : null}
          </div>

          <Field label="Who is it for?">
            <Choices list={setup.audiences} on={(id) => id === settings.audience} pick={(id) => set({ audience: id === settings.audience ? null : id })} />
            <input className="prep-input" aria-label="A specific audience" maxLength={setup.limits.note} value={settings.audience_note} onChange={(event) => set({ audience_note: event.target.value })}
              placeholder={settings.format !== 'points' ? 'Anyone in particular? e.g. partnership teams who know rails, not perps' : 'Who are you meeting? e.g. coffee with a partnerships lead at a payments company'} />
          </Field>

          <Field label="Tone · pick up to two · Spicy and Neutral, or Serious and Playful, don't mix">
            <Choices list={tones} on={(id) => settings.tones.includes(id as Tone)} pick={(id) => pickTone(id as Tone)} />
            {settings.tones.map((id, index) => <p key={id} className="prep-note"><b>{labelOf(tones, id)}</b> {tones.find((tone) => tone.id === id)?.how}{settings.tones.length > 1 ? <span className="prep-mono"> {index ? 'second: the texture' : 'first: the structure'}</span> : null}</p>)}
          </Field>

          <Field label="Goal">
            <Choices list={setup.goals} on={(id) => id === settings.goal} pick={(id) => set({ goal: id })} />
          </Field>

          {blog ? (
            <Field label="Length">
              <Choices list={setup.lengths} on={(id) => id === (settings.length ?? 'medium')} pick={(id) => set({ length: id })} />
            </Field>
          ) : null}

          <Field label="Your voice"><p className="prep-note">{setup.voice} <Link className="prep-link" to="/control-center?page=prep">Edit</Link></p></Field>

          {failure ? <p className="prep-alert" role="alert">{failure}</p> : null}
          <div className="prep-actions">
            <button type="submit" className="prep-button" disabled={question.length < 3 || busy}>{waiting ? 'Finding the claims first…' : sending ? 'Starting…' : FORMAT_WRITES[settings.format]}</button>
            <KeepIdea kept={kept} found={found} />
            <SavePreset settings={settings} saved={refreshSetup} />
            <span className="prep-mono">Runs on <Link className="prep-link" to="/control-center">{setup.models.write}</Link> · {format.takes}{blog ? '' : ` · ${COST.write}`}</span>
          </div>
        </form>

        <aside className="prep-aside">
          <Findings question={question} found={found} job={looking ? lookJob : null} looking={looking} error={lookError} stale={Boolean(kept.found && !found && question)}
            look={() => void look(question, settings.topic)} more={() => void look(question, settings.topic, true)}
            tick={(ref) => setKept((current) => ({ ...current, found: current.found && { ...current.found, research: { ...current.found.research, connections: current.found.research.connections.map((item) => (item.ref === ref ? { ...item, picked: !item.picked } : item)) } } }))}
            web={setup.web} webJob={searching ? webJob : null} searching={Boolean(searching)} webError={webError} outside={kept.outside}
            searchWeb={async (coverage) => {
              setWebError('');
              try { setSearching((await startJob('outside', { question, missing: coverage?.missing ?? '' })).id); } catch (error) { setWebError(error instanceof Error ? error.message : 'That did not work. Try again.'); }
            }}
            tickOutside={(fact) => setKept((current) => ({ ...current, outside: current.outside.map((item) => (item.fact === fact ? { ...item, picked: !item.picked } : item)) }))} />
        </aside>
      </div>
    </section>
  );
}

/** early: comes before what the research holds where the two columns do not fit side by side. */
function Field({ label, early = false, children }: { label: string; early?: boolean; children: ReactNode }) {
  const id = useId();
  return <div role="group" aria-labelledby={id} className={`prep-field${early ? ' is-early' : ''}`}><p id={id} className="prep-label">{label}</p>{children}</div>;
}
const Choices = ({ list, on, pick }: { list: ReadonlyArray<{ id: string; label: string }>; on: (id: string) => boolean; pick: (id: string) => void }) => (
  <div className="prep-choices">{list.map((item) => <button key={item.id} type="button" aria-pressed={on(item.id)} onClick={() => pick(item.id)}>{item.label}</button>)}</div>
);

/** The presets, each with a way to delete it. */
function Presets({ setup, refresh, apply }: { setup: Setup; refresh: () => void; apply: (preset: Preset) => void }) {
  const [error, setError] = useState('');
  if (!setup.presets.length) return null;
  const remove = async (preset: Preset) => {
    try { await api(`/prep/presets/${encodeURIComponent(preset.id)}`, { method: 'DELETE' }); setError(''); } catch (failure) { setError(failure instanceof Error ? failure.message : 'It could not be deleted.'); }
    refresh();
  };
  return (
    <div className="prep-field is-early" data-testid="prep-presets">
      <p className="prep-label">Your presets</p>
      <div className="prep-presets">{setup.presets.map((preset) => (
        <span key={preset.id}><button type="button" onClick={() => apply(preset)}>{preset.name}</button><button type="button" aria-label={`Delete the preset ${preset.name}`} onClick={() => void remove(preset)}>×</button></span>
      ))}</div>
      {error ? <p className="prep-alert" role="alert">{error}</p> : null}
    </div>
  );
}

/** Keeps the question with everything chosen and found for it, to write another day. */
function KeepIdea({ kept, found }: { kept: Kept; found: Research | null }) {
  const [state, setState] = useState<{ question: string; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const question = kept.settings.question.trim();
  const keep = async () => {
    setBusy(true);
    try {
      await api('/prep/plan/ideas', { method: 'POST', body: JSON.stringify({ settings: kept.settings, connections: found?.connections ?? [], coverage: found?.coverage ?? null, outside: kept.outside }) });
      planChanged();
      setState({ question, text: '' });
    } catch (error) { setState({ question, text: error instanceof Error ? error.message : 'It could not be kept.' }); }
    setBusy(false);
  };
  if (state && state.question === question && !state.text) return <span className="prep-mono" role="status">Kept under Ideas in <Link className="prep-link" to="/prep/plan">Drafts and planning</Link>.</span>;
  return <><button type="button" className="prep-button is-plain" disabled={question.length < 3 || busy} onClick={() => void keep()}>Keep it for later</button>{state?.text ? <span className="prep-problem" role="alert">{state.text}</span> : null}</>;
}

function SavePreset({ settings, saved }: { settings: Settings; saved: () => void }) {
  const [name, setName] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  useEffect(() => { if (!message) return; const timer = window.setTimeout(() => setMessage(''), 3_000); return () => window.clearTimeout(timer); }, [message]);
  const save = async () => {
    try {
      await api('/prep/presets', { method: 'POST', body: JSON.stringify({ name, settings }) });
      setName(null);
      setMessage('Saved. It is at the top of this page.');
      saved();
    } catch (failure) { setMessage(failure instanceof Error ? failure.message : 'It could not be saved.'); }
  };
  if (name === null) return <><button type="button" className="prep-button is-plain" onClick={() => { setName(''); setMessage(''); }}>Save these settings as a preset</button>{message ? <span className="prep-mono" role="status">{message}</span> : null}</>;
  return (
    <span className="prep-savepreset">
      <input autoFocus className="prep-input" aria-label="Name of the preset" placeholder="Name it, e.g. Payments, spicy" maxLength={40} value={name} onChange={(event) => setName(event.target.value)}
        onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); void save(); } if (event.key === 'Escape') setName(null); }} />
      <button type="button" className="prep-button is-plain" disabled={name.trim().length < 2} onClick={() => void save()}>Save</button>
      <button type="button" className="prep-textlink" onClick={() => setName(null)}>Cancel</button>
      {message ? <span className="prep-mono" role="alert">{message}</span> : null}
    </span>
  );
}

/** What the research holds on the question, what comes from outside it, and the claims to build on. */
function Findings({ question, found, job, looking, error, stale, look, more, tick, web, webJob, searching, webError, outside, searchWeb, tickOutside }: {
  question: string; found: Research | null; job: Job | null; looking: { question: string; more: boolean } | null; error: string; stale: boolean;
  look: () => void; more: () => void; tick: (ref: string) => void; web: boolean; webJob: Job | null; searching: boolean; webError: string; outside: Outside[];
  searchWeb: (coverage: Coverage | null) => void; tickOutside: (fact: string) => void;
}) {
  const first = Boolean(looking && !looking.more);
  const names = useQuery<Pick<Coverage, 'names' | 'text'>>(first ? `/prep/names?q=${encodeURIComponent(looking!.question)}` : null);
  const coverage = found?.coverage ?? null;
  const known = (coverage?.names ?? []).filter((item) => item.claims);
  if (!found && !first) {
    return (
      <div className="prep-empty" data-testid="prep-research-empty">
        {error ? <p className="prep-alert" role="alert">{error}</p> : <p>{question.length < 3 ? 'Write your question first. What your research has on it shows up here.' : stale ? 'You changed the question, so the claims have to be looked up again.' : 'Your research has not been looked through for this question yet.'}</p>}
        {question.length >= 3 ? <button type="button" className="prep-button is-plain" onClick={look}>Look through my research · {COST.look}</button> : null}
      </div>
    );
  }
  return <>
    <section className={`prep-box ${coverage?.missing ? 'is-warning' : ''}`} data-testid="prep-coverage" aria-busy={first}>
      <h2 className="prep-label">Coverage check</h2>
      {first ? <>
        <p className="prep-read">{names.data?.text || 'Looking through your research…'}</p>
        <p className="prep-mono" role="status"><span className="prep-pulse" aria-hidden="true" /> {job?.stage || 'Starting'}… {job ? `${job.seconds} s` : ''}</p>
      </> : <>
        {coverage?.text ? <p className="prep-read">{coverage.text}</p> : null}
        {known.length ? <p className="prep-mono">{known.map((item) => `${item.name} ${plural(item.claims, 'claim')}`).join(' · ')}</p> : null}
        <div className="prep-actions">
          {web ? <button type="button" className="prep-button is-plain" disabled={searching} title={`Searches the web for: ${coverage?.missing || question}`} onClick={() => searchWeb(coverage)}>{searching ? `Searching the web… ${webJob ? `${webJob.seconds} s` : ''}` : coverage?.missing ? 'Search the web' : 'Search the web for more'}</button> : null}
          <Link className="prep-button is-plain" to="/sources">Add a source</Link>
        </div>
        {web ? <p className="prep-mono">A search costs {COST.web}. What it finds is marked as coming from outside your research.</p> : null}
        {webError ? <p className="prep-alert" role="alert">{webError}</p> : null}
      </>}
    </section>

    {outside.length && !first ? (
      <section data-testid="prep-outside">
        <div className="prep-headline"><h2 className="prep-label">From outside your research</h2><span className="prep-mono">{outside.filter((fact) => fact.picked).length} of {outside.length} ticked</span></div>
        {outside.map((fact) => (
          <div key={fact.fact} className="prep-row">
            <input type="checkbox" aria-label={fact.fact} checked={fact.picked} onChange={() => tickOutside(fact.fact)} />
            <div><p className="prep-claim"><span className="prep-web">web</span> {fact.fact}</p>
              <p className="prep-mono">{fact.date ? `${formatDate(fact.date)} · ` : ''}<a className="prep-link" href={fact.url} target="_blank" rel="noreferrer">{fact.title}</a> · <AddSource url={fact.url} title={fact.title} /></p></div>
          </div>
        ))}
      </section>
    ) : null}

    {found ? (
      <section data-testid="prep-connections">
        <div className="prep-headline"><h2 className="prep-label">Connections from your research</h2>{found.connections.length ? <span className="prep-mono">{found.connections.filter((item) => item.picked).length} of {found.connections.length} ticked</span> : null}</div>
        {found.connections.length ? found.connections.map((item) => (
          <label key={item.ref} className="prep-row">
            <input type="checkbox" checked={item.picked} onChange={() => tick(item.ref)} />
            <span><span className="prep-claim">{item.text}</span><span className="prep-why">{item.why}</span>
              <span className="prep-mono is-line">{claimSource(item)} · <Link className="prep-link" to={`/sources/${encodeURIComponent(item.source_id)}`}>open</Link></span></span>
          </label>
        )) : <p className="prep-read">No claim connects with this question.</p>}
        {error ? <p className="prep-alert" role="alert">{error}</p> : null}
        <button type="button" className="prep-textlink prep-more" disabled={Boolean(looking)} onClick={more}>{looking?.more ? `Looking for more… ${job ? `${job.seconds} s` : ''}` : 'Find more connections'}</button>
      </section>
    ) : null}
  </>;
}

/** Adds the page an outside fact came from as a source; its claims follow in a few minutes. */
export function AddSource({ url, title }: { url: string; title: string }) {
  const [state, setState] = useState<'idle' | 'adding' | 'added'>('idle');
  const [problem, setProblem] = useState('');
  const add = async () => {
    setState('adding');
    setProblem('');
    try {
      await api('/ingestion', { method: 'POST', body: JSON.stringify({ kind: 'url', value: url, title: title.length > 1 ? title.slice(0, 190) : undefined }) });
      setState('added');
    } catch (error) { setState('idle'); setProblem(error instanceof Error ? error.message : 'It could not be added.'); }
  };
  if (state === 'added') return <span role="status">added; its claims follow in a few minutes</span>;
  return <><button type="button" className="prep-textlink" disabled={state === 'adding'} onClick={() => void add()}>{state === 'adding' ? 'adding…' : 'Add as a source'}</button>{problem ? <span role="alert" className="prep-problem"> {problem}</span> : null}</>;
}
