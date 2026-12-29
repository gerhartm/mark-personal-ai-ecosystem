import { useState, type ReactNode } from 'react';
import { asNotes, citedIn, labelOf, lowerFirst, type Marked } from '../lib/prep';
import { DayControl, usePlaces } from './PrepDay';
import { Card, ChangeBox, CopyButton, Deeper, FactCheck, MarkedText, PieceHead, Sources, toneChanges, type PieceProps } from './PrepParts';

const COUNT = ['No points', 'One point', 'Two points', 'Three points', 'Four points', 'Five points'];

/** Talking points for a meeting: to read, to practise with the answers hidden, to print or to copy as notes. */
export function PrepPoints(props: PieceProps) {
  const { piece, setup, job, failure, act } = props;
  const points = piece.points!;
  const cited = citedIn(piece);
  const [practice, setPractice] = useState(false);
  const [shown, setShown] = useState<string[]>([]);
  const running = Boolean(job && job.status === 'running');
  const places = usePlaces(piece.id);
  const text = (marked: Marked) => <MarkedText marked={marked} cited={cited} marks={false} />;
  /** An answer is hidden while practising, until it is asked for. */
  const answer = (key: string, name: string, children: ReactNode) => (practice && !shown.includes(key)
    ? <button type="button" className="prep-hidden" onClick={() => setShown((current) => [...current, key])}>Show {name}</button> : children);
  const quick = [
    { label: 'Shorter', body: { note: 'Make it shorter: about a third less to say, the strongest facts kept.' } }, ...toneChanges(setup, piece.settings.tones),
    ...(points.points.length < 5 ? [{ label: 'One more point', body: { note: 'Add one more point from the evidence that is not used yet.' } }] : []),
    { label: 'Tougher pushback', body: { note: 'Make the pushback tougher: the hardest things this person could answer, with answers that hold.' } },
  ];
  return (
    <section className="prep prep-points" data-testid="prep-points">
      <PieceHead {...props} title={<>Talking points: {lowerFirst(points.title)}</>} />
      <div className="prep-columns">
        <div className={`prep-main${running ? ' is-busy' : ''}`}>
          {piece.warnings.length ? <div className="prep-noprint"><FactCheck piece={piece} cited={cited} /></div> : null}
          <section className="prep-box is-strong"><h2 className="prep-label">Open with · 15 seconds</h2><p className="prep-say-open">{text(points.open)}</p></section>
          <section className="prep-stack">
            <h2 className="prep-label">{COUNT[points.points.length] ?? `${points.points.length} points`}</h2>
            {points.points.map((point, index) => (
              <article key={index} className="prep-point" data-testid="prep-point">
                <span className="prep-number">{index + 1}</span>
                <div className="prep-stack">
                  <p className="prep-say">{text(point.say)}</p>
                  {answer(`point-${index}`, 'what backs it up', <>
                    <p className="prep-key">Back it up</p><p className="prep-body">{text(point.back)}</p>
                    {point.why.text ? <><p className="prep-key">Why it matters to them</p><p className="prep-body">{text(point.why)}</p></> : null}
                  </>)}
                </div>
              </article>
            ))}
          </section>
          {points.pushback.length ? (
            <section data-testid="prep-pushback">
              <h2 className="prep-label">If they push back</h2>
              <div className="prep-answers"><p className="prep-key">They say</p><p className="prep-key">You say</p></div>
              {points.pushback.map((item, index) => <div key={index} className="prep-answers"><p className="prep-strong">“{item.they}”</p><div className="prep-body">{answer(`answer-${index}`, 'your answer', text(item.you))}</div></div>)}
            </section>
          ) : null}
          <div className="prep-actions prep-noprint">
            <button type="button" className="prep-button" aria-pressed={practice} onClick={() => { setPractice(!practice); setShown([]); }}>{practice ? 'Show everything' : 'Practice: hide the answers'}</button>
            <button type="button" className="prep-button is-plain" onClick={() => { setPractice(false); window.setTimeout(() => window.print(), 60); }}>Print as a card</button>
            <CopyButton plain text={asNotes(points)} label="Copy as notes" />
            <DayControl piece={piece.id} format="points" places={places} />
          </div>
          <Deeper {...props} />
          <ChangeBox quick={quick} placeholder="e.g. they run compliance, so lead with the bank's checks" job={job} failure={failure} act={act} />
        </div>
        <aside className="prep-aside">
          {points.ask.length ? <Card title="Ask them"><ol className="prep-list is-numbered">{points.ask.map((item, index) => <li key={index}>{text(item)}</li>)}</ol></Card> : null}
          <Card title="Close with"><p className="prep-body">{text(points.close)}</p></Card>
          {points.line ? <Card title="In one line"><p className="prep-oneline">{points.line}</p></Card> : null}
          {points.careful.length ? <Card title="Be careful with" kind="warning">{points.careful.map((item, index) => <p key={index} className="prep-note">{text(item)}</p>)}</Card> : null}
          {points.tones.some((note) => note.how) ? <div className="prep-noprint"><Card title="How the tone shows up">{points.tones.filter((note) => note.how).map((note) => <p key={note.tone} className="prep-note"><b>{labelOf(setup.tones, note.tone)}:</b> {lowerFirst(note.how)}.</p>)}</Card></div> : null}
          <Sources cited={cited} />
          {piece.warnings.length ? null : <div className="prep-noprint"><FactCheck piece={piece} cited={cited} /></div>}
        </aside>
      </div>
    </section>
  );
}
