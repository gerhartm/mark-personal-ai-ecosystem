import { useState } from 'react';
import { answerText, citedIn, draftName, labelOf, lengthOf, lowerFirst, type Cited, type Draft, type Format } from '../lib/prep';
import { DayControl, usePlaces } from './PrepDay';
import { Card, ChangeBox, CopyButton, Deeper, FactCheck, MarkedText, PieceHead, Sources, toneChanges, type PieceProps } from './PrepParts';

type PostFormat = Exclude<Format, 'points' | 'blog'>;
/** What a draft can be turned into, by what it is now. */
const TURNS: Record<PostFormat, Array<{ format: Format; label: string }>> = {
  x: [{ format: 'thread', label: 'Make it a thread' }, { format: 'linkedin', label: 'Turn into LinkedIn' }],
  thread: [{ format: 'x', label: 'Cut to one X post' }, { format: 'linkedin', label: 'Turn into LinkedIn' }],
  linkedin: [{ format: 'x', label: 'Cut to one X post' }, { format: 'thread', label: 'Make it a thread' }],
};
const COUNT = ['', 'One', 'Two', 'Three', 'Four', 'Five'];
/** The button that goes on in a format with more room. */
const INSTEAD: Record<Format, string> = { x: 'Make an X post instead', thread: 'Make a thread instead', linkedin: 'Make a LinkedIn post instead', points: 'Make talking points instead', blog: 'Plan a blog post instead' };

/** The answer to Mark's question, the posts built on it, and harder questions to go on with. */
export function PrepDrafts(props: PieceProps) {
  const { piece, setup, job, failure, act, next, back } = props;
  const cited = citedIn(piece);
  const running = Boolean(job && job.status === 'running');
  const { settings, answer } = piece;
  const places = usePlaces(piece.id);
  const noun = piece.format === 'thread' ? 'thread' : 'post';
  const many = `${noun}${piece.drafts.length === 1 ? '' : 's'}`;
  const quick = [
    { label: 'Shorter', body: { note: `Make the ${many} shorter. Keep the first line and the strongest fact. Leave the answer as it is.` } }, ...toneChanges(setup, settings.tones),
    ...(piece.drafts.some((draft) => draft.openings) ? [{ label: 'Other first lines', body: { note: `Write three new openings for each ${noun}, unlike the ones there are. Keep everything else word for word.` } }] : []),
  ];
  return (
    <section className="prep" data-testid="prep-drafts">
      <PieceHead {...props} />
      <div className="prep-columns">
        <div className={`prep-main${running ? ' is-busy' : ''}`}>
          {answer ? (
            <section className="prep-answer" data-testid="prep-answer">
              <div className="prep-headline"><h2 className="prep-label">The answer</h2><CopyButton plain text={answerText(settings.question, answer)} label="Copy the answer" /></div>
              <p className="prep-answer-short"><MarkedText marked={answer.short} cited={cited} /></p>
              {answer.parts.length ? <dl className="prep-answer-parts">{answer.parts.map((part) => <div key={part.head}><dt>{part.head}</dt><dd><MarkedText marked={part.text} cited={cited} /></dd></div>)}</dl> : null}
              {answer.open ? <p className="prep-note prep-open"><b>Still open.</b> {answer.open} <button type="button" className="prep-textlink" disabled={running} onClick={back}>Look it up or add a source</button></p> : null}
            </section>
          ) : null}
          {/* What did not pass stands right above the posts, where it cannot be missed on a phone either. */}
          {piece.warnings.length ? <FactCheck piece={piece} cited={cited} /> : null}
          <div className="prep-headline prep-posts">
            <h2>{COUNT[piece.drafts.length] ?? piece.drafts.length} {many}{answer ? ' built on it' : ''}</h2>
            {piece.better ? <p className="prep-note" data-testid="prep-better">{piece.better.why.replace(/[.]$/, '')}. <button type="button" className="prep-textlink" disabled={running} onClick={() => next({ format: piece.better!.format })}>{INSTEAD[piece.better.format]}</button></p> : null}
          </div>
          {piece.drafts.map((draft) => <DraftCard key={draft.hook} draft={draft} cited={cited} running={running} places={places} {...props} />)}
          {piece.drafts.length < setup.limits.drafts ? <button type="button" className="prep-button is-plain prep-another" disabled={running} onClick={() => act('another', {})}>Write another {noun}</button> : null}
          <Deeper {...props} />
          <ChangeBox quick={quick} placeholder={answer ? 'e.g. say more about the regulators, or end on a question for their payments team' : 'e.g. end on a question for their payments team'} job={job} failure={failure} act={act} />
          {piece.hooks?.length ? <details className="prep-fixed"><summary>The hook versions this came with</summary><ul className="prep-list">{piece.hooks.map((hook) => <li key={hook.id}><MarkedText marked={hook} cited={cited} /></li>)}</ul></details> : null}
        </div>
        <aside className="prep-aside">
          <Sources cited={cited} />
          {piece.warnings.length ? null : <FactCheck piece={piece} cited={cited} />}
          {settings.tones.length ? (
            <Card title={`Tone, as marked in the ${many}`} id="prep-tones">
              {settings.tones.map((tone) => <p key={tone} className="prep-note"><span className={`prep-tone is-${tone}`}>{labelOf(setup.tones, tone)}</span> {setup.tones.find((item) => item.id === tone)?.how}</p>)}
            </Card>
          ) : null}
        </aside>
      </div>
    </section>
  );
}

