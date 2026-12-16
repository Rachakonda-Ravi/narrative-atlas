import React, { useState } from 'react';
import { workspacePath } from './workspace-records.jsx';
import { AiAssistant } from './workspace-ai.jsx';
import { publicBuild } from './navigation.mjs';
import { groupByAct } from '../shared/fiction.mjs';

const checkLabels = { grammar: 'Grammar', timeline: 'Timeline', character: 'Character', lore: 'Lore', canon: 'Canon' };

export function auditLink(link, story, source) {
  if (source.type === 'chapter') return link({ page: 'preview', chapter: source.id, story, paragraph: source.paragraph });
  return link({ page: source.recordKind ?? 'knowledge', story: source.story, record: source.id, section: source.line });
}

function AuditSource({ source, story, link }) {
  if (source.type === 'official') return <a className="text-link" href={source.url} target="_blank" rel="noreferrer">{source.title} ↗</a>;
  return <a className="text-link" href={auditLink(link, story, source)}>{source.title}{source.paragraph ? ` · Paragraph ${source.paragraph}` : ''} ↗</a>;
}

function Finding({ item, story, link }) {
  return <article className="surface audit-finding">
    <span className="audit-category">{checkLabels[item.kind]}</span>
    <h3>{item.title}</h3><p>{item.detail}</p>
    <div className="audit-evidence">
      <div>{item.quote && <blockquote>{item.quote}</blockquote>}<AuditSource source={item.source} {...{ story, link }} /></div>
      {item.compared && <div>{item.comparedQuote && <blockquote>{item.comparedQuote}</blockquote>}<AuditSource source={item.compared} {...{ story, link }} /></div>}
    </div>
  </article>;
}

export function Suggestions({ audit, story, link, only = false }) {
  const entries = audit?.suggestions ?? [];
  if (!only && !entries.length) return null;
  return <section className="surface worktool-list suggestion-bar" aria-labelledby="suggestions-title">
    <div className="section-heading"><h2 id="suggestions-title">Suggestions</h2>{!only && <a className="text-link" href={link({ page: 'ideas', story })}>Open suggestions</a>}</div>
    {!entries.length && <p className="drive-help">Suggestions appear when chapter checks find a point to review.</p>}
    <ul className="reference-results">{(only ? entries : entries.slice(0, 3)).map((item, index) => <li key={index}>
      <strong>{item.title}</strong><p>{item.detail}</p>
      {item.quote && <small>{item.quote}</small>}
      {item.source && <AuditSource source={item.source} {...{ story, link }} />}
    </li>)}</ul>
  </section>;
}

