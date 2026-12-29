import { useState } from 'react';
import { citedIn, labelOf, lengthOf, lowerFirst, type Cited, type Draft, type Format } from '../lib/prep';
import { DayControl, usePlaces } from './PrepDay';
import { Card, ChangeBox, CopyButton, FactCheck, MarkedText, PieceHead, Sources, toneChanges, type PieceProps } from './PrepParts';

type PostFormat = Exclude<Format, 'points' | 'blog'>;
/** What a draft can be turned into, by what it is now. */
const TURNS: Record<PostFormat, Array<{ format: Format; label: string }>> = {
  x: [{ format: 'thread', label: 'Make it a thread' }, { format: 'linkedin', label: 'Turn into LinkedIn' }],
  thread: [{ format: 'x', label: 'Cut to one X post' }, { format: 'linkedin', label: 'Turn into LinkedIn' }],
  linkedin: [{ format: 'x', label: 'Cut to one X post' }, { format: 'thread', label: 'Make it a thread' }],
};

/** The hook versions and the test drafts of a post, with where everything in them comes from. */
export function PrepDrafts(props: PieceProps) {
  const { piece, setup, job, failure, act, saveText } = props;
  const cited = citedIn(piece);
  const running = Boolean(job && job.status === 'running');
  const { settings } = piece;
  const several = piece.drafts.length > 1;
  const places = usePlaces(piece.id);
  const testOf = (hook: string) => setup.hooks.find((item) => item.id === hook)?.test ?? '';
  // The next openers of the bank, for "Two other openers"; those that are only true sometimes are Mark's to tick.
  // A single draft may be the one that takes the second opener, so it gets two to choose from.
  const bank = setup.openers.filter((opener) => !opener.when_true).map((opener) => opener.id);
  const last = Math.max(-1, ...settings.openers.map((opener) => bank.indexOf(opener)));
  const next = [...bank.slice(last + 1), ...bank.slice(0, last + 1)].filter((opener) => !settings.openers.includes(opener)).slice(0, several ? settings.openers.length || 2 : 2);
  const openers = !settings.openers.length ? 'With an opener' : several && next.length > 1 ? 'Two other openers' : 'Another opener';
  const quick = [
    { label: 'Shorter', body: { note: 'Make it shorter. Keep the hook and the strongest fact.' } }, ...toneChanges(setup, settings.tones),
    ...(piece.could_name ? [{ label: `Name ${piece.could_name}`, body: { note: `Name ${piece.could_name} where the evidence supports it, and cite it.` } }] : []),
    { label: openers, body: { openers: next } },
  ];
  return (
    <section className="prep" data-testid="prep-drafts">
      <PieceHead {...props} />
      <div className="prep-columns">
        <div className={`prep-main${running ? ' is-busy' : ''}`}>
          {piece.hooks.length ? (
            <section className="prep-box prep-versions" data-testid="prep-hooks">
              <div className="prep-headline"><h2 className="prep-label">Hook versions{several ? ' · four, the strongest two drafted' : ''}</h2>{piece.harder ? <span className="prep-mono">Made harder: {piece.harder}</span> : null}</div>
              {setup.hooks.map((hook, index) => {
                const version = piece.hooks.find((item) => item.id === hook.id);
                if (!version) return null;
                const drafted = piece.drafts.some((draft) => draft.hook === hook.id);
                return (
                  <div key={hook.id} className={`prep-version${index > 1 ? ' is-strong' : ''}`}>
                    <span className="prep-number">{index + 1}</span>
                    <div><p className="prep-strong">{hook.label}</p><p className="prep-mono">{hook.about}</p></div>
                    <p className="prep-read"><MarkedText marked={version} cited={cited} /></p>
                    {drafted ? <a className="prep-tag" href={`#draft-${hook.id}`}>{several ? `Test ${hook.test}` : 'Drafted'}</a> : <button type="button" className="prep-textlink" disabled={running} onClick={() => act('hook', { hook: hook.id })}>Draft this</button>}
                  </div>
                );
              })}
            </section>
          ) : null}
          {/* What did not pass stands right above the drafts, where it cannot be missed on a phone either. */}
          {piece.warnings.length ? <FactCheck piece={piece} cited={cited} /> : null}
          {piece.drafts.map((draft) => <DraftCard key={draft.hook} draft={draft} title={several ? `Test ${testOf(draft.hook)}` : 'Draft'} cited={cited} running={running} places={places} {...{ piece, setup, act, saveText }} />)}
          <ChangeBox quick={quick} placeholder="e.g. end on a question for their payments team" job={job} failure={failure} act={act} />
        </div>
        <aside className="prep-aside">
          {several ? <Card title="How the test works"><p className="prep-note">Put A and B on different days, then compare replies and reach. Don't run the same opener twice in a row.</p></Card> : null}
          <Card title="Tone, as marked in the drafts" id="prep-tones">
            {settings.tones.map((tone) => <p key={tone} className="prep-note"><span className={`prep-tone is-${tone}`}>{labelOf(setup.tones, tone)}</span> {setup.tones.find((item) => item.id === tone)?.how}</p>)}
            {settings.openers.length ? <p className="prep-note"><span className="prep-opener">Bold</span> marks the opener.</p> : null}
            {piece.spicier ? (
              <div className="prep-spicier" data-testid="prep-spicier">
                <p className="prep-label">Spicier, aimed at what someone did</p>
                <p className="prep-read"><span className="prep-tone is-spicy">{piece.spicier.text}</span><MarkedText marked={{ text: '', cites: piece.spicier.cites.map((cite) => ({ ...cite, at: 0 })), marks: [] }} cited={cited} /></p>
                <div className="prep-actions">
                  {piece.format !== 'thread' ? <button type="button" className="prep-button is-plain" disabled={running} onClick={() => act('convert', { hook: piece.drafts[0].hook, format: 'thread', line: true })}>Use it in a thread</button> : null}
                  <CopyButton plain text={piece.spicier.text} />
                </div>
              </div>
            ) : null}
          </Card>
          <Sources cited={cited} />
          {piece.warnings.length ? null : <FactCheck piece={piece} cited={cited} />}
        </aside>
      </div>
    </section>
  );
}

function DraftCard({ draft, title, cited, running, places, piece, setup, act, saveText }: Pick<PieceProps, 'piece' | 'setup' | 'act' | 'saveText'> & { draft: Draft; title: string; cited: Cited[]; running: boolean; places: ReturnType<typeof usePlaces> }) {
  const [editing, setEditing] = useState<{ post: number; text: string } | null>(null);
  const [problem, setProblem] = useState('');
  const [saving, setSaving] = useState(false);
  const thread = piece.format === 'thread';
  const limit = piece.format === 'linkedin' ? setup.limits.linkedin : setup.limits.post;
  const count = (text: string) => { const length = lengthOf(piece.format, text); return <span className={length > limit ? 'is-over' : ''}>{length.toLocaleString('en-US')} / {limit.toLocaleString('en-US')}</span>; };
  const save = async () => {
    if (!editing) return;
    setSaving(true);
    setProblem('');
    try { await saveText(draft.hook, editing.post, editing.text); setEditing(null); } catch (error) { setProblem(error instanceof Error ? error.message : 'It could not be saved.'); }
    setSaving(false);
  };
  const text = (index: number) => {
    const post = draft.posts[index];
    if (editing?.post === index) {
      return (
        <div className="prep-edit">
          <textarea autoFocus aria-label={thread ? `Post ${index + 1}` : 'Text of the draft'} value={editing.text} rows={Math.max(5, Math.ceil(editing.text.length / 62) + editing.text.split('\n').length)} onChange={(event) => setEditing({ post: index, text: event.target.value })}
            onKeyDown={(event) => { if (event.key === 'Escape') setEditing(null); }} />
          <div className="prep-actions">
            <button type="button" className="prep-button" disabled={saving || !editing.text.trim()} onClick={() => void save()}>{saving ? 'Saving…' : 'Save'}</button>
            <button type="button" className="prep-button is-plain" disabled={saving} onClick={() => { setEditing(null); setProblem(''); }}>Cancel</button>
            <span className="prep-mono">{count(editing.text)}</span>
          </div>
          {problem ? <p className="prep-alert" role="alert">{problem}</p> : null}
        </div>
      );
    }
    return <p className="prep-post"><MarkedText marked={post} cited={cited} bold={index === 0 ? draft.opener_end : 0} /></p>;
  };
  const edit = (index: number) => <button type="button" className="prep-button is-plain" disabled={running || saving} onClick={() => { setProblem(''); setEditing({ post: index, text: draft.posts[index].text }); }}>Edit</button>;
  return (
    <article className="prep-draft" id={`draft-${draft.hook}`} data-testid="prep-draft">
      <div className="prep-headline">
        <p className="prep-mono prep-which"><b>{title}</b> · {setup.hooks.find((hook) => hook.id === draft.hook)?.short}{draft.opener ? ` · opener: ${labelOf(setup.openers, draft.opener)}` : ''}{draft.edited ? ' · edited by you' : ''}</p>
        <p className="prep-mono">{thread ? `${draft.posts.length} posts` : count(draft.posts[0].text)}</p>
      </div>
      {thread ? (
        <ol className="prep-thread">{draft.posts.map((post, index) => (
          <li key={index}>
            <div className="prep-headline"><span className="prep-mono">{index + 1} of {draft.posts.length} · {count(post.text)}</span>{editing?.post === index ? null : <span className="prep-actions"><CopyButton plain text={post.text} />{edit(index)}</span>}</div>
            {text(index)}
          </li>
        ))}</ol>
      ) : text(0)}
      {draft.pays_off || draft.tones.some((note) => note.how) ? (
        <div className="prep-notes">
          {draft.opener && draft.pays_off ? <p><b>Opener:</b> {lowerFirst(draft.pays_off)}.</p> : null}
          {draft.tones.filter((note) => note.how).map((note) => <p key={note.tone}><b>{labelOf(setup.tones, note.tone)}:</b> {lowerFirst(note.how)}.</p>)}
        </div>
      ) : null}
      {editing && !thread ? null : (
        <div className="prep-actions">
          <CopyButton text={draft.posts.map((post) => post.text).join('\n\n')} label={thread ? 'Copy the thread' : 'Copy'} />
          {thread ? null : edit(0)}
          {TURNS[piece.format as PostFormat].map((turn) => <button key={turn.format} type="button" className="prep-button is-plain" disabled={running} onClick={() => act('convert', { hook: draft.hook, format: turn.format })}>{turn.label}</button>)}
          <DayControl piece={piece.id} hook={draft.hook} format={piece.format} places={places} />
        </div>
      )}
    </article>
  );
}