function DraftCard({ draft, cited, running, places, piece, setup, act, saveText, swap }: PieceProps & { draft: Draft; cited: Cited[]; running: boolean; places: ReturnType<typeof usePlaces> }) {
  const [editing, setEditing] = useState<{ post: number; text: string } | null>(null);
  const [problem, setProblem] = useState('');
  const [saving, setSaving] = useState(false);
  const thread = piece.format === 'thread';
  const limit = piece.format === 'linkedin' ? setup.limits.linkedin : setup.limits.post;
  const count = (text: string) => { const length = lengthOf(piece.format, text); return <span className={length > limit ? 'is-over' : ''}>{length.toLocaleString('en-US')} / {limit.toLocaleString('en-US')}</span>; };
  const keep = async (step: () => Promise<void>) => {
    setSaving(true);
    setProblem('');
    try { await step(); setEditing(null); } catch (error) { setProblem(error instanceof Error ? error.message : 'It could not be saved.'); }
    setSaving(false);
  };
  const text = (index: number) => {
    const post = draft.posts[index];
    if (editing?.post === index) {
      return (
        <div className="prep-edit">
          <textarea autoFocus aria-label={thread ? `Post ${index + 1}` : 'Text of the post'} value={editing.text} rows={Math.max(5, Math.ceil(editing.text.length / 62) + editing.text.split('\n').length)} onChange={(event) => setEditing({ post: index, text: event.target.value })}
            onKeyDown={(event) => { if (event.key === 'Escape') setEditing(null); }} />
          <div className="prep-actions">
            <button type="button" className="prep-button" disabled={saving || !editing.text.trim()} onClick={() => void keep(() => saveText(draft.hook, editing.post, editing.text))}>{saving ? 'Saving…' : 'Save'}</button>
            <button type="button" className="prep-button is-plain" disabled={saving} onClick={() => { setEditing(null); setProblem(''); }}>Cancel</button>
            <span className="prep-mono">{count(editing.text)}</span>
          </div>
        </div>
      );
    }
    return <p className="prep-post"><MarkedText marked={post} cited={cited} bold={index === 0 ? draft.opener_end : 0} /></p>;
  };
  const edit = (index: number) => <button type="button" className="prep-button is-plain" disabled={running || saving} onClick={() => { setProblem(''); setEditing({ post: index, text: draft.posts[index].text }); }}>Edit</button>;
  const notes = draft.tones.filter((note) => note.how);
  return (
    <article className="prep-draft" id={`draft-${draft.hook}`} data-testid="prep-draft">
      <div className="prep-headline">
        <h3 className="prep-which">{piece.drafts.length > 1 || !draft.about ? <span className="prep-mono">{draftName(piece, draft.hook)}{draft.about ? ' · ' : ''}</span> : null}{draft.about}</h3>
        <p className="prep-mono">{draft.edited ? 'edited by you · ' : ''}{thread ? `${draft.posts.length} posts` : count(draft.posts[0].text)}</p>
      </div>
      {thread ? (
        <ol className="prep-thread">{draft.posts.map((post, index) => (
          <li key={index}>
            <div className="prep-headline"><span className="prep-mono">{index + 1} of {draft.posts.length} · {count(post.text)}</span>{editing?.post === index ? null : <span className="prep-actions"><CopyButton plain text={post.text} />{edit(index)}</span>}</div>
            {text(index)}
          </li>
        ))}</ol>
      ) : text(0)}
      {problem ? <p className="prep-alert" role="alert">{problem}</p> : null}
      {editing && !thread ? null : (
        <div className="prep-actions">
          <CopyButton text={draft.posts.map((post) => post.text).join('\n\n')} label={thread ? 'Copy the thread' : 'Copy'} />
          {thread ? null : edit(0)}
          {TURNS[piece.format as PostFormat].map((turn) => <button key={turn.format} type="button" className="prep-button is-plain" disabled={running} onClick={() => act('convert', { hook: draft.hook, format: turn.format })}>{turn.label}</button>)}
          <DayControl piece={piece.id} hook={draft.hook} format={piece.format} places={places} />
        </div>
      )}
      {draft.openings?.length && !editing ? (
        <div className="prep-openings" data-testid="prep-openings">
          <p className="prep-key">Or open with one of these</p>
          {draft.openings.map((line, index) => <button key={line.text} type="button" disabled={running || saving} onClick={() => void keep(() => swap(draft.hook, index))}><span>{line.text}</span><span className="prep-mono">Use it</span></button>)}
        </div>
      ) : null}
      {notes.length ? <div className="prep-notes">{notes.map((note) => <p key={note.tone}><b>{labelOf(setup.tones, note.tone)}:</b> {lowerFirst(note.how)}.</p>)}</div> : null}
    </article>
  );
}
