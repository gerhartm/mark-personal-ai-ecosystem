import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ErrorState, Eyebrow, LoadingRows, ViewHead } from '../components/Desk';
import { AiConnectionPanel } from '../components/AiConnectionPanel';
import { GuestAccessPanel } from '../components/GuestAccessPanel';
import { ExtractionTrialPanel } from '../components/ExtractionTrialPanel';
import { TranscriptFeedPanel } from '../components/TranscriptFeedPanel';
import { ReextractionPanel } from '../components/ReextractionPanel';
import { AnalysisPanel } from '../components/AnalysisPanel';
import { TopicMergePanel } from '../components/TopicMergePanel';
import { TopicTitlesPanel } from '../components/TopicTitlesPanel';
import { NameCorrectionsPanel } from '../components/NameCorrectionsPanel';
import { TextRepairsPanel } from '../components/TextRepairsPanel';
import { TopicsRebuildPanel } from '../components/TopicsRebuildPanel';
import { TimelineEventsPanel } from '../components/TimelineEventsPanel';
import { api, invalidate, useQuery } from '../lib/api';
import { formatDate } from '../lib/desk';

type Control = {
  id: string;
  label: string;
  purpose: string;
  mode: 'generated' | 'evidence';
  application: string;
  instructions: string;
  default_instructions: string;
  customized: boolean;
  revision: number;
  updated_at: string | null;
  updated_by: string | null;
};

type Revision = {
  page_id: string;
  revision: number;
  instructions: string;
  actor: string;
  action: 'save' | 'restore';
  created_at: string;
};

const MAX_LENGTH = 4_000;
const MIN_LENGTH = 80;

