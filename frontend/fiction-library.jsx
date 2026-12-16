import { publicBuild } from './navigation.mjs';
import React, { useState } from 'react';
import { fictionName, groupByAct } from '../shared/fiction.mjs';
import { PageHeading } from './dashboard.jsx';

const countLabel = count => `${count} ${count === 1 ? 'chapter' : 'chapters'}`;

export function bookChapterLink(link, story, chapter, page = 'preview') {
  return link({ page, story, chapter: chapter.id });
}

export function FictionShelf({ groups, link, title = 'Library', purpose = 'library', tab, targetPage, children }) {
  const intent = purpose === 'upload' ? 'Choose a fiction to upload chapters or plan releases.' : purpose === 'preview' ?
    'Choose a fiction to find the chapter you want to read.' : purpose === 'tool' ? 'Choose the fiction you want to work on.' : 'Choose a fiction to see its chapters in reading order.';
  return <div className="page-content">
    <PageHeading title={title} actions={<a className="primary-button" href={link({ page: 'import' })}>Import a chapter ↓</a>}>{intent}</PageHeading>
    {!groups.size ? <p className="surface empty-section">No fiction is in your library yet.</p> :
      <div className="book-shelf">{[...groups].map(([key, items], index) => <a className="book-tile" key={key} href={link({ page: targetPage ?? (purpose === 'upload' ? 'upload' : 'library'), story: key, tab })}>
        <div className="book-cover" data-cover={index % 4}><h2>{fictionName(key)}</h2></div>
        <div className="book-tile-label"><span>{countLabel(items.length)}</span><span aria-hidden="true">→</span></div>
      </a>)}</div>}
    {children}
  </div>;
}

export function filterChapters(items, query) {
  const term = query.trim().toLocaleLowerCase();
  if (!term) return items;
  return items.filter(chapter => [chapter.number && `Chapter ${chapter.number}`, chapter.title].filter(Boolean).join(' ').toLocaleLowerCase().includes(term));
}

export function ChapterRows({ items, story, link, showPublish = false }) {
  const acts = groupByAct(items);
  return <div>{acts.map(({ name, items: chapters }) => <section className="book-act" key={name ?? 'unlabelled'}>
    {(name || acts.length > 1) && <h3>{name ?? 'Chapters without an act label'}</h3>}
    <ul className="chapter-list">{chapters.map(chapter => <li key={chapter.id} className={showPublish ? 'chapter-with-action' : undefined}>
      <a href={bookChapterLink(link, story, chapter)}>
        <span className="chapter-number" aria-label={chapter.number ? `Chapter ${chapter.number}` : undefined}>{chapter.number ?? '—'}</span>
        <span className="chapter-label">{chapter.title}<small>{chapter.sourceKind} · {new Intl.NumberFormat().format(chapter.wordCount)} words</small></span>
        <span aria-hidden="true">→</span>
      </a>
      {showPublish && !publicBuild && chapter.story && /^\d+$/.test(chapter.number ?? '') && Number(chapter.number) >= 2 &&
        <a className="secondary book-upload-action" href={bookChapterLink(link, story, chapter, 'upload')} aria-label={`Publish workflow for ${chapter.title}`}>Publishing ↗</a>}
    </li>)}</ul>
  </section>)}</div>;
}

export function FictionPage({ story, chapters, link }) {
  const [query, setQuery] = useState('');
  const visible = filterChapters(chapters, query);
  return <div className="page-content">
    <a className="text-link book-back" href={link({ page: 'library' })}>← All fiction</a>
    <PageHeading title={fictionName(story)} actions={<>
      <a className="secondary" href={link({ page: 'knowledge', story })}>Knowledge Vault</a>
      {!publicBuild && <a className="primary-button" href={link({ page: 'upload', story })}>Publishing &amp; schedule ↗</a>}
    </>}>{countLabel(chapters.length)} in this fiction.</PageHeading>
    <section className="surface library-card">
      <div className="section-heading"><h2>Contents</h2>
        <label className="fiction-search">Find a chapter <input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Number or title" /></label>
      </div>
      {visible.length ? <ChapterRows items={visible} story={story} link={link} showPublish /> : <p className="empty-section">{chapters.length ? 'No chapters match that search.' : <>No chapters yet. <a href={link({ page: 'import', story })}>Import a chapter</a>.</>}</p>}
    </section>
  </div>;
}
