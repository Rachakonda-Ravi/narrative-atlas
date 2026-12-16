import React, { useEffect, useState } from 'react';
import { fictionName } from '../shared/fiction.mjs';
import { ideaState, recordTypes, timelineOrder } from '../shared/workspace.mjs';

export const workspacePath = '/api/workspace';
export const jsonRequest = (method, body) => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const numberInput = { inputMode: 'decimal', placeholder: 'e.g. 37.5', pattern: '[0-9]{1,6}(\\.[0-9]{1,4})?' };

function blankRecord(kind, story) {
  const fields = Object.fromEntries(Object.entries(recordTypes[kind].fields).map(([key, field]) => [key, field.options?.[0] ?? '']));
  return { kind, story, title: '', body: '', fields };
}

function RecordField({ name, spec, value, change, chapters, records, currentId, disabled }) {
  const attributes = { value, onChange: event => change(name, event.target.value), disabled };
  if (spec.type === 'choice') return <label>{spec.label}<select {...attributes}>{spec.options.map(option => <option key={option}>{option}</option>)}</select></label>;
  if (spec.type === 'chapter' || spec.type === 'event') {
    const items = spec.type === 'chapter' ? chapters : records.filter(item => !item.archived && item.kind === 'timeline' && item.id !== currentId);
    return <label>{spec.label}<select {...attributes}><option value="">None</option>
      {value && !items.some(item => item.id === value) && <option value={value}>Previously linked record</option>}
      {items.map(item => <option value={item.id} key={item.id}>{item.number ? `Chapter ${item.number} · ` : ''}{item.title}</option>)}
    </select></label>;
  }
  return <label>{spec.label}<input {...attributes} type={spec.type === 'url' ? 'url' : 'text'} maxLength={spec.type === 'url' ? 2048 : 240}
    {...(spec.type === 'number' ? numberInput : {})} /></label>;
}

