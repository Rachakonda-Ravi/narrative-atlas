import React, { useState } from 'react';
import { Ao3Panel } from './ao3.jsx';
import { PageHeading } from './dashboard.jsx';
import { filterChapters } from './fiction-library.jsx';
import { fictionName } from '../shared/fiction.mjs';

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
  const eligible = chapters.filter(chapter => chapter.story && Number(chapter.number) >= 2 && Number.isInteger(Number(chapter.number)));
  const draftChapter = eligible.find(chapter => chapter.id === selected?.id);
  const chapterIds = new Set(chapters.map(chapter => chapter.id));
  return <div className="page-content publishing-page">
    <a className="text-link book-back" href={link({ page: 'library', story })}>← Fiction contents</a>
    <PageHeading title="Publishing">{fictionName(story)} · Draft uploads and release plans</PageHeading>
    <nav className="page-tabs" aria-label="Publishing sections">
      <a aria-current={tab === 'drafts' ? 'page' : undefined} href={link({ page: 'upload', story, chapter: draftChapter?.id })}>Draft upload</a>
      <a aria-current={tab === 'schedule' ? 'page' : undefined} href={link({ page: 'upload', story, tab: 'schedule', chapter: selected?.id })}>Upload schedule</a>
    </nav>
    {tab === 'schedule' ? <Schedule chapters={chapters} selected={selected} story={story} plans={plans.filter(plan => chapterIds.has(plan.chapter_id))} drafts={drafts} api={api} onRefresh={onRefresh} link={link} /> :
      eligible.length ? <>
        <ChapterPicker key={draftChapter?.id ?? 'none'} chapters={eligible} story={story} selected={draftChapter} link={link} />
        {draftChapter && <Ao3Panel key={draftChapter.id} chapter={draftChapter} api={api} />}
      </> : <p className="surface empty-section">Import a numbered chapter for an existing story to start an AO3 draft.</p>}
  </div>;
}
