/**
 * Takes stops of a trail into Prep (29 December 2026): the claims and outside
 * facts their answers rest on, each with what it was used for, and the story in
 * the order he went through it. Nothing is asked of an AI for that.
 */
import { ExploreError } from './explore-settings.js';
import { inSight, loadAnswer, loadTrail, type Stop, type StopAnswer, type Trail } from './explore-trail.js';
import type { Connection, OutsideFact } from './prep-evidence.js';
import { connectionsFrom, coverageFrom } from './prep-piece.js';
import { PREP_LIMITS } from './prep-settings.js';

const MOST = { claims: 32, perStop: 2, facts: 12 };
const lowerFirst = (text: string) => (/^\p{Lu}{2}/u.test(text) ? text : text.charAt(0).toLowerCase() + text.slice(1));

/** The stops of a trail as one goes along it: each question, then everything that came from it. */
export function inOrder(trail: Trail): Stop[] {
  const stops = inSight(trail);
  const below = (from: string | null): Stop[] => stops.filter((stop) => stop.from === from).flatMap((stop) => [stop, ...below(stop.id)]);
  return below(null);
}

/** What an answer rests on, the first cited first, each with the heading it stands under. */
function restsOn(answer: StopAnswer) {
  const uses = [
    ...answer.parts.flatMap((part) => part.lines.flatMap((line) => line.cites.flatMap((cite) => cite.ids.map((id) => ({ id, why: part.head }))))),
    ...(answer.table?.groups ?? []).flatMap((group) => group.rows.flatMap((row) => row.cells.flatMap((cell, column) => (cell?.cites ?? []).flatMap((cite) => cite.ids.map((id) => ({ id, why: `${row.name}: ${lowerFirst(answer.table!.columns[column])}` })))))),
  ];
  const seen = new Set<string>();
  return uses.flatMap(({ id, why }) => { const item = answer.items.find((candidate) => candidate.id === id); if (!item || seen.has(id)) return []; seen.add(id); return [{ item, why }]; });
}

/** What Prep starts from. `stops`: the ids he ticked, separated by commas; all he visited when none are given. */
export function forPrep(id: unknown, stops: unknown) {
  const trail = loadTrail(id);
  const wanted = new Set(String(stops ?? '').split(',').filter(Boolean));
  const visited = inOrder(trail).filter((stop) => stop.answered_at && (!wanted.size || wanted.has(stop.id)));
  if (!visited.length) throw new ExploreError('no_stops', 'Tick at least one question that has an answer.', 409);
  const answers = visited.flatMap((stop) => loadAnswer(trail.id, stop.id) ?? []).map(restsOn);
  // In turns, so that a long answer does not push out the others; the first two of each stop are ticked.
  const turns = Array.from({ length: Math.max(0, ...answers.map((uses) => uses.length)) }, (_, turn) => answers.flatMap((uses) => (uses[turn] ? [{ ...uses[turn], picked: turn < MOST.perStop }] : []))).flat();
  const claims = new Map<string, { ref: string; why: string; picked: boolean }>();
  const facts = new Map<string, OutsideFact>();
  for (const { item, why, picked } of turns) {
    if (item.kind === 'web') facts.set(item.fact.fact, { ...item.fact, picked: true });
    else { const before = claims.get(item.claim.ref); claims.set(item.claim.ref, { ref: item.claim.ref, why: before?.why ?? why, picked: picked || Boolean(before?.picked) }); }
  }
  const connections: Connection[] = connectionsFrom([...claims.values()].slice(0, MOST.claims));
  const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;
  return {
    question: visited[0].question, trail: { id: trail.id, name: trail.name, story: visited.slice(0, PREP_LIMITS.story).map((stop) => stop.line ?? stop.take ?? stop.question) },
    connections, outside: [...facts.values()].slice(0, MOST.facts),
    coverage: coverageFrom({ text: `From your trail "${trail.name}": ${plural(visited.length, 'stop')}, with the ${plural(connections.length, 'claim')} and ${plural(Math.min(facts.size, MOST.facts), 'fact')} from the web that ${visited.length === 1 ? 'its answer rests' : 'their answers rest'} on.`.replace(' and 0 facts from the web', '') }),
  };
}