function RecordEditor({ kind, initial, chapters, records, api, onSave, onCancel }) {
  const [record, setRecord] = useState(initial);
  const [savedRecord, setSavedRecord] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [revisions, setRevisions] = useState(null);
  const [referencePages, setReferencePages] = useState({ first: '1', last: '' });
  const [fileNote, setFileNote] = useState('');
  const [driveLink, setDriveLink] = useState('');
  const type = recordTypes[kind];
  const field = (name, value) => setRecord(current => ({ ...current, fields: { ...current.fields, [name]: value } }));
  async function save(archived) {
    setBusy(true);
    setError('');
    try {
      const result = await api(`${workspacePath}/records${record.id ? `/${record.id}` : ''}`, jsonRequest(record.id ? 'PUT' : 'POST', { ...record, archived }));
      setRecord(result.record);
      setSavedRecord(result.record);
      setRevisions(null);
      onSave(result.record);
    } catch (problem) { setError(problem.message); }
    finally { setBusy(false); }
  }

  async function history() {
    try { setRevisions((await api(`${workspacePath}/records/${record.id}/history`)).revisions); }
    catch (problem) { setError(problem.message); }
  }

  async function readReference(event) {
    const [file] = event.target.files;
    event.target.value = '';
    if (!file) return;
    setBusy(true);
    setError('');
    setFileNote('');
    try {
      let content;
      if (/\.pdf$/i.test(file.name)) {
        const result = await api(`${workspacePath}/pdf-text?${new URLSearchParams(referencePages)}`, { method: 'POST', headers: { 'Content-Type': 'application/pdf' }, body: file });
        content = result.text;
        setFileNote(`Read pages ${result.first}–${result.last} of ${result.pageCount}.${result.truncated ? ' Choose another page range to import more.' : ''}`);
      } else {
        if (file.size > 600000) throw Error('Choose a smaller text file.');
        const text = await file.text();
        content = text.slice(0, 150000);
        if (text.length > content.length) setFileNote('The first 150,000 characters are in the editor. Import the rest as another reference.');
      }
      setRecord(current => ({ ...current, title: current.title || file.name.replace(/\.[^.]+$/, '').slice(0, 200), body: content,
        fields: { ...current.fields, source: current.fields.source || file.name.slice(0, 240) } }));
    } catch (problem) { setError(problem.message); }
    finally { setBusy(false); }
  }

  async function readDriveReference() {
    setBusy(true);
    setError('');
    setFileNote('');
    try {
      const result = await api(`${workspacePath}/drive-reference`, jsonRequest('POST', { url: driveLink, ...referencePages }));
      setRecord(current => ({ ...current, title: current.title || result.title, body: result.text,
        fields: { ...current.fields, url: driveLink, source: result.source } }));
      if (result.pageCount) setFileNote(`Read pages ${result.first}–${result.last} of ${result.pageCount}.${result.truncated ? ' Choose another page range to import more.' : ''}`);
      else setFileNote(result.truncated ? 'The first 150,000 characters are in the editor.' : result.firstWorksheet ?
        'The first worksheet is in the editor. Review the entry before saving.' : 'Drive text loaded. Review the entry before saving.');
    } catch (problem) { setError(problem.message); }
    finally { setBusy(false); }
  }

  return <section className="surface worktool-editor">
    <div className="section-heading"><h2>{record.id ? record.archived ? 'Archived entry' : 'Edit entry' : `New ${type.singular}`}</h2>
      {record.revision && <span className="status-tag">Revision {record.revision}</span>}</div>
    {error && <p className="message error" role="alert">{error}</p>}
    {/^https?:\/\//i.test(savedRecord.fields.url ?? '') && <p><a className="text-link" href={savedRecord.fields.url} target="_blank" rel="noreferrer">Open original source ↗</a></p>}
    <form onSubmit={event => { event.preventDefault(); save(false); }}>
      <fieldset disabled={busy || record.archived}>
        <div className="worktool-fields">
          <label className="wide-field">Title<input required maxLength={200} value={record.title} onChange={event => setRecord(previous => ({ ...previous, title: event.target.value }))} /></label>
          {Object.entries(type.fields).filter(([, spec]) => spec.type !== 'chapter' || record.story).map(([name, spec]) => <RecordField key={name} {...{ name, spec, chapters, records }} currentId={record.id} value={record.fields[name] ?? ''} change={field} />)}
          {kind === 'learning' && <>
            <label>First PDF page<input type="number" min="1" value={referencePages.first} onChange={event => setReferencePages(previous => ({ ...previous, first: event.target.value }))} /></label>
            <label>Last PDF page (optional)<input type="number" min={referencePages.first || '1'} value={referencePages.last} onChange={event => setReferencePages(previous => ({ ...previous, last: event.target.value }))} /></label>
            <label className="wide-field">Load reference from a file<input type="file" accept=".pdf,.txt,.md" onChange={readReference} /></label>
            <div className="wide-field worktool-inline"><label>Google Docs or Drive file link<input type="text" value={driveLink} onChange={event => setDriveLink(event.target.value)} /></label>
              <button type="button" className="secondary" disabled={!driveLink.trim()} onClick={readDriveReference}>Load from Drive</button></div>
            {fileNote && <p className="drive-help wide-field" role="status">{fileNote}</p>}
          </>}
          <label className="wide-field">{type.body}<textarea rows={8} spellCheck maxLength={150000}
            value={record.body} onChange={event => { const body = event.target.value; setRecord(current => ({ ...current, body })); }} /></label>
        </div>
      </fieldset>
      <div className="actions worktool-actions">
        {record.archived ? <button type="button" className="primary-button" disabled={busy} onClick={() => save(false)}>Restore entry</button> :
          <button type="submit" className="primary-button" disabled={busy}>{busy ? 'Working…' : 'Save entry'}</button>}
        {record.id && <button type="button" className="secondary" disabled={busy} onClick={history}>Revision history</button>}
        {record.id && !record.archived && <button type="button" className="secondary" disabled={busy} onClick={() => save(true)}>Archive saved entry</button>}
        <button type="button" className="secondary" disabled={busy} onClick={onCancel}>Close editor</button>
      </div>
    </form>
    {revisions && <details open className="worktool-revisions"><summary>Saved revisions</summary>
      {revisions.map(item => <details key={item.revision}><summary>Revision {item.revision} · {new Date(item.updated).toLocaleString()}</summary>
        <p>{item.title}</p><p className="record-body">{item.body}</p>
        <button type="button" className="secondary" disabled={record.archived} onClick={() => setRecord(current => ({ ...current, title: item.title, body: item.body, fields: item.fields }))}>Load into editor</button>
      </details>)}
    </details>}
  </section>;
}

export function ReferenceEditor({ kind, value, story, onUpdate, ...props }) {
  return <RecordEditor kind={kind} initial={value ?? blankRecord(kind, story)} onSave={onUpdate} {...props} />;
}

function RecordList({ kind, items, onOpen, chapters, events }) {
  const [query, setQuery] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [chapter, setChapter] = useState('');
  const term = query.trim().toLocaleLowerCase();
  const visible = (kind === 'timeline' ? timelineOrder(items) : items).filter(item => (showArchived || !item.archived) &&
    (!term || [item.title, item.body, ...Object.values(item.fields)].join(' ').toLocaleLowerCase().includes(term)));

  return <section className="surface worktool-list">
    <div className="section-heading"><h2>Saved entries</h2><span className="status-tag">{visible.length}</span></div>
    <label className="worktool-search">Find an entry<input type="search" value={query} onChange={event => setQuery(event.target.value)} /></label>
    {kind === 'ideas' && <label className="worktool-search">Check reminders at chapter<input {...numberInput} list="known-idea-chapters" value={chapter} onChange={event => setChapter(event.target.value)} />
      <datalist id="known-idea-chapters">{chapters.filter(item => item.number).map(item => <option value={item.number} key={item.id}>{item.title}</option>)}</datalist></label>}
    <label className="worktool-check"><input type="checkbox" checked={showArchived} onChange={event => setShowArchived(event.target.checked)} /> Include archived</label>
    {!visible.length && <p className="drive-help">{term ? 'No matching entries.' : 'No saved entries yet.'}</p>}
    <ul className="worktool-entry-list">{visible.map(item => <li key={item.id}>
      <button type="button" className="record-link" onClick={() => onOpen(item)}><strong>{item.title}</strong>
        <small>{[item.archived ? 'Archived' : kind === 'ideas' ? ideaState(item, events, chapter) : item.fields.status,
          item.fields.chapterNumber && `Chapter ${item.fields.chapterNumber}`, item.fields.act, item.fields.phase].filter(Boolean).join(' · ') || `Revision ${item.revision}`}</small></button>
    </li>)}</ul>
  </section>;
}

export function WorkspaceRecords({ kind, story = '', initialId, records, universal = [], chapters = [], api, link, onUpdate }) {
  const [editor, setEditor] = useState(() => records.find(item => item.kind === kind && item.id === initialId) ?? null);
  const [saved, setSaved] = useState('');
  const [editorKey, setEditorKey] = useState(0);
  function open(item) { setSaved(''); setEditor(item); setEditorKey(current => current + 1); }
  const shared = universal.filter(item => item.kind === kind && !item.archived);
  const items = records.filter(item => item.kind === kind);
  return <>
    <div className="actions worktool-actions"><button type="button" className="primary-button" onClick={() => open(blankRecord(kind, story))}>New {recordTypes[kind].singular}</button>
      {story && recordTypes[kind].universal && <a className="secondary" href={link({ page: kind })}>Open universal {kind === 'knowledge' ? 'lore' : 'references'}</a>}</div>
    {saved && <p className="message" role="status">{saved}</p>}
    <div className="worktool-grid">
      <RecordList {...{ kind, items, chapters }} events={records.filter(item => item.kind === 'timeline' && !item.archived)} onOpen={open} />
      {editor && <RecordEditor key={editorKey} {...{ kind, chapters, records, api }} initial={editor} onCancel={() => setEditor(null)}
        onSave={record => { onUpdate(record); setSaved(`Saved revision ${record.revision}.`); }} />}
    </div>
    {story && shared.length > 0 && <section className="surface worktool-list"><h2>Universal references</h2><ul className="worktool-entry-list">
      {shared.map(item => <li key={item.id}><a href={link({ page: kind, record: item.id })}>{item.title}</a></li>)}
    </ul></section>}
  </>;
}

export function FictionForm({ api, onCreated }) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return <details className="surface worktool-list fiction-create"><summary>Start a new fiction</summary>
    <form className="worktool-inline" onSubmit={async event => {
      event.preventDefault();
      setBusy(true);
      setError('');
      try { onCreated((await api(`${workspacePath}/fictions`, jsonRequest('POST', { title: name }))).title); }
      catch (problem) { setError(problem.message); }
      finally { setBusy(false); }
    }}><label>Fiction title<input required maxLength={200} value={name} onChange={event => setName(event.target.value)} /></label>
      <button type="submit" className="primary-button" disabled={busy}>Create fiction</button></form>
    {error && <p className="message error" role="alert">{error}</p>}
  </details>;
}

export const scopeName = story => story ? fictionName(story) : 'Universal references';
