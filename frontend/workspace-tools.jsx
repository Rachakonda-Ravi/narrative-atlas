import React, { useEffect, useRef, useState } from 'react';
import { PageHeading } from './dashboard.jsx';
import { FictionShelf } from './fiction-library.jsx';
import { EditorialReview } from './workspace-review.jsx';
import { AutomaticCast, AutomaticTimeline, CanonShelf, ContinuityDesk, LearnedLore, Suggestions } from './continuity-pages.jsx';
import { publicBuild } from './navigation.mjs';
import { KnowledgeVault } from './knowledge-vault.jsx';
import { scopeName, WorkspaceRecords, workspacePath } from './workspace-records.jsx';
import { fictionKey, fictionName } from '../shared/fiction.mjs';
import { recordTypes } from '../shared/workspace.mjs';

const descriptions = {
  ideas: 'Review suggestions generated from chapter checks.',
  editorial: 'Review wording against the saved chapter, compare local revisions, and keep author decisions.',
  continuity: 'Review automatic grammar, timeline, character, lore, and canon checks.',
  knowledge: 'Record lore, evidence, and what different characters or readers know.',
  characters: 'Track character profiles, incarnations, and what they learn.',
  timeline: 'Arrange events and record what must happen first.',
  canon: 'Save sources with their fandom, era, and continuity.',
  learning: 'Keep source notes and reference excerpts available for checks.',
};

function ActivityPage({ story, name, chapters, api, link }) {
  const [result, setResult] = useState();
  const [problem, setProblem] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    api(`${workspacePath}/activity?${new URLSearchParams({ story: story ?? '' })}`, { signal: controller.signal }).then(setResult)
      .catch(error => { if (error.name !== 'AbortError') setProblem(error.message); });
    return () => controller.abort();
  }, [story, api]);
  const imports = (story ? chapters.filter(item => fictionKey(item) === story) : chapters);
  return <div className="page-content"><PageHeading title={name}>{story ? fictionName(story) : 'All fictions and universal records'}</PageHeading>
    {problem && <p className="message error" role="alert">{problem}</p>}
    <section className="surface worktool-list"><h2>Workspace activity</h2>
      {!result && !problem && <p role="status">Loading activity…</p>}
      {result?.activity.length === 0 && <p className="drive-help">No workspace edits yet.</p>}
      <ul className="worktool-entry-list">{result?.activity.map(item => <li key={`${item.id}:${item.revision}`}>
        <a href={link({ page: item.kind, story: item.story, record: item.id })}>{item.title}</a>
        <small>{item.archived ? 'Archived' : `Revision ${item.revision}`} · {new Date(item.updated).toLocaleString()}</small></li>)}</ul>
    </section>
    <section className="surface worktool-list"><h2>Local chapter history</h2>
      <ul className="worktool-entry-list">{imports.map(item => <li key={item.id}>
        <a href={link({ page: 'preview', story: fictionKey(item), chapter: item.id })}>{item.title}</a>
        <small>{item.sourceKind}{item.importedAt ? ` · ${new Date(item.importedAt).toLocaleString()}` : ''}</small></li>)}</ul>
      {!imports.length && <p className="drive-help">No local chapters yet.</p>}
    </section>
  </div>;
}

function ExtensionsPage({ name }) {
  return <div className="page-content"><PageHeading title={name}>Tools available in this build.</PageHeading>
    <section className="surface worktool-list"><h2>Local tools</h2><ul className="planned-list">
      <li>Editorial checks and browser spellcheck</li><li>Chapter and lore phrase search</li><li>Timeline prerequisite and incarnation checks</li>
    </ul></section>
    {!publicBuild && <section className="surface worktool-list"><h2>Optional cloud providers</h2><p>GPT and Gemini can be selected in contextual review forms. Each request uses the model ID and API key entered in that form.</p></section>}
    <section className="surface worktool-list"><h2>Export workspace records</h2><p>Download a JSON copy of fiction names, workspace records, and their revision history.</p>
      <a className="secondary" href={`${workspacePath}/export`} download="narrative-atlas-workspace.json">Download records ↓</a></section>
  </div>;
}

