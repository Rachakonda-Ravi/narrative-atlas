import React, { useEffect, useMemo, useRef, useState } from 'react';
import { fictionName } from '../shared/fiction.mjs';
import { findReferenceSections, masterReferences, referenceSections } from '../shared/reference-reading.mjs';
import { jsonRequest, ReferenceEditor, workspacePath } from './workspace-records.jsx';
import { publicBuild } from './navigation.mjs';

function referenceLabel(record) {
  if (record.kind === 'learning') return record.fields.category || 'Reference';
  if (record.kind === 'canon') return record.fields.continuity || 'Canon source';
  return record.fields.perspective || 'Lore';
}

export function ReferenceBody({ lines, highlighted = -1 }) {
  return <div className="reference-prose">{lines.map((line, index) => {
    const clean = line.replace(/^[-•]\s+/, '');
    const fields = clean.match(/^([^:\t]{1,74}):\s+(.+)$/);
    const attributes = index === highlighted ? { id: 'reference-evidence', className: 'reference-evidence' } : {};
    if (fields) return <p key={index} {...attributes}><strong>{fields[1]}.</strong> {fields[2]}</p>;
    return <p key={index} {...attributes}>{clean}</p>;
  })}</div>;
}

function ReferenceReader({ record, story, section, link, onEdit }) {
  const sections = useMemo(() => referenceSections(record), [record]);
  const [active, setActive] = useState(() => sections.findLast(item => section != null && item.line <= section)?.line ?? sections[0]?.line);
  const [matchLine, setMatchLine] = useState(section);
  const [query, setQuery] = useState('');
  const matches = useMemo(() => findReferenceSections([record], query).filter(item => item.section != null), [record, query]);
  const current = sections.find(item => item.line === active) ?? sections[0];
  const index = sections.indexOf(current);
  const article = useRef(null);
  const highlighted = matchLine == null ? -1 : current?.indices.indexOf(matchLine);
  useEffect(() => {
    if (highlighted >= 0) article.current?.querySelector('#reference-evidence')?.scrollIntoView({ block: 'center' });
  }, [current?.line, highlighted]);

  function openSection(line, highlight = false) {
    setActive(sections.findLast(item => item.line <= line)?.line ?? sections[0]?.line);
    setMatchLine(highlight ? line : null);
  }
  return <div className="reference-page">
    <a className="text-link book-back" href={link({ page: 'knowledge', story })}>← Knowledge Vault</a>
    <div className="reference-header surface">
      <div><p className="reference-category">{referenceLabel(record)} · {record.story ? fictionName(record.story) : 'Universal'}</p><h2>{record.title}</h2>
        {record.fields.source && <p className="drive-help">{record.fields.source}</p>}</div>
      <div className="actions">{(/^https?:\/\//i.test(record.fields.url ?? '')) && <a className="secondary" href={record.fields.url} target="_blank" rel="noreferrer">Open original ↗</a>}
        {record.kind === 'knowledge' && (record.story ?? '') === (story ?? '') && <button type="button" className="secondary" onClick={onEdit}>Edit entry</button>}</div>
    </div>
    {current ? <div className="reference-layout">
      <nav className="surface reference-outline" aria-label="Reference contents"><h3>Contents</h3>
        <label className="worktool-search">Find in this reference<input type="search" value={query} onChange={event => setQuery(event.target.value)} /></label>
        {query.trim() ? <ol>{matches.map(item => <li key={item.section}><button type="button" onClick={() => openSection(item.section, true)}>{item.sectionTitle}</button></li>)}</ol> :
          <ol>{sections.map(item => <li key={item.line} data-depth={item.level}><button type="button" aria-current={active === item.line ? 'location' : undefined}
            onClick={() => openSection(item.line)}>{item.title}</button></li>)}</ol>}
        {query.trim() && !matches.length && <p className="drive-help">No matching terms in this reference.</p>}</nav>
      <article ref={article} className="surface reference-article" aria-label={current.title}>
        <p className="reference-category">Section {index + 1} of {sections.length}</p><h3>{current.title}</h3>
        <ReferenceBody lines={current.lines} highlighted={highlighted} />
        <div className="reference-paging">
          {index > 0 && <button type="button" className="secondary" onClick={() => openSection(sections[index - 1].line)}>← Previous section</button>}
          {index + 1 < sections.length && <button type="button" className="secondary" onClick={() => openSection(sections[index + 1].line)}>Next section →</button>}
        </div>
      </article>
    </div> : <p className="surface empty-section">This entry contains a source link.</p>}
  </div>;
}

export function KnowledgeVault({ story, records, universal, route, chapters, api, link, onUpdate }) {
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState(null);
  const own = useMemo(() => masterReferences(records), [records]);
  const inherited = useMemo(() => masterReferences(universal), [universal]);
  const sources = useMemo(() => [...own, ...inherited], [own, inherited]);
  const results = useMemo(() => findReferenceSections(sources, query), [sources, query]);
  const selected = sources.find(item => item.id === route.record);
  async function learnFromFile(event) {
    const [file] = event.currentTarget.files;
    event.currentTarget.value = '';
    if (!file) return;
    setImporting(true);
    setImportResult(null);
    try {
      let body;
      if (/\.pdf$/i.test(file.name)) {
        ({ text: body } = await api(`${workspacePath}/pdf-text`, { method: 'POST', headers: { 'Content-Type': 'application/pdf' }, body: file }));
      } else if (/\.(?:md|txt)$/i.test(file.name)) {
        if (file.size > 1024 * 1024) throw new Error('Choose a text reference under 1 MB.');
        body = await file.text();
      } else {
        const { convertBrowser } = await import('./browser-convert.mjs');
        const { html } = await convertBrowser(file.name, file);
        const document = new DOMParser().parseFromString(html, 'text/html');
        const blocks = [...document.querySelectorAll('h1,h2,h3,h4,h5,h6,p,li,td,th')].filter(node => !node.querySelector('p,li'));
        body = blocks.map(node => `${/^H[1-6]$/.test(node.tagName) ? '#'.repeat(Number(node.tagName[1])) + ' ' : ''}${node.textContent.trim()}`).join('\n') ||
          document.body.textContent;
      }
      if (!body?.trim()) throw new Error('The reference contains no readable text.');
      if (body.length > 150000) throw new Error('Split this reference into files of up to 150,000 characters.');
      const title = file.name.replace(/\.[^.]+$/, '').trim().slice(0, 200) || 'Imported reference';
      const { record } = await api(`${workspacePath}/records`, jsonRequest('POST', {
        kind: 'knowledge', story: story ?? '', title, body, fields: { source: file.name.slice(0, 240) },
      }));
      onUpdate(record);
      setImportResult({ record });
    } catch (error) { setImportResult({ error: error.message }); }
    finally { setImporting(false); }
  }
  const cards = items => <div className="reference-cards">{items.map(item => <a key={item.id} className="surface reference-card"
    href={link({ page: 'knowledge', story, record: item.id })}>
    <span>{referenceLabel(item)}</span><strong>{item.title}</strong><span className="reference-open" aria-hidden="true">→</span></a>)}</div>;
  if (editing) return <ReferenceEditor kind="knowledge" value={selected} story={story ?? ''} {...{ chapters, records, universal, api, link }}
    onUpdate={item => { onUpdate(item); setEditing(false); }} onCancel={() => setEditing(false)} />;
  if (selected) return <ReferenceReader key={`${selected.id}:${route.section ?? ''}`} record={selected} {...{ story, link }} section={route.section} onEdit={() => setEditing(true)} />;

  return <>
    <section className="surface worktool-list">
      <h2>Learn from a reference</h2>
      <p>Import a master guide or story bible once. Atlas indexes it here and extracts character profiles and dated chapter entries for review.</p>
      <label className="drive-file">Reference file <input type="file" disabled={importing}
        accept={`.docx,.txt,.md,.html,.htm,.zip${publicBuild ? '' : ',.pdf'}`} onChange={learnFromFile} /></label>
      {importing && <p role="status">Reading reference…</p>}
      {importResult?.error && <p className="message error" role="alert">{importResult.error}</p>}
      {importResult?.record && <p role="status"><a href={link({ page: 'knowledge', story, record: importResult.record.id })}>{importResult.record.title}</a> is available for checks.</p>}
    </section>
    <section className="surface reference-search"><label>Search lore and master references
      <input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Search by term, title, or section" /></label>
      <button type="button" className="secondary" onClick={() => setEditing(true)}>New lore entry</button></section>
    {query.trim() ? <section className="surface worktool-list"><h2>Search results</h2>
      {results.length === 0 ? <p>No matching terms in the references for this scope.</p> : <>
        {results.every(item => item.score < 6) && <p className="drive-help">Showing passages that match some of your search terms.</p>}
        <ul className="reference-results">{results.map(item => <li key={`${item.id}:${item.section}`}>
          <a href={link({ page: 'knowledge', story, record: item.id, section: item.section })}>{item.sectionTitle ?? item.title}</a>
          {item.sectionTitle && <small>{item.title} · {item.scope ? fictionName(item.scope) : 'Universal'}</small>}
          {item.quote && <p>{item.quote}</p>}</li>)}</ul></>}
    </section> : <>
      <section className="reference-collection"><h2>{story ? 'Fiction references' : 'Universal master references'}</h2>
        {own.length ? cards(own) : <p className="drive-help">There are no fiction references in this scope yet.</p>}</section>
      {story && inherited.length > 0 && <section className="reference-collection"><h2>Universal master references</h2>{cards(inherited)}</section>}
    </>}
  </>;
}
