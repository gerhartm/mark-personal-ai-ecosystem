import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, useQuery } from '../lib/api';
import { keptSettings } from './Prep';
import { addDays, longDay, planChanged, planHref, today, type HookId, type Place, type PlanStatus } from '../lib/prep';

/** What an entry can be set to; talking points are held, not posted, and a blog post is an outline until all of it is written. */
export const statusLabels = (format: string, planned = false): Array<[PlanStatus, string]> => [
  ['draft', format === 'blog' && planned ? 'Outline' : 'Draft'], ['ready', 'Ready'], ['posted', format === 'points' ? 'Done' : 'Posted'],
];

/** Changes the plan. */
export async function changePlan(body: Record<string, unknown>) {
  await api('/prep/plan', { method: 'PUT', body: JSON.stringify(body) });
  planChanged();
}

/**
 * A day out of the next two weeks, or any other one. `empty` is what it says
 * while none is picked, and `none` what takes a day away again. `short`: the
 * dates alone, where there is little room.
 */
export function DaySelect({ day, pick, empty, none, label, disabled = false, short = false }: { day: string | null; pick: (day: string | null) => void; empty: string; none?: string; label: string; disabled?: boolean; short?: boolean }) {
  const [other, setOther] = useState(false);
  const start = today();
  const near = Array.from({ length: 14 }, (_, index) => addDays(start, index));
  if (other) {
    return (
      <input type="date" autoFocus className="prep-date" aria-label={label} defaultValue={day ?? start} disabled={disabled}
        onKeyDown={(event) => { if (event.key === 'Escape') setOther(false); if (event.key === 'Enter' && event.currentTarget.value) { setOther(false); pick(event.currentTarget.value); } }}
        onBlur={(event) => { setOther(false); if (event.currentTarget.value && event.currentTarget.value !== day) pick(event.currentTarget.value); }} />
    );
  }
  return (
    <select className="prep-select" aria-label={label} value={day ?? ''} disabled={disabled}
      onChange={(event) => { if (event.target.value === 'other') setOther(true); else pick(event.target.value === 'none' ? null : event.target.value); }}>
      {day ? null : <option value="" disabled hidden>{empty}</option>}
      {none ? <option value="none">{none}</option> : null}
      {day && !near.includes(day) ? <option value={day}>{longDay(day)}</option> : null}
      {near.map((item, index) => <option key={item} value={item}>{longDay(item)}{short ? '' : index === 0 ? ' · today' : index === 1 ? ' · tomorrow' : ''}</option>)}
      <option value="other">Another day…</option>
    </select>
  );
}

/** When a meeting starts. It is saved a moment after the last change, because a browser only leaves the field after its last part. */
function TimeInput({ time, save }: { time: string | null; save: (time: string) => void }) {
  const [value, setValue] = useState(time ?? '');
  useEffect(() => { setValue(time ?? ''); }, [time]);
  useEffect(() => {
    if (value === (time ?? '')) return;
    const timer = window.setTimeout(() => save(value), 900);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, time]);
  return <input type="time" className="prep-date" aria-label="Time of the meeting" value={value} onChange={(event) => setValue(event.target.value)} />;
}

/** Where the drafts of a piece stand in the plan. */
export function usePlaces(piece: string) {
  const places = useQuery<{ entries: Place[] }>(`/prep/plan?piece=${encodeURIComponent(piece)}`);
  return { entries: places.data?.entries ?? [], refetch: places.refetch };
}

/** Puts one draft, the talking points or a blog post on a day, and says how far along it is. */
export function DayControl({ piece, hook = null, format, places, unfinished = false }: { piece: string; hook?: HookId | null; format: string; places: ReturnType<typeof usePlaces>; unfinished?: boolean }) {
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const place = places.entries.find((entry) => entry.hook === hook && !entry.aside);
  const put = async (change: Record<string, unknown>) => {
    setBusy(true);
    setProblem('');
    try { await changePlan(place ? { id: place.id, ...change } : { piece, hook, ...change }); places.refetch(); } catch (error) { setProblem(error instanceof Error ? error.message : 'It could not be saved.'); }
    setBusy(false);
  };
  const meeting = format === 'points';
  return (
    <span className="prep-day" data-testid="prep-day">
      <DaySelect day={place?.day ?? null} pick={(day) => void put({ day })} empty={meeting ? 'Save it for a meeting' : 'Put it on a day'} none="No day" label={meeting ? 'Day of the meeting' : 'Day in the plan'} disabled={busy} />
      {place?.day ? <>
        {meeting ? <TimeInput time={place.time} save={(time) => void put({ time })} /> : null}
        <select className="prep-select" aria-label="Status in the plan" value={place.status} disabled={busy} onChange={(event) => void put({ status: event.target.value })}>
          {statusLabels(format, unfinished).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
        <Link className="prep-link prep-mono" to={planHref(place.day)}>See the week</Link>
      </> : null}
      {problem ? <span className="prep-problem" role="alert">{problem}</span> : null}
    </span>
  );
}

/** Keeps a topic as something to write about, with the choices made last in Prep. */
export function KeepTopic({ title, topic, className }: { title: string; topic: string; className: string }) {
  const [state, setState] = useState<'' | 'keeping' | 'kept' | 'failed'>('');
  const keep = async () => {
    setState('keeping');
    try {
      const { format, ...choices } = keptSettings();
      await api('/prep/plan/ideas', { method: 'POST', body: JSON.stringify({ settings: { ...choices, format: format === 'points' ? 'x' : format, question: title, topic, harder: '' } }) });
      planChanged();
      setState('kept');
    } catch { setState('failed'); }
  };
  if (state === 'kept') return <span className="font-mono text-[11.5px] text-muted-foreground" role="status">Kept in <Link className="text-[var(--accent-text)]" to="/prep/plan">Drafts and planning</Link></span>;
  return <button type="button" className={className} disabled={state === 'keeping'} onClick={() => void keep()}>{state === 'failed' ? 'Could not keep it. Try again' : 'Keep as an idea'}</button>;
}