function ScopePicker({ scope, page, groups, link }) {
  const dialog = useRef(null);
  return <>
    <button type="button" className="secondary" aria-haspopup="dialog" onClick={() => dialog.current.showModal()}>Switch scope</button>
    <dialog ref={dialog} className="scope-dialog" aria-labelledby="scope-dialog-title" onClick={event => { if (event.target === dialog.current) dialog.current.close(); }}>
      <div className="scope-dialog-body"><div className="section-heading"><h2 id="scope-dialog-title">Switch scope</h2>
        <button type="button" className="secondary" onClick={() => dialog.current.close()}>Close</button></div>
        <ul>{recordTypes[page]?.universal && <li><a aria-current={!scope ? 'page' : undefined} href={link({ page })} onClick={() => dialog.current.close()}>Universal references</a></li>}
          {[...groups.keys()].map(item => <li key={item}><a aria-current={item === scope ? 'page' : undefined} href={link({ page, story: item })} onClick={() => dialog.current.close()}>{fictionName(item)}</a></li>)}</ul></div>
    </dialog>
  </>;
}

function ScopedTools({ page, name, story, groups, chapters, route, api, link, onChapterSaved, audit, auditError, onRecordsChanged }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const scope = story ?? '';

  useEffect(() => {
    const controller = new AbortController();
    const options = { signal: controller.signal };
    const load = story => api(`${workspacePath}/records?${new URLSearchParams({ story, archived: '1' })}`, options).then(result => result.records);
    Promise.all([load(scope), scope ? load('') : []]).then(([records, universal]) => setData({ records, universal }))
      .catch(problem => { if (problem.name !== 'AbortError') setError(problem.message); });
    return () => controller.abort();
  }, [scope, api]);

  function update(record) {
    setData(previous => ({ ...previous, records: [record, ...previous.records.filter(item => item.id !== record.id)] }));
    onRecordsChanged();
  }

  const library = story && <a className="text-link book-back" href={link({ page: 'library', story })}>← Fiction contents</a>;
  return <div className="page-content worktool-page">
    {library}
    <PageHeading title={name} actions={groups.size > 0 && <ScopePicker {...{ scope, page, groups, link }} />}>
      {scopeName(scope)} · {descriptions[page]}
    </PageHeading>
    {error && <p className="message error" role="alert">{error}</p>}
    {!data ? !error && <p role="status">Opening workspace…</p> : <>
      {page === 'editorial' && <EditorialReview {...{ api, link, story, chapters }} {...data} initialChapter={route.chapter} />}
      {page === 'editorial' && <Suggestions {...{ audit, story, link }} />}
      {page === 'ideas' && <Suggestions {...{ audit, story, link }} only />}
      {page === 'continuity' && <ContinuityDesk {...{ audit, auditError, chapters, story, api, link }} {...data} />}
      {page === 'knowledge' && <KnowledgeVault {...{ story, route, chapters, api, link }} {...data} onUpdate={update} />}
      {page === 'knowledge' && story && !route.record && <LearnedLore {...{ audit, story, link }} />}
      {page === 'timeline' && <AutomaticTimeline {...{ audit, chapters, story, link }} />}
      {page === 'characters' && <AutomaticCast {...{ audit, story, link }} />}
      {page === 'canon' && <CanonShelf {...data} story={story} />}
      {page !== 'knowledge' && page !== 'ideas' && Object.hasOwn(recordTypes, page) && <WorkspaceRecords key={`${page}:${route.record ?? ''}`} kind={page}
        story={scope} initialId={route.record} {...{ chapters, api, link, onChapterSaved }} {...data} onUpdate={update} />}
    </>}
  </div>;
}

export function WorkspaceTools({ page, name, story, groups, chapters, allChapters, route, api, link, loading, onChapterSaved, audit, auditError, onRecordsChanged }) {
  if (loading) return <p role="status">Opening workspace…</p>;
  if (page === 'activity') return <ActivityPage key={story ?? ''} chapters={allChapters} {...{ story, name, api, link }} />;
  if (page === 'extensions') return <ExtensionsPage name={name} />;
  if (!story && !recordTypes[page]?.universal) return <FictionShelf purpose="tool" targetPage={page} title={name} {...{ groups, link }} />;
  return <ScopedTools key={`${page}:${story ?? ''}:${route.chapter ?? ''}`} {...{ page, name, story, groups, chapters, route, api, link, onChapterSaved, audit, auditError, onRecordsChanged }} />;
}