export function LearnedLore({ audit, story, link }) {
  const [query, setQuery] = useState('');
  const items = audit?.learnedLore ?? [];
  const filtered = items.filter(item => [item.label, item.value, item.source.title].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  return <section className="surface worktool-list">
    <h2>Learned lore</h2>
    <p>Source-backed observations from chapters and imported guides.</p>
    {items.length > 0 && <label className="worktool-search">Find learned lore<input type="search" value={query} onChange={event => setQuery(event.target.value)} /></label>}
    {filtered.length ? <ul className="reference-results">{filtered.map((item, index) => <li key={index}>
      <strong>{item.label}</strong><p>{item.value}</p><AuditSource source={item.source} {...{ story, link }} />
    </li>)}</ul> : <p className="drive-help">{query ? 'No matching observations.' : 'Explicit lore statements and rules will appear as Atlas reads your sources.'}</p>}
  </section>;
}

function EvidenceSearch({ api, link, story }) {
  const [term, setTerm] = useState('');
  const [source, setSource] = useState('lore');
  const [results, setResults] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function search(event) {
    event.preventDefault();
    if (!term.trim()) return;
    setBusy(true);
    setError('');
    setResults(null);
    try { setResults(await api(`${workspacePath}/evidence?${new URLSearchParams({ story, term, source })}`)); }
    catch (problem) { setError(problem.message); }
    finally { setBusy(false); }
  }
  return <details className="surface worktool-editor audit-search">
    <summary>Look up a passage</summary>
    <form className="audit-search-form" onSubmit={search}>
      <label>Exact word or phrase<input type="search" value={term} required maxLength={160} onChange={event => setTerm(event.target.value)} /></label>
      <label>Search in<select value={source} onChange={event => setSource(event.target.value)}><option value="lore">Lore and canon</option><option value="chapters">Chapter text</option><option value="both">Lore and chapters</option></select></label>
      <button type="submit" className="secondary" disabled={busy}>{busy ? 'Searching…' : 'Search'}</button></form>
    {error && <p className="message error" role="alert">{error}</p>}
    {results && <ul className="reference-results">
      {results.passages.map(item => <li key={`${item.id}:${item.paragraph}`}><a href={link({ page: 'preview', story, chapter: item.id, paragraph: item.paragraph })}>
        {item.title} · Scene {item.scene}, paragraph {item.paragraph}</a><p>{item.text}</p></li>)}
      {results.records.map(item => <li key={item.id}><a href={link({ page: item.kind, story: item.story, record: item.id })}>{item.title}</a><p>{item.text}</p></li>)}
      {results.passages.length + results.records.length === 0 && <li>No matching passages in the selected sources.</li>}
    </ul>}
  </details>;
}

function ContextualReview({ audit, story, api, chapters, records, universal }) {
  const [chapterId, setChapterId] = useState(chapters.at(-1)?.id ?? '');
  const [prepared, setPrepared] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function prepare() {
    setBusy(true);
    setError('');
    try {
      const chapter = chapters.find(item => item.id === chapterId);
      const { passages } = await api(`${workspacePath}/passages/${chapterId}`);
      const text = passages.map(passage => `[Scene ${passage.scene}, paragraph ${passage.paragraph}] ${passage.text}`).join('\n\n');
      const words = new Set(text.toLowerCase().match(/[\p{L}’'-]+/gu) ?? []);
      const profiles = audit?.profiles.filter(item => item.aliases.some(name => words.has(name.toLowerCase()) || name.includes(' ') && text.toLowerCase().includes(name.toLowerCase()))) ?? [];
      const chronology = audit?.events.filter(item => item.number === chapter.number) ?? [];
      const context = [...profiles.map(item => `Character profile · ${item.name} (${item.source.title})\n${item.quote}`),
        ...chronology.map(item => `Expected dates · ${item.date} (${item.source.title})\n${item.quote}`)].join('\n\n');
      setPrepared({ id: chapter.id, story, title: chapter.title, body: [context, text].filter(Boolean).join('\n\n') });
    } catch (problem) { setError(problem.message); }
    finally { setBusy(false); }
  }

  if (!chapters.length) return null;
  return <details className="surface worktool-editor audit-search"><summary>Contextual character and continuity review</summary>
    <div className="worktool-inline"><label>Chapter<select value={chapterId} onChange={event => { setChapterId(event.target.value); setPrepared(null); }}>
      {[...chapters].reverse().map(item => <option key={item.id} value={item.id}>{item.number && `${item.number} · `}{item.title}</option>)}</select></label>
      <button type="button" className="secondary" disabled={busy || !chapterId} onClick={prepare}>{busy ? 'Preparing…' : 'Prepare review prompt'}</button></div>
    {error && <p className="message error" role="alert">{error}</p>}
    {prepared && <AiAssistant key={prepared.id} kind="continuity" {...{ api, records, universal }} record={prepared} />}
  </details>;
}

function ChapterChecks({ checks, story, link, selected, onSelect }) {
  const [query, setQuery] = useState('');
  const term = query.trim().toLowerCase();
  const matches = checks.filter(check => `chapter ${check.number ?? ''} ${check.title}`.toLowerCase().includes(term));
  if (!checks.length) return null;
  return <details className="surface worktool-editor audit-search">
    <summary>Check results by chapter ({checks.length})</summary>
    <label className="worktool-search">Find a checked chapter<input type="search" value={query} onChange={event => setQuery(event.target.value)} /></label>
    {!matches.length && <p>No chapters match this search.</p>}
    <ul className="worktool-entry-list">{matches.map(check => {
      const flagged = Object.entries(check.findings).filter(([, count]) => count);
      return <li key={check.id}>
        <a href={link({ page: 'preview', story, chapter: check.id })}>{check.number && `Chapter ${check.number} · `}{check.title}</a>
        <small>{!check.passages ? 'No readable text' : flagged.length ? flagged.map(([kind, count]) => `${checkLabels[kind]} ${count}`).join(' · ') : 'No findings from the current checks'}</small>
        {flagged.length > 0 && <button type="button" className="secondary" aria-pressed={selected === check.id} onClick={() => onSelect(selected === check.id ? '' : check.id)}>Filter findings</button>}
      </li>;
    })}</ul>
  </details>;
}

export function ContinuityDesk({ audit, auditError, story, api, link, chapters, records, universal }) {
  const [category, setCategory] = useState('all');
  const [chapterId, setChapterId] = useState('');
  const [limit, setLimit] = useState(30);
  const checks = groupByAct(audit?.chapterChecks ?? []).flatMap(group => group.items);
  const selected = checks.find(check => check.id === chapterId);
  const findings = audit ? [...audit.findings, ...audit.grammarFindings] : [];
  const chapterFindings = selected ? findings.filter(item => [item.source, item.compared].some(source => source?.type === 'chapter' && source.id === selected.id)) : findings;
  const displayed = chapterFindings.filter(item => category === 'all' || item.kind === category);
  function selectChapter(id) {
    setChapterId(id);
    setCategory('all');
    setLimit(30);
  }
  return <>
    <section className="surface audit-status" aria-label="Automatic checks">
      <div><strong>{audit ? findings.length : '—'}</strong><span>Findings to review</span></div>
      <div><strong>{audit?.events.length ?? '—'}</strong><span>Dated chapter entries</span></div>
      <div><strong>{audit?.profiles.length ?? '—'}</strong><span>Character profiles checked</span></div>
      <div><strong>{audit?.checked.chapters ?? '—'}</strong><span>Chapter copies checked</span></div>
    </section>
    <p className="drive-help">Atlas checks saved chapters and linked references on this device. Its rules flag common grammar issues, explicit dates and character traits, and conflicts with available lore and canon.</p>
    <ChapterChecks {...{ checks, story, link }} selected={selected?.id} onSelect={selectChapter} />
    <section className="audit-review" aria-label="Chapter and reference findings">
      <div className="section-heading"><h2>Review findings</h2><div className="actions">
        <a className="secondary" href={link({ page: 'timeline', story })}>Open Timeline</a><a className="secondary" href={link({ page: 'characters', story })}>Open Character Registry</a>
      </div></div>
      {selected && <p className="actions"><strong>{selected.title}</strong><button type="button" className="secondary" onClick={() => selectChapter('')}>Clear chapter filter</button></p>}
      <div className="audit-filters" aria-label="Filter findings">{[['all', 'All'], ...Object.entries(checkLabels)].map(([key, label]) =>
        <button type="button" key={key} className="secondary" aria-pressed={category === key} onClick={() => { setCategory(key); setLimit(30); }}>
          {label} ({key === 'all' ? chapterFindings.length : chapterFindings.filter(item => item.kind === key).length})</button>)}</div>
      {displayed.slice(0, limit).map((item, index) => <Finding key={`${item.source.id}:${index}`} {...{ item, story, link }} />)}
      {displayed.length > limit && <button type="button" className="secondary" onClick={() => setLimit(value => value + 30)}>Show more findings</button>}
      {displayed.length === 0 && !auditError && <p className="surface empty-section">{!audit ? 'Checking this fiction…' :
        (audit.checked.chapters || audit.checked.references) ? 'No findings in this view from the current local checks.' : 'Import chapters or a continuity reference to begin checking this fiction.'}</p>}
    </section>
    <Suggestions {...{ audit, story, link }} />
    {!publicBuild && <ContextualReview {...{ audit, story, api, chapters, records, universal }} />}
    <EvidenceSearch {...{ story, api, link }} />
  </>;
}

export function AutomaticTimeline({ audit, chapters, story, link }) {
  const [query, setQuery] = useState('');
  const term = query.trim().toLowerCase();
  const events = (audit?.events ?? []).filter(item => `Chapter ${item.number} ${item.date} ${item.title}`.toLowerCase().includes(term));
  const findings = (audit?.findings ?? []).filter(item => item.kind === 'timeline');
  return <section className="surface worktool-list automatic-timeline"><div className="section-heading"><h2>Chapter chronology</h2>
    <a className="text-link" href={link({ page: 'continuity', story })}>{findings.length ? `${findings.length} timeline ${findings.length === 1 ? 'finding' : 'findings'} →` : 'Open continuity checks →'}</a></div>
    <label className="worktool-search">Find a chapter or date<input type="search" value={query} onChange={event => setQuery(event.target.value)} /></label>
    <ol className="timeline-events">{events.map(item => <li key={`${item.source.id}:${item.number}:${item.source.line ?? ''}`}>
      <time dateTime={item.start}>{item.date}</time><div><h3>Chapter {item.number} · {item.title}</h3>
        {item.quote && <p>{item.quote}</p>}<AuditSource source={item.source} {...{ story, link }} /></div></li>)}</ol>
    {!audit && <p role="status">Reading chapter dates…</p>}
    {audit && !events.length && term && <p>No dated entries match this search.</p>}
    {audit && !events.length && !term && <>
      <p className="drive-help">No explicit chapter dates were found. Chapter order is available below.</p>
      <ul className="worktool-entry-list">{chapters.map(item => <li key={item.id}><a href={link({ page: 'preview', chapter: item.id, story })}>{item.number && `Chapter ${item.number} · `}{item.title}</a></li>)}</ul>
    </>}
  </section>;
}

export function AutomaticCast({ audit, story, link }) {
  const [query, setQuery] = useState('');
  const term = query.trim().toLowerCase();
  const cast = new Map();
  for (const profile of audit?.profiles ?? []) {
    const key = profile.name.toLowerCase();
    const item = cast.get(key) ?? { name: profile.name, profiles: [], observations: [], count: 0 };
    item.profiles.push(profile);
    cast.set(key, item);
  }
  for (const candidate of audit?.candidates ?? []) {
    const key = candidate.name.toLowerCase();
    const item = cast.get(key) ?? { name: candidate.name, profiles: [] };
    cast.set(key, { ...item, ...candidate });
  }
  const profiles = [...cast.values()].filter(item => [item.name, ...item.profiles.flatMap(profile => [profile.quote, ...profile.aliases]),
    ...(item.observations ?? []).map(observation => observation.quote)].join(' ').toLowerCase().includes(term)).sort((a, b) => a.name.localeCompare(b.name));
  return <section className="surface worktool-list"><div className="section-heading"><h2>Character evidence</h2>
    <a className="text-link" href={link({ page: 'continuity', story })}>Check character consistency →</a></div>
    <label className="worktool-search">Find a character or trait<input type="search" value={query} onChange={event => setQuery(event.target.value)} /></label>
    <div className="cast-cards">{profiles.map(item => <details key={item.name} className="surface cast-card"><summary>{item.name}</summary>
      {item.profiles.map((profile, index) => <div key={index}><p>{profile.quote}</p><AuditSource source={profile.source} {...{ story, link }} /></div>)}
      {item.count > 0 && <p>{item.count} dialogue {item.count === 1 ? 'mention' : 'mentions'}</p>}
      {item.observations?.length > 0 && <><h3>Observed characteristics</h3><ul className="reference-results">{item.observations.map((observation, index) => <li key={index}>
        <p>{observation.quote}</p><AuditSource source={observation.source} {...{ story, link }} /></li>)}</ul></>}
      {!item.observations?.length && item.source && <AuditSource source={item.source} {...{ story, link }} />}
    </details>)}</div>
    {!profiles.length && <p className="drive-help">{term ? 'No character profiles match this search.' : 'Imported chapters and reference files fill this registry as evidence becomes available.'}</p>}
  </section>;
}

export function CanonShelf({ records = [], universal = [], story }) {
  const [filter, setFilter] = useState('');
  const items = [...records, ...universal].filter(item => !item.archived && item.kind === 'canon');
  const fandoms = [...new Set(items.map(item => item.fields.fandom).filter(Boolean))].sort();
  const shown = items.filter(item => !filter || item.fields.fandom === filter);
  if (!items.length) return null;
  return <section className="surface worktool-list"><div className="section-heading"><h2>Source library</h2>
    <label>Fandom<select value={filter} onChange={event => setFilter(event.target.value)}><option value="">All fandoms</option>{fandoms.map(name => <option key={name}>{name}</option>)}</select></label></div>
    <div className="canon-cards">{shown.map(item => <article key={item.id} className="surface cast-card">
      <p className="reference-category">{[item.fields.fandom, item.fields.continuity, story && !item.story && 'Universal'].filter(Boolean).join(' · ')}</p>
      <h3>{item.title}</h3>{item.body && <p>{item.body}</p>}{/^https?:\/\//i.test(item.fields.url ?? '') && <a className="text-link" href={item.fields.url} target="_blank" rel="noreferrer">Open source ↗</a>}
    </article>)}</div>
  </section>;
}
