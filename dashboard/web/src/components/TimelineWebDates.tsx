import { formatDate, plural } from '../lib/desk';

type Dated = { date: string; precision: string } | null;
type Group = 'about' | 'undated' | 'rough';
export type WebStatus = {
  /** Events the web has not been searched for: with about a day, without a date, with a month or less, and those only Mark's own notes tell of. */
  left: Record<Group | 'own', number>;
  cost: number;
  auto: { on: boolean; at: string } | null;
  model: string | null;
};
export type Looked = { id: string; title: string; from: Dated; to: Dated; page?: { url: string; title: string }; why?: string };

export const dollars = (value: number) => (value < 0.01 ? 'less than a cent' : value < 1 ? `${Math.round(value * 100)} cents` : `$${value.toFixed(2)}`);
const GROUPS: Array<{ group: Group; says: (count: number) => string; ask: (count: number) => string }> = [
  { group: 'about', says: (count) => `${plural(count, 'event')} ${count === 1 ? 'has' : 'have'} only an approximate day (~).`, ask: (count) => plural(count, 'approximate day') },
  { group: 'undated', says: (count) => `${plural(count, 'event')} ${count === 1 ? 'has' : 'have'} no date, so ${count === 1 ? 'it is' : 'they are'} not on the Timeline.`, ask: (count) => plural(count, 'event without a date', 'events without a date') },
  { group: 'rough', says: (count) => `${plural(count, 'event')} ${count === 1 ? 'has' : 'have'} only a month, quarter or year.`, ask: (count) => plural(count, 'event with only a month, quarter or year', 'events with only a month, quarter or year') },
];
const when = (value: Dated) => (value ? `${value.precision === 'about' ? 'about ' : ''}${value.precision === 'quarter' ? `${value.date.slice(5)} ${value.date.slice(0, 4)}` : formatDate(value.date)}` : 'no date');
const host = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return 'the page'; } };

/** Which events can be looked up on the web, what that costs, and whether new ones are looked up automatically. */
export function TimelineWebDates({ web, busy, sending, confirm, setConfirm, send }: {
  web: WebStatus; busy: boolean; sending: boolean; confirm: Group | null; setConfirm: (group: Group | null) => void; send: (path: string, body: unknown) => void;
}) {
  const rows = GROUPS.filter(({ group }) => web.left[group]);
  const small = 'font-mono text-[11px] leading-relaxed';
  const link = 'cursor-pointer text-[var(--accent-text)] underline underline-offset-2 disabled:opacity-50';
  if (!rows.length && !web.auto) return null;
  return <div className="mt-4 rounded-[5px] border border-[var(--line)] px-3.5 py-3" data-testid="timeline-web">
    <p className="text-[13px] text-foreground">Exact days from the web</p>
    <p className="mt-1 max-w-[68ch] text-[12.5px] leading-relaxed text-muted-foreground">The AI knows no dates of recent events. It can search the web for the day of an event, and link the page that shows it. What only your own notes tell of is never searched for{web.left.own ? ` (${web.left.own} now)` : ''}.</p>
    {rows.length ? <ul className="mt-2 space-y-1.5 text-[12.5px] text-muted-foreground">{rows.map(({ group, says, ask }) => <li key={group} className="flex flex-wrap items-baseline gap-x-3 gap-y-1" data-testid={`timeline-web-${group}`}>
      {confirm === group ? <>
        <span>Search the web for {ask(web.left[group])}? That should cost about {dollars(web.left[group] * web.cost)} and take a while in the background.</span>
        <button type="button" className={`${small} text-[var(--accent-text)]`} disabled={sending} onClick={() => send('read', { mode: 'web', group })}>Confirm</button>
        <button type="button" className={`${small} text-dim`} onClick={() => setConfirm(null)}>Cancel</button>
      </> : <>
        <span>{says(web.left[group])}</span>
        <button type="button" className={`${link} ${small}`} disabled={busy || sending || !web.model} onClick={() => setConfirm(group)}>Look {web.left[group] === 1 ? 'it' : 'them'} up</button>
      </>}
    </li>)}</ul> : null}
    {!web.model ? <p className={`mt-2 ${small} text-[var(--accent-text)]`}>This needs the OpenAI key on the server.</p>
      : web.auto ? <p className={`mt-2 ${small} text-dim`} data-testid="timeline-web-auto">{web.auto.on ? `Events from new sources are looked up automatically, for about ${dollars(web.cost)} each.` : 'Events from new sources are not looked up automatically.'} <button type="button" className={link} disabled={sending} onClick={() => send('web', { on: !web.auto!.on })}>{web.auto.on ? 'Turn off' : 'Turn on'}</button></p>
      : null}
  </div>;
}

/** What the last search of the web changed, and what it found nothing for. */
export function TimelineWebResult({ looked }: { looked: Looked[] }) {
  const found = looked.filter((event) => event.page);
  const none = looked.filter((event) => !event.page);
  const box = 'mt-2 rounded-[5px] border border-[var(--line)] px-3.5 py-2.5';
  return <>
    {found.length ? <details className={box} data-testid="timeline-web-found">
      <summary className="cursor-pointer text-[12.5px] text-foreground">Found on the web in the last run ({found.length})</summary>
      <p className="mt-2 text-[12.5px] text-muted-foreground">If a page is about something else, open the event on the Timeline and choose That page is wrong.</p>
      <ul className="mt-1.5 space-y-1.5 text-[12.5px] text-muted-foreground">{found.map((event) => <li key={event.id}><span className="text-foreground">{event.title}</span>: {when(event.to)}{event.from && when(event.from) !== when(event.to) ? `, was ${when(event.from)}` : ''} · <a className="text-[var(--accent-text)] underline-offset-2 hover:underline" href={event.page!.url} title={event.page!.title} target="_blank" rel="noreferrer noopener">{host(event.page!.url)} ↗</a></li>)}</ul>
    </details> : null}
    {none.length ? <details className={box} data-testid="timeline-web-none">
      <summary className="cursor-pointer text-[12.5px] text-foreground">Searched for without a certain day ({none.length})</summary>
      <ul className="mt-2 space-y-1.5 text-[12.5px] text-muted-foreground">{none.map((event) => <li key={event.id}>{event.title}: {event.to ? `still ${when(event.to)}` : 'no date'}</li>)}</ul>
    </details> : null}
  </>;
}