export function ControlCenter() {
  const controls = useQuery<{ controls: Control[] }>('/prompt-controls');
  // A link can open one page's settings, such as /control-center?page=timeline.
  const [params] = useSearchParams();
  const [selected, setSelected] = useState(params.get('page') ?? 'topics');
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'restoring' | 'error'>('idle');
  const [message, setMessage] = useState('');
  const [confirmRestore, setConfirmRestore] = useState(false);
  const history = useQuery<{ history: Revision[] }>(`/prompt-controls/${selected}/history`, [selected]);
  const control = controls.data?.controls.find((item) => item.id === selected) ?? null;
  const draft = control ? (drafts[control.id] ?? control.instructions) : '';
  const dirty = Boolean(control && control.mode === 'generated' && draft !== control.instructions);
  const valid = draft.trim().length >= MIN_LENGTH && draft.trim().length <= MAX_LENGTH;

  useEffect(() => {
    setState('idle');
    setMessage('');
    setConfirmRestore(false);
  }, [selected]);

  const updated = useMemo(() => {
    if (!control?.updated_at) return 'Default instruction';
    return `Revision ${control.revision} saved ${formatDate(control.updated_at)}`;
  }, [control]);

  const refresh = () => {
    invalidate('/prompt-controls');
    controls.refetch();
    history.refetch();
  };

  const save = async () => {
    if (!control || !dirty || !valid || state === 'saving') return;
    setState('saving');
    setMessage('');
    try {
      const saved = await api<Control>(`/prompt-controls/${control.id}`, {
        method: 'PUT',
        body: JSON.stringify({ instructions: draft.trim() }),
      });
      setDrafts((current) => ({ ...current, [control.id]: saved.instructions }));
      setState('saved');
      setMessage('Instruction saved. It will be used by the next relevant generation.');
      refresh();
    } catch (error) {
      setState('error');
      setMessage(error instanceof Error ? error.message : 'The instruction could not be saved.');
    }
  };

  const restore = async () => {
    if (!control || state === 'restoring') return;
    setState('restoring');
    setMessage('');
    try {
      const saved = await api<Control>(`/prompt-controls/${control.id}/restore`, { method: 'POST' });
      setDrafts((current) => ({ ...current, [control.id]: saved.instructions }));
      setState('saved');
      setMessage('The default instruction has been restored as a new revision.');
      setConfirmRestore(false);
      refresh();
    } catch (error) {
      setState('error');
      setMessage(error instanceof Error ? error.message : 'The default instruction could not be restored.');
    }
  };

  if (controls.loading && !controls.data) return <LoadingRows rows={7} />;
  if (controls.error) return <ErrorState error={controls.error} retry={controls.refetch} />;

  return (
    <section>
      <ViewHead title="Control center">Review and fine tune the instructions that shape generated content. Source records, citations, validation, and evidence rules remain fixed.</ViewHead>
      <div className="grid grid-cols-1 overflow-hidden rounded-[7px] border-2 border-[var(--line-strong)] bg-[var(--panel)] md:grid-cols-[196px_minmax(0,1fr)]" data-testid="control-center">
        <aside className="min-w-0 border-b border-[var(--line)] p-2.5 md:border-r md:border-b-0">
          <Eyebrow>Pages</Eyebrow>
          <div className="flex gap-1 overflow-x-auto md:block">
            {(controls.data?.controls ?? []).map((item) => {
              const active = selected === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setSelected(item.id)}
                  className={`min-w-max rounded-[5px] px-3 py-2.5 text-left transition-colors md:mb-1 md:block md:w-full ${active ? 'bg-surface-800 text-foreground' : 'text-muted-foreground hover:bg-surface-800/60 hover:text-foreground'}`}
                >
                  <span className="block text-[12.5px] font-medium">{item.label}</span>
                  <span className={`mt-1 block font-mono text-[11px] tracking-[0.08em] uppercase ${item.mode === 'generated' ? 'text-[var(--accent-text)]' : 'text-dim'}`}>{item.mode === 'generated' ? `Revision ${item.revision}` : 'Evidence only'}</span>
                </button>
              );
            })}
          </div>
        </aside>

        <div className="min-w-0 p-4 md:p-6">
          {control ? (
            <>
              <div className="mb-5 border-b border-[var(--line)] pb-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="text-[17px] font-medium tracking-tight text-foreground">{control.label}</h2>
                    <p className="mt-1 max-w-[66ch] font-serif text-[14.5px] leading-relaxed text-muted-foreground">{control.purpose}</p>
                  </div>
                  <span className="font-mono text-[11px] text-dim">{updated}</span>
                </div>
                <p className="mt-3 font-mono text-[11px] leading-relaxed text-[var(--date-text)]">{control.application}</p>
              </div>

              {control.mode === 'generated' ? (
                <>
                  <label htmlFor="page-instructions" className="mb-2 block font-mono text-[11px] tracking-[0.1em] uppercase text-dim">Page instructions</label>
                  <textarea
                    id="page-instructions"
                    value={draft}
                    onChange={(event) => {
                      setDrafts((current) => ({ ...current, [control.id]: event.target.value }));
                      setState('idle');
                      setMessage('');
                      setConfirmRestore(false);
                    }}
                    className="min-h-[250px] w-full resize-y rounded-[5px] border border-[var(--line-strong)] bg-background px-3.5 py-3 font-serif text-[15px] leading-relaxed text-foreground placeholder:text-dim focus:border-[var(--brass)] focus:outline-none"
                    aria-describedby="instruction-limit"
                  />
                  <div id="instruction-limit" className="mt-2 flex items-center justify-between gap-3 font-mono text-[11px] text-dim">
                    <span>{dirty ? 'Unsaved changes' : control.customized ? 'Custom instruction active' : 'Default instruction active'}</span>
                    <span className={!valid ? 'text-[var(--danger-text)]' : ''}>{draft.trim().length} / {MAX_LENGTH}</span>
                  </div>

                  <div className="mt-5 rounded-[5px] border border-[var(--line)] bg-surface-800/50 px-3.5 py-3">
                    <span className="mb-1.5 block font-mono text-[11px] tracking-[0.1em] uppercase text-dim">Fixed evidence contract</span>
                    <p className="font-serif text-[13.5px] leading-relaxed text-muted-foreground">Editable instructions can shape organization, emphasis, tone, and structure. They cannot disable source grounding, citation checks, format validation, or the rule against invented claims.</p>
                  </div>

                  <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-[var(--line)] pt-4">
                    <button type="button" className="desk-button" onClick={save} disabled={!dirty || !valid || state === 'saving'}>{state === 'saving' ? 'Saving' : 'Save instructions'}</button>
                    {!confirmRestore ? (
                      <button type="button" className="desk-button secondary" onClick={() => setConfirmRestore(true)} disabled={state === 'saving' || state === 'restoring'}>Restore default</button>
                    ) : (
                      <div className="flex flex-wrap items-center gap-2 rounded-[5px] border border-[var(--line)] px-2.5 py-2">
                        <span className="font-mono text-[11px] text-muted-foreground">Restore the original instruction?</span>
                        <button type="button" className="font-mono text-[11px] text-[var(--accent-text)]" onClick={restore}>Confirm</button>
                        <button type="button" className="font-mono text-[11px] text-dim" onClick={() => setConfirmRestore(false)}>Cancel</button>
                      </div>
                    )}
                  </div>

                  {control.id === 'topics' ? <TopicsRebuildPanel dirty={dirty} /> : null}
                  {control.id === 'topics' ? <TopicMergePanel dirty={dirty} /> : null}
                  {control.id === 'topics' ? <TopicTitlesPanel dirty={dirty} /> : null}
                  {control.id === 'topics' ? <NameCorrectionsPanel /> : null}
                  {control.id === 'topics' ? <TextRepairsPanel /> : null}
                  {control.id === 'analysis' ? <AnalysisPanel dirty={dirty} /> : null}

                  {message ? <p className={`mt-4 rounded-[5px] border px-3 py-2 font-mono text-[11px] leading-relaxed ${state === 'error' ? 'border-[var(--rose)] text-[var(--danger-text)]' : 'border-[var(--line)] text-[var(--sage)]'}`} role={state === 'error' ? 'alert' : 'status'}>{message}</p> : null}

                  <div className="mt-7 border-t-2 border-[var(--line)] pt-5">
                    <Eyebrow>Change history</Eyebrow>
                    {history.loading && !history.data ? <LoadingRows rows={3} /> : null}
                    {history.error ? <ErrorState error={history.error} retry={history.refetch} /> : null}
                    {!history.loading && !history.error && !(history.data?.history.length) ? <p className="font-mono text-[11px] text-dim">No custom revisions yet. The code-owned default is active.</p> : null}
                    <ol className="space-y-1.5">
                      {(history.data?.history ?? []).map((revision) => (
                        <li key={revision.revision} className="rounded-[5px] border border-[var(--line)] px-3 py-2.5">
                          <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] text-dim">
                            <span className="text-[var(--accent-text)]">Revision {revision.revision} · {revision.action}</span>
                            <span>{formatDate(revision.created_at)} · {revision.actor}</span>
                          </div>
                          <p className="mt-2 line-clamp-2 font-serif text-[12.5px] leading-relaxed text-muted-foreground">{revision.instructions}</p>
                        </li>
                      ))}
                    </ol>
                  </div>
                </>
              ) : (
                <div>
                  <Eyebrow>Fixed presentation rules</Eyebrow>
                  <div className="rounded-[5px] border-l-2 border-[var(--brass)] bg-surface-800/50 px-4 py-3.5">
                    <p className="font-serif text-[15px] leading-relaxed text-foreground">{control.instructions}</p>
                  </div>
                  <p className="mt-3 max-w-[68ch] font-serif text-[13.5px] leading-relaxed text-muted-foreground">The Timeline has no prompt to edit, so changing prose cannot change history.</p>
                  {control.id === 'timeline' ? <TimelineEventsPanel /> : null}
                </div>
              )}
            </>
          ) : null}
        </div>
      </div>
      <GuestAccessPanel />
      <AiConnectionPanel />
      <ExtractionTrialPanel />
      <TranscriptFeedPanel />
      <ReextractionPanel />
    </section>
  );
}
