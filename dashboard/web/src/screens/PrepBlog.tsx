import { useEffect, useRef, useState, type DragEvent } from 'react';
import { useQuery } from '../lib/api';
import { plural } from '../lib/desk';
import { citedIn, claimSource, labelOf, lowerFirst, wordsIn, type Blog, type BlogSection, type Cited, type Piece } from '../lib/prep';
import { DayControl, usePlaces } from './PrepDay';
import { Card, ChangeBox, CopyButton, Deeper, Fixed, MarkedText, PieceHead, Sources, type PieceProps } from './PrepParts';

type Change = Record<string, unknown>;
type Props = PieceProps & { latest: boolean; arrange: (change: Change) => Promise<void>; saveSection: (section: string, text: string) => Promise<void> };

/** A list with one of its rows moved to another place. */
function moveTo<T extends { id: string }>(list: T[], id: string, to: number) {
  const row = list.find((item) => item.id === id);
  if (!row) return list;
  const rest = list.filter((item) => item !== row);
  return [...rest.slice(0, to), row, ...rest.slice(to)];
}

/** A blog post: three titles to pick from, the outline, and the sections as they are written. */
export function PrepBlog(props: Props) {
  const { piece, setup, job, failure, act, latest, arrange, saveSection } = props;
  /** What was just changed here, shown until the site has answered. */
  const [ahead, setAhead] = useState<Blog | null>(null);
  const [problem, setProblem] = useState('');
  useEffect(() => { setAhead(null); }, [piece]);
  const blog = ahead ?? piece.blog!;
  const cited = citedIn({ ...piece, blog });
  const places = usePlaces(piece.id);
  const running = Boolean(job && job.status === 'running');
  const written = blog.sections.filter((section) => section.body);
  const left = blog.sections.filter((section) => !section.body);
  const words = written.reduce((sum, section) => sum + wordsIn(section.body!.text), 0);
  const planned = blog.sections.reduce((sum, section) => sum + section.words, 0);
  const place = (section: BlogSection) => blog.sections.indexOf(section) + 1;
  const change = async (body: Change, now?: Blog) => {
    setProblem('');
    if (now) setAhead(now);
    try { await arrange(body); } catch (error) { setAhead(null); setProblem(error instanceof Error ? error.message : 'It could not be saved.'); }
  };
  const write = (sections: string[] | 'rest', note = '') => act('sections', sections === 'rest' ? { rest: true } : { sections, ...(note ? { note } : {}) });
  const length = setup.lengths.find((item) => item.id === piece.settings.length)?.label;
  return (
    <section className="prep prep-blog" data-testid="prep-blog">
      <PieceHead {...props} title={blog.title} also={length ? [length] : []} />
      {latest ? null : <p className="prep-note prep-older">This is an earlier version, to read. Pick the newest revision above to go on writing.</p>}
      <div className="prep-columns">
        <div className={`prep-main${running ? ' is-busy' : ''}`}>
          <Titles key={blog.title} blog={blog} setup={setup} locked={!latest} pick={(title) => void change({ title }, { ...blog, title })} />
          {piece.warnings.length ? <Card id="prep-check" title="Check before you use it" kind="warning"><ul className="prep-list">{piece.warnings.map((warning) => <li key={warning}>{warning}</li>)}</ul></Card> : null}
          <Argument key={blog.argument} text={blog.argument} locked={!latest || running} save={(argument) => void change({ argument }, { ...blog, argument })} />
          <Outline blog={blog} cited={cited} locked={!latest || running} words={words} planned={planned} change={change} />
          {problem ? <p className="prep-alert" role="alert">{problem}</p> : null}
          {latest ? (
            <div className="prep-next" data-testid="prep-next">
              {running ? <p className="prep-mono" role="status"><span className="prep-pulse" aria-hidden="true" /> {job!.stage || 'Starting'}… {job!.seconds} s</p>
                : left.length ? <>
                  <button type="button" className="prep-button" onClick={() => write([left[0].id])}>Write section {place(left[0])}</button>
                  {left.length > 1 ? <button type="button" className="prep-button is-plain" onClick={() => write('rest')}>{written.length ? 'Write the rest' : `Write all ${left.length} sections`}</button> : null}
                  <span className="prep-mono">{written.length ? `${plural(left.length, 'section')} to go` : 'Change the outline first if you want to: the sections are written from it.'}</span>
                </> : <p className="prep-mono">All {blog.sections.length} sections are written: {words.toLocaleString('en-US')} words.</p>}
            </div>
          ) : null}
          {failure && !running ? <p className="prep-alert" role="alert">{failure}</p> : null}
          {written.length ? blog.sections.map((section) => (section.body
            ? <Section key={section.id} section={section} number={place(section)} cited={cited} setup={setup} locked={!latest || running} rewrite={(note) => write([section.id], note)} save={(text) => saveSection(section.id, text)} />
            : <div key={section.id} id={`section-${section.id}`} className="prep-unwritten"><p className="prep-note"><b>Section {place(section)}</b> · {section.title}</p>{latest ? <button type="button" className="prep-textlink" disabled={running} onClick={() => write([section.id])}>Write it</button> : null}</div>)) : null}
          {latest ? <Deeper {...props} /> : null}
          {latest ? (
            <ChangeBox kind="outline" label="Ask for a change to the outline" placeholder="e.g. open on the cost, and drop the section on history" job={null} failure="" busy={running} act={act} quick={[
              { label: 'Another argument', body: { note: 'Argue something else that also answers the question: the next strongest reading of the evidence. Change the titles and the sections to fit it.' } },
              { label: 'Another opening', body: { note: 'Give it another opening section: another scene, figure or choice to start on. Keep the other sections.' } },
              { label: 'Fewer sections', body: { note: 'One section fewer: join the two that belong together most, or drop the one the story needs least.' } },
              { label: 'Tougher objection', body: { note: 'Make the section with the objection tougher: the strongest case against the argument that the evidence allows.' } },
              { label: 'Other titles', body: { note: 'Three other titles. Leave the outline as it is.' } },
            ]} />
          ) : null}
        </div>
        <aside className="prep-aside">
          {blog.checks.length ? (
            <Card title="Before you publish" kind="warning" id="prep-publish">
              {blog.checks.map((check, index) => (
                <label key={check.text} className="prep-tick"><input type="checkbox" checked={check.done} disabled={!latest} onChange={() => void change({ check: { index, done: !check.done } }, { ...blog, checks: blog.checks.map((item) => (item === check ? { ...item, done: !item.done } : item)) })} /><span>{check.text}</span></label>
              ))}
            </Card>
          ) : null}
          {blog.add.length && latest ? <Additions blog={blog} piece={piece} disabled={running} use={(id, section) => void change({ use: { id, section } }, { ...blog, add: blog.add.filter((item) => item.id !== id), sections: blog.sections.map((item) => (item.id === section ? { ...item, ids: [...new Set([...item.ids, id])] } : item)) })} /> : null}
          <Done piece={piece} blog={blog} written={written.length} left={left.length} places={places} />
          <Sources cited={cited} />
          {piece.settings.tones.length ? <Card title="Tone, as marked in the text">{piece.settings.tones.map((tone) => <p key={tone} className="prep-note"><span className={`prep-tone is-${tone}`}>{labelOf(setup.tones, tone)}</span> {setup.tones.find((item) => item.id === tone)?.how}</p>)}</Card> : null}
          <Checked piece={piece} written={written} />
        </aside>
      </div>
    </section>
  );
}

