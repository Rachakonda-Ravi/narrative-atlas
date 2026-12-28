import React, { useEffect, useState } from 'react';
import { PageHeading } from './dashboard.jsx';
import { filterChapters } from './fiction-library.jsx';
import { fictionName } from '../shared/fiction.mjs';
import { downloadChapterHtml } from './chapter-export.mjs';

function ChapterOutput({ selected, tab, api, story }) {
  const storageKey = 'atlas:ao3:' + story;
  const [work, setWork] = useState(() => {
    try { return localStorage.getItem(storageKey) || ''; } catch { return ''; }
  });
  const workId = work.trim().match(/^(?:https:\/\/archiveofourown\.org\/works\/)?([1-9]\d*)(?:\/chapters\/\d+)?\/?(?:[?#].*)?$/i)?.[1];
  const destination = workId && 'https://archiveofourown.org/works/' + workId + '/chapters/new';
  const [chapter, setChapter] = useState(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const ffn = tab === 'ffn';
  useEffect(() => {
    const controller = new AbortController();
    api(`/api/chapters/${selected.id}`, { signal: controller.signal }).then(setChapter).catch(problem => {
      if (!controller.signal.aborted) setError(problem.message);
    });
    return () => controller.abort();
  }, [api, selected.id]);

  async function copy(open = false) {
    setError('');
    setNotice('');
    let popup;
    try {
      const writing = navigator.clipboard.writeText(chapter.html);
      if (open) {
        popup = window.open('about:blank', '_blank');
        if (popup) popup.opener = null;
      }
      await writing;
      if (open) {
        try { localStorage.setItem(storageKey, workId); } catch {}
        if (!popup || popup.closed) return setNotice('HTML copied. Use the Add Chapter link below.');
        popup.location.replace(destination);
      }
      setNotice(open ? 'HTML copied. Paste into the AO3 HTML editor and preview before saving.' : 'AO3 HTML copied.');
    } catch {
      popup?.close();
      setError('Clipboard access is unavailable. Download the HTML or copy it from Chapter preview.');
    }
  }
  return <>
    {chapter?.omittedImages > 0 && <p>{chapter.omittedImages} {chapter.omittedImages === 1 ? 'image was' : 'images were'} omitted during conversion.</p>}
    {!ffn && <label className="fiction-search">AO3 work URL or ID
      <input value={work} onChange={event => { setWork(event.target.value); setNotice(''); }} placeholder="https://archiveofourown.org/works/12345" />
    </label>}
    {!ffn && work && !workId && <p role="alert">Enter an AO3 work or chapter URL, or a numeric work ID.</p>}
    <div className="actions">
      {!ffn && <button type="button" className="primary-button" disabled={!chapter || !destination} onClick={() => copy(true)}>Copy HTML and open Add Chapter</button>}
      {!ffn && <button type="button" className="secondary" disabled={!chapter} onClick={() => copy()}>Copy AO3 HTML</button>}
      {!ffn && destination && <a target="_blank" rel="noreferrer" href={destination}>Add Chapter to work {workId}</a>}
      <button type="button" className={ffn ? 'primary-button' : 'secondary'} disabled={!chapter}
        onClick={() => downloadChapterHtml(chapter, tab)}>{ffn ? 'Download FanFiction.Net HTML' : 'Download AO3 HTML'}</button>
    </div>
    {!chapter && !error && <p role="status">Loading chapter…</p>}
    {notice && <p role="status">{notice}</p>}
    {error && <p className="message error" role="alert">{error}</p>}
  </>;
}

const localDate = (date, zone) => new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short', timeZone: zone }).format(new Date(date));

function Schedule({ chapters, selected, story, plans, drafts, api, onRefresh, link }) {
  const chapterId = selected?.id;
  const [date, setDate] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;

  async function save(event) {
    event.preventDefault();
    setError('');
    setNotice('');
    const parsed = new Date(date);
    if (!chapterId || !(parsed.getTime() > Date.now())) { setError('Choose a chapter and a future date and time.'); return; }
    setSaving(true);
    try {
      await api('/api/ao3/schedule', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chapterId, planAt: parsed.toISOString(), timeZone }) });
      await onRefresh();
      setNotice('Release plan saved locally.');
      setDate('');
    } catch (problem) { setError(problem.message); }
    finally { setSaving(false); }
  }

  return <section className="surface publishing-card">
    <div className="section-heading"><h2>Release schedule</h2><span className="status-tag">Local plans</span></div>
    <p>Save a date for review. Release plans do not publish to AO3.</p>
    {notice && <p className="message" role="status">{notice}</p>}
    {error && <p className="message error" role="alert">{error}</p>}
    <ChapterPicker key={chapterId ?? 'none'} {...{ chapters, story, selected, link }} tab="schedule" />
    <form className="schedule-form" onSubmit={save}>
      <label>Release date and time <input required type="datetime-local" value={date} onChange={event => setDate(event.target.value)} /></label>
      <button type="submit" className="primary-button" disabled={saving || !chapterId || !date}>{saving ? 'Saving…' : 'Save release plan'}</button>
    </form>
    <p className="drive-help">Times are entered in {timeZone}.</p>
    <h3>Scheduled dates</h3>
    {!plans.length ? <p className="drive-help">No release plans yet.</p> : <ul className="release-list">{plans.map(plan => {
      const chapter = chapters.find(item => item.id === plan.chapter_id);
      const draft = drafts.find(item => item.chapter_id === plan.chapter_id);
      return <li key={plan.chapter_id}><span><strong>{chapter?.title ?? 'Chapter'}</strong><small>{localDate(plan.plan_at, plan.time_zone)} · {plan.time_zone}</small></span>
        <span>{draft?.review_url ? <a href={link({ page: 'upload', story, chapter: plan.chapter_id })}>Verified draft</a> : <span className="status-tag">Draft pending</span>}</span></li>;
    })}</ul>}
  </section>;
}

function ChapterPicker({ chapters, story, selected, link, tab }) {
  const [query, setQuery] = useState('');
  const visible = filterChapters(chapters, query);
  return <details className="surface publishing-chapter-picker" open={!selected || undefined}>
    <summary>{selected ? [selected.number && `Chapter ${selected.number}`, selected.title].filter(Boolean).join(' · ') : 'Choose a chapter'}</summary>
    <label className="fiction-search">Find a chapter <input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Number or title" /></label>
    {visible.length ? <ul>{visible.map(chapter => <li key={chapter.id}>
      <a href={link({ page: 'upload', story, chapter: chapter.id, tab })} aria-current={selected?.id === chapter.id ? 'true' : undefined}>
        <span className="chapter-number">{chapter.number ?? '—'}</span><span>{chapter.title}</span><span aria-hidden="true">→</span>
      </a>
    </li>)}</ul> : <p>No chapters match that search.</p>}
  </details>;
}

export function PublishingPage({ selected, story, chapters, drafts, plans, tab, api, onRefresh, link }) {
  const chapterIds = new Set(chapters.map(chapter => chapter.id));
  return <div className="page-content publishing-page">
    <a className="text-link book-back" href={link({ page: 'library', story })}>← Fiction contents</a>
    <PageHeading title="Publishing">{fictionName(story)} · Chapter preparation and release plans</PageHeading>
    <nav className="page-tabs" aria-label="Publishing sections">
      <a aria-current={tab === 'drafts' ? 'page' : undefined} href={link({ page: 'upload', story, chapter: selected?.id })}>AO3 drafts</a>
      <a aria-current={tab === 'ffn' ? 'page' : undefined} href={link({ page: 'upload', story, tab: 'ffn', chapter: selected?.id })}>FanFiction.Net</a>
      <a aria-current={tab === 'schedule' ? 'page' : undefined} href={link({ page: 'upload', story, tab: 'schedule', chapter: selected?.id })}>Upload schedule</a>
    </nav>
    {tab === 'schedule' ? <Schedule chapters={chapters} selected={selected} story={story} plans={plans.filter(plan => chapterIds.has(plan.chapter_id))} drafts={drafts} api={api} onRefresh={onRefresh} link={link} /> :
      chapters.length ? <>
        <ChapterPicker key={selected?.id ?? 'none'} {...{ chapters, story, selected, link, tab }} />
        <section className="surface publishing-card">
          <h2>{tab === 'ffn' ? 'Prepare a FanFiction.Net chapter' : 'Prepare an Archive of Our Own draft'}</h2>
          <p>{tab === 'ffn' ?
            'Download a standalone HTML file. In FanFiction.Net, open Publish, then Doc Manager, and upload it as a Story document. Use Manage Stories to add the chapter to your work.' :
            'Copy the chapter HTML. Open your work on AO3, choose Add Chapter, paste into the HTML editor, and save a draft for review.'}</p>
          {selected && <ChapterOutput key={`${selected.id}:${tab}`} {...{ selected, tab, api, story }} />}
          <div className="actions">
            {selected && <a className="secondary" href={link({ page: 'preview', chapter: selected.id, story })}>Open chapter preview and HTML</a>}
            {tab === 'ffn' ?
              <a className="secondary" href="https://www.fanfiction.net/login.php" target="_blank" rel="noopener noreferrer">Open FanFiction.Net</a> :
              <a className="secondary" href="https://archiveofourown.org/" target="_blank" rel="noopener noreferrer">Open AO3</a>}
          </div>
        </section>
      </> : <p className="surface empty-section">Import a chapter to prepare a draft or save a release date.</p>}
  </div>;
}