function Titles({ blog, setup, locked, pick }: { blog: Blog; setup: Props['setup']; locked: boolean; pick: (title: string) => void }) {
  const own = !blog.titles.some((title) => title.text === blog.title);
  const [text, setText] = useState(own ? blog.title : '');
  const save = () => { if (text.trim().length > 2 && text.trim() !== blog.title) pick(text.trim()); };
  return (
    <fieldset className="prep-titles" disabled={locked} data-testid="prep-titles">
      <legend className="prep-label">Pick a title</legend>
      {blog.titles.map((title) => {
        const chosen = title.text === blog.title;
        return (
          <label key={title.id} className={chosen ? 'is-chosen' : ''}>
            <input type="radio" name="prep-title" checked={chosen} onChange={() => pick(title.text)} />
            <span><span className="prep-title">{title.text}</span><span className="prep-mono">{labelOf(setup.titles, title.id)}{chosen ? ' · chosen' : ''}</span></span>
          </label>
        );
      })}
      <div className={`prep-own${own ? ' is-chosen' : ''}`}>
        <input type="radio" name="prep-title" aria-label="Your own title" checked={own} disabled={!own && text.trim().length < 3} onChange={save} />
        <input className="prep-input" aria-label="Your own title" placeholder="Or write your own" maxLength={120} value={text} onChange={(event) => setText(event.target.value)} onBlur={save} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); save(); } }} />
      </div>
    </fieldset>
  );
}

/** What the whole post argues. The sections are written to move it along, so changing it here steers everything written from now on. */
function Argument({ text, locked, save }: { text: string; locked: boolean; save: (argument: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  if (!text && draft === null) return null;
  return (
    <section className="prep-argument" data-testid="prep-argument">
      <div className="prep-headline"><h2 className="prep-label">What it argues</h2>{locked || draft !== null ? null : <button type="button" className="prep-textlink" onClick={() => setDraft(text)}>Edit</button>}</div>
      {draft === null ? <p className="prep-body">{text}</p> : (
        <form className="prep-stack" onSubmit={(event) => { event.preventDefault(); if (draft.trim().length > 9) { setDraft(null); if (draft.trim() !== text) save(draft.trim()); } }}>
          <textarea autoFocus className="prep-input" aria-label="What the post argues" rows={3} maxLength={400} value={draft} onChange={(event) => setDraft(event.target.value)} onKeyDown={(event) => { if (event.key === 'Escape') setDraft(null); }} />
          <div className="prep-actions"><button type="submit" className="prep-button" disabled={draft.trim().length < 10}>Save</button><button type="button" className="prep-button is-plain" onClick={() => setDraft(null)}>Cancel</button></div>
        </form>
      )}
    </section>
  );
}

/** The sections in their order. They are moved by dragging their number, or with the arrows where dragging does not work. */
function Outline({ blog, cited, locked, words, planned, change }: { blog: Blog; cited: Cited[]; locked: boolean; words: number; planned: number; change: (body: Change, now?: Blog) => Promise<void> }) {
  const { sections } = blog;
  const written = sections.filter((section) => section.body).length;
  const [open, setOpen] = useState<string | null>(null);
  const [drag, setDrag] = useState<string | null>(null);
  /** Between which rows the dragged one would land. */
  const [drop, setDrop] = useState<number | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  const move = (id: string, to: number) => { const next = moveTo(sections, id, to); if (next.some((section, index) => section !== sections[index])) void change({ order: next.map((section) => section.id) }, { ...blog, sections: next }); };
  const over = (event: DragEvent<HTMLLIElement>, index: number) => {
    if (!drag) return;
    event.preventDefault();
    const box = event.currentTarget.getBoundingClientRect();
    setDrop(event.clientY > box.top + box.height / 2 ? index + 1 : index);
  };
  const end = () => { setDrag(null); setDrop(null); };
  const land = (event: DragEvent) => {
    event.preventDefault();
    if (drag && drop !== null) { const from = sections.findIndex((section) => section.id === drag); move(drag, drop > from ? drop - 1 : drop); }
    end();
  };
  const remove = (section: BlogSection) => {
    // A written section goes with its text, so it is asked for once more.
    if (section.body && asking !== section.id) { setAsking(section.id); return; }
    setAsking(null);
    void change({ remove: section.id }, { ...blog, sections: sections.filter((item) => item !== section) });
  };
  return (
    <section data-testid="prep-outline">
      <div className="prep-headline"><h2 className="prep-label">Outline · {plural(sections.length, 'section')}{locked ? null : <span className="prep-dragging"> · drag a number to reorder</span>}</h2><span className="prep-mono">{written} of {sections.length} written · {words.toLocaleString('en-US')} of about {planned.toLocaleString('en-US')} words</span></div>
      <ol className="prep-outline" onDrop={land} onDragOver={(event) => { if (drag) event.preventDefault(); }}>
        {sections.map((section, index) => (
          <li key={section.id} data-testid="prep-outline-row" className={[drag === section.id ? 'is-dragged' : '', drop === index ? 'is-before' : '', drop === sections.length && index === sections.length - 1 ? 'is-after' : ''].filter(Boolean).join(' ') || undefined} onDragOver={(event) => over(event, index)}>
            <span className={`prep-number${section.body ? ' is-done' : ''}${locked ? '' : ' is-grip'}`} draggable={!locked} title={locked ? undefined : 'Drag to move this section'}
              onDragStart={(event) => { event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', section.title); const row = event.currentTarget.closest('li'); if (row) event.dataTransfer.setDragImage(row, 12, 12); setDrag(section.id); }} onDragEnd={end}>{index + 1}</span>
            {open === section.id
              ? <SectionForm section={section} cancel={() => setOpen(null)} save={(next) => { setOpen(null); void change({ section: { id: section.id, ...next } }, { ...blog, sections: sections.map((item) => (item === section ? { ...item, ...next } : item)) }); }} />
              : <div>
                <p className="prep-strong">{section.body ? <a className="prep-heading" href={`#section-${section.id}`}>{section.title}</a> : section.title}</p>
                {section.about ? <p className="prep-note">{section.about}</p> : null}
                <p className="prep-built">{section.ids.map((id) => { const source = cited.find((item) => item.id === id); return source ? <a key={id} href={`#source-${id}`} className={source.item.kind === 'web' ? 'prep-web' : 'prep-chip'} title={source.item.kind === 'web' ? source.item.fact.fact : source.item.claim.text}>{source.mark}</a> : null; })}{section.warnings.length ? <span className="prep-mono is-over">{plural(section.warnings.length, 'thing')} to check</span> : null}</p>
              </div>}
            <div className="prep-side">
              <span className={`prep-mono${section.body ? ' is-done' : ''}`}>{section.body ? 'Written' : `~${section.words} words`}</span>
              {locked || open === section.id ? null : asking === section.id ? <span className="prep-tools"><button type="button" className="prep-textlink" onClick={() => remove(section)}>Drop it with its text</button><button type="button" className="prep-textlink" onClick={() => setAsking(null)}>Keep</button></span> : (
                <span className="prep-tools">
                  <button type="button" aria-label={`Move ${section.title} up`} disabled={!index} onClick={() => move(section.id, index - 1)}>↑</button>
                  <button type="button" aria-label={`Move ${section.title} down`} disabled={index === sections.length - 1} onClick={() => move(section.id, index + 1)}>↓</button>
                  <button type="button" aria-label={`Change ${section.title}`} onClick={() => setOpen(section.id)}>Edit</button>
                  <button type="button" aria-label={`Drop ${section.title}`} disabled={sections.length < 2} onClick={() => remove(section)}>×</button>
                </span>
              )}
            </div>
          </li>
        ))}
      </ol>
      {locked ? null : open === 'new'
        ? <SectionForm cancel={() => setOpen(null)} save={(next) => { setOpen(null); void change({ insert: { ...next } }); }} />
        : <button type="button" className="prep-textlink prep-more" onClick={() => setOpen('new')}>Add a section</button>}
    </section>
  );
}

/** The heading of a section, what it says, and how long it should be. */
function SectionForm({ section, save, cancel }: { section?: BlogSection; save: (next: { title: string; about: string; words: number }) => void; cancel: () => void }) {
  const [title, setTitle] = useState(section?.title ?? '');
  const [about, setAbout] = useState(section?.about ?? '');
  const [words, setWords] = useState(section?.words ?? 150);
  return (
    <form className="prep-stack prep-sectionform" onSubmit={(event) => { event.preventDefault(); if (title.trim().length > 1) save({ title: title.trim(), about: about.trim(), words }); }} onKeyDown={(event) => { if (event.key === 'Escape') cancel(); }}>
      <input autoFocus className="prep-input" aria-label="Heading" placeholder="Heading" maxLength={90} value={title} onChange={(event) => setTitle(event.target.value)} />
      <textarea className="prep-input" aria-label="What this section says" placeholder="What this section says, in a sentence" rows={2} maxLength={260} value={about} onChange={(event) => setAbout(event.target.value)} />
      <div className="prep-actions">
        <button type="submit" className="prep-button" disabled={title.trim().length < 2}>{section ? 'Save' : 'Add it'}</button>
        <button type="button" className="prep-button is-plain" onClick={cancel}>Cancel</button>
        {section ? <label className="prep-mono">about <input type="number" className="prep-words" aria-label="Words" min={60} max={500} step={10} value={words} onChange={(event) => setWords(Number(event.target.value))} /> words</label> : null}
      </div>
    </form>
  );
}

/** One written section, with what did not pass, how its tone shows up, and ways to change it. */
function Section({ section, number, cited, setup, locked, rewrite, save }: { section: BlogSection; number: number; cited: Cited[]; setup: Props['setup']; locked: boolean; rewrite: (note: string) => void; save: (text: string) => Promise<void> }) {
  const [text, setText] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [problem, setProblem] = useState('');
  const [saving, setSaving] = useState(false);
  const body = section.body!;
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { const area = box.current; if (area) { area.style.height = 'auto'; area.style.height = `${area.scrollHeight + 4}px`; } }, [text]);
  const keep = async () => {
    setSaving(true);
    setProblem('');
    try { await save(text!); setText(null); } catch (error) { setProblem(error instanceof Error ? error.message : 'It could not be saved.'); }
    setSaving(false);
  };
  const again = (words: string) => { setNote(null); rewrite(words); };
  return (
    <article className="prep-draft" id={`section-${section.id}`} data-testid="prep-section">
      <div className="prep-headline"><h2 className="prep-label prep-which">Section {number} · {section.title}</h2><p className="prep-mono">{section.edited ? 'edited by you · ' : ''}{wordsIn(text ?? body.text).toLocaleString('en-US')} words</p></div>
      {section.warnings.length ? <div className="prep-flag" data-testid="prep-section-check"><p className="prep-label">Check this first</p><ul className="prep-list">{section.warnings.map((warning) => <li key={warning}>{warning}</li>)}</ul></div> : null}
      {text === null ? <p className="prep-post">{<MarkedText marked={body} cited={cited} />}</p> : (
        <div className="prep-edit">
          <textarea ref={box} autoFocus aria-label={`Text of section ${number}`} value={text} onChange={(event) => setText(event.target.value)} onKeyDown={(event) => { if (event.key === 'Escape') setText(null); }} />
          <div className="prep-actions"><button type="button" className="prep-button" disabled={saving || !text.trim()} onClick={() => void keep()}>{saving ? 'Saving…' : 'Save'}</button><button type="button" className="prep-button is-plain" disabled={saving} onClick={() => { setText(null); setProblem(''); }}>Cancel</button></div>
          {problem ? <p className="prep-alert" role="alert">{problem}</p> : null}
        </div>
      )}
      {text === null && section.tones.some((tone) => tone.how) ? <div className="prep-notes">{section.tones.filter((tone) => tone.how).map((tone) => <p key={tone.tone}><b>{labelOf(setup.tones, tone.tone)}:</b> {lowerFirst(tone.how)}.</p>)}</div> : null}
      {text !== null || locked ? null : note === null ? (
        <div className="prep-actions">
          <button type="button" className="prep-button is-plain" onClick={() => setNote('')}>Rewrite this section</button>
          <button type="button" className="prep-button is-plain" onClick={() => { setProblem(''); setText(body.text); }}>Edit</button>
          <CopyButton plain text={body.text} />
        </div>
      ) : (
        <form className="prep-stack" onSubmit={(event) => { event.preventDefault(); again(note.trim()); }}>
          <div className="prep-ask">
            <input autoFocus className="prep-input" aria-label={`What should change in section ${number}`} maxLength={600} placeholder="What should change? Leave it empty for another version." value={note} onChange={(event) => setNote(event.target.value)} onKeyDown={(event) => { if (event.key === 'Escape') setNote(null); }} />
            <button type="submit" className="prep-button">Rewrite</button>
          </div>
          <div className="prep-quick">
            {[['Shorter', 'Make it about a third shorter. Keep the strongest fact.'], ['Plainer', 'Say it in plainer words, with shorter sentences. Keep every fact.'], ['More detail', 'Go deeper: how it works, step by step, with more of the evidence.']].map(([label, words]) => <button key={label} type="button" className="prep-button is-plain" onClick={() => again(words)}>{label}</button>)}
            <button type="button" className="prep-textlink" onClick={() => setNote(null)}>Cancel</button>
          </div>
        </form>
      )}
    </article>
  );
}

/** Claims no section uses yet, each with the section it would help. */
function Additions({ blog, piece, disabled, use }: { blog: Blog; piece: Piece; disabled: boolean; use: (id: string, section: string) => void }) {
  return (
    <Card title="Connections you could add" id="prep-additions">
      {blog.add.map(({ id, section, why }) => {
        const item = piece.pack.items.find((entry) => entry.id === id);
        const number = blog.sections.findIndex((entry) => entry.id === section) + 1;
        if (!item || !number) return null;
        return (
          <div key={id} className="prep-addition">
            <p className="prep-claim">{item.kind === 'claim' ? item.claim.text : <><span className="prep-web">web</span> {item.fact.fact}</>}</p>
            <p className="prep-why">{why}</p>
            <div className="prep-actions"><button type="button" className="prep-button is-plain" disabled={disabled} onClick={() => use(id, section)}>Add to section {number}</button><span className="prep-mono">{item.kind === 'claim' ? claimSource(item.claim) : 'from the web'}</span></div>
            {blog.sections[number - 1].body ? <p className="prep-mono">That section is written, so have it rewritten afterwards.</p> : null}
          </div>
        );
      })}
    </Card>
  );
}

/** Taking the post out: as Markdown, formatted for LinkedIn's article editor, or on a day in the plan. */
function Done({ piece, blog, written, left, places }: { piece: Piece; blog: Blog; written: number; left: number; places: ReturnType<typeof usePlaces> }) {
  // Asked for ahead of time: a browser only lets a page copy something right after a click.
  const copy = useQuery<{ markdown: string; html: string; words: number }>(written ? `/prep/blog/${encodeURIComponent(piece.id)}/copy?revision=${piece.revision}` : null, [blog.title, blog.sections.map((section) => `${section.id}${section.title}`).join()]);
  const [state, setState] = useState<'' | 'copied' | 'failed'>('');
  useEffect(() => { if (!state) return; const timer = window.setTimeout(() => setState(''), 5_000); return () => window.clearTimeout(timer); }, [state]);
  const formatted = async () => {
    try {
      const { html, markdown } = copy.data!;
      await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([html], { type: 'text/html' }), 'text/plain': new Blob([markdown], { type: 'text/plain' }) })]);
      setState('copied');
    } catch { setState('failed'); }
  };
  return (
    <Card title={left ? 'When it is done' : 'It is done'} id="prep-done">
      {written ? <>
        <div className="prep-actions">
          {copy.data ? <CopyButton text={copy.data.markdown} label="Copy as Markdown" plain /> : <button type="button" className="prep-button is-plain" disabled>Copy as Markdown</button>}
          <button type="button" className="prep-button is-plain" disabled={!copy.data} onClick={() => void formatted()}>{state === 'copied' ? 'Copied' : state === 'failed' ? 'Could not copy' : 'Copy for a LinkedIn article'}</button>
        </div>
        <p className="prep-mono" role={state ? 'status' : undefined}>{state === 'copied' ? 'Paste it into the article. The title has a field of its own there.' : `Sources with a page of their own become links.${left ? ` ${plural(left, 'section')} not written yet ${left === 1 ? 'is' : 'are'} left out.` : ''}`}</p>
      </> : <p className="prep-note">Copy it as Markdown or for a LinkedIn article once something is written.</p>}
      <DayControl piece={piece.id} format="blog" places={places} unfinished={left > 0} />
    </Card>
  );
}

/** What was checked on the sections there are. */
function Checked({ piece, written }: { piece: Piece; written: BlogSection[] }) {
  const flagged = written.filter((section) => section.warnings.length).length;
  const edited = written.filter((section) => section.edited).length;
  const compared = written.filter((section) => section.compared).length;
  if (!written.length && piece.warnings.length) return null;
  return (
    <Card title="Fact check" kind={flagged ? '' : 'good'} id="prep-facts">
      <p className="prep-note">{!written.length ? 'Every figure and name in the titles and the outline is in the evidence.' : flagged ? `${plural(flagged, 'section')} ${flagged === 1 ? 'has' : 'have'} something to check first; it stands above the text.` : 'Every figure is in the source it cites, and every name is in the evidence.'}</p>
      {written.length ? <p className="prep-note">{compared === written.length ? `A second AI compared each section with its sources${flagged ? '.' : ' and found nothing wrong.'}` : edited ? `You changed ${plural(edited, 'section')} since a second AI compared ${edited === 1 ? 'it' : 'them'} with the sources.` : `A second AI compared ${compared} of ${written.length} sections with their sources. Read the others against them yourself.`}</p> : null}
      <Fixed piece={piece} />
    </Card>
  );
}
