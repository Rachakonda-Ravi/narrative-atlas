import { publicBuild } from './navigation.mjs';
import React, { useEffect, useRef, useState } from 'react';
import { PageHeading } from './dashboard.jsx';

function startsWithChapterTitle(chapter) {
  const first = new DOMParser().parseFromString(chapter.html, 'text/html').body.firstElementChild;
  if (!first?.matches('h1,h2,h3,h4,h5,h6')) return false;
  const titleKey = value => value.toLowerCase().replace(/^chapter\s+\d+(?:\.\d+)?[\s:–—-]+/, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  return titleKey(first.textContent) === titleKey(chapter.title);
}

export function ChapterReader({ selected, chapters, story, api, link, paragraph }) {
  const [chapter, setChapter] = useState(null);
  const [view, setView] = useState('preview');
  const [notice, setNotice] = useState('');
  const [problem, setProblem] = useState('');
  const manuscript = useRef(null);

  useEffect(() => {
    if (!selected) return;
    const controller = new AbortController();
    api(`/api/chapters/${selected.id}`, { signal: controller.signal }).then(setChapter).catch(error => {
      if (error.name !== 'AbortError') setProblem(error.message);
    });
    return () => controller.abort();
  }, [api, selected]);

  useEffect(() => {
    if (!paragraph || !manuscript.current || view !== 'preview') return;
    const passages = [...manuscript.current.querySelectorAll('p,h1,h2,h3,h4,h5,h6')].filter(element => element.textContent.trim());
    const target = passages[paragraph - 1];
    if (!target) return;
    target.dataset.evidence = '';
    target.scrollIntoView({ block: 'center' });
    return () => delete target.dataset.evidence;
  }, [chapter, paragraph, view]);

  function downloadHtml() {
    const url = URL.createObjectURL(new Blob([`${chapter.html}\n`], { type: 'text/html;charset=utf-8' }));
    const download = document.createElement('a');
    download.href = url;
    download.download = `${[chapter.number && `Chapter ${chapter.number}`, chapter.title].filter(Boolean).join(' - ').replace(/[<>:"/\\|?*]/g, '')}.html`;
    download.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function copyHtml() {
    setNotice('');
    setProblem('');
    try {
      await navigator.clipboard.writeText(chapter.html);
      setNotice('AO3 HTML copied.');
    } catch {
      setProblem('Clipboard access was unavailable. Download the HTML or select it in HTML source.');
    }
  }

  const index = chapters.findIndex(item => item.id === selected?.id);
  const adjacent = index >= 0 ? [chapters[index - 1], chapters[index + 1]] : [];
  const canDraft = chapter?.story && Number(chapter.number) >= 2 && Number.isInteger(Number(chapter.number));

  return <div className="page-content reading-page">
    <a className="text-link book-back" href={link({ page: 'library', story })}>← Fiction contents</a>
    <PageHeading title="Chapter preview" actions={chapter && <>
      <button type="button" className="secondary" onClick={copyHtml}>Copy HTML</button>
      <button type="button" className="secondary" onClick={downloadHtml}>Download HTML ↓</button>
      <a className="secondary" href={link({ page: 'editorial', story, chapter: chapter.id })}>Editorial review</a>
      {!publicBuild && canDraft && <a className="primary-button" href={link({ page: 'upload', story, chapter: chapter.id })}>Open publishing ↗</a>}
    </>}>{selected?.story}</PageHeading>
    {notice && <p className="message" role="status">{notice}</p>}
    {problem && <p className="message error" role="alert">{problem}</p>}
    {!selected ? <p className="surface empty-section">Choose a chapter in the <a href={link({ page: 'library' })}>library</a> to preview it.</p> :
      !chapter ? !problem && <p className="empty" role="status">Opening chapter…</p> : <>
        <div className="reader-toolbar">
          <div className="view-toggle" role="group" aria-label="Chapter display">
            <button type="button" aria-pressed={view === 'preview'} onClick={() => setView('preview')}>Reading view</button>
            <button type="button" aria-pressed={view === 'html'} onClick={() => setView('html')}>HTML source</button>
          </div>
          <span className="word-count">{new Intl.NumberFormat().format(chapter.wordCount)} words</span>
        </div>
        {chapter.omittedImages > 0 && <p className="message">{chapter.omittedImages} {chapter.omittedImages === 1 ? 'image was' : 'images were'} omitted from the HTML.</p>}
        <article className="paper" aria-label={chapter.title}>
          <header className="chapter-header"><p>{chapter.number ? `Chapter ${chapter.number}` : 'Imported chapter'} <span aria-hidden="true">·</span> {chapter.sourceKind}</p>
            {(view === 'html' || !startsWithChapterTitle(chapter)) && <h2>{chapter.title}</h2>}
          </header>
          {view === 'preview' ? <div className="manuscript" ref={manuscript} dangerouslySetInnerHTML={{ __html: chapter.html }} /> :
            <pre className="html-source" tabIndex={0} aria-label="AO3 HTML source"><code>{chapter.html}</code></pre>}
        </article>
        <nav className="chapter-nav" aria-label="Adjacent chapters">
          {adjacent[0] ? <a className="secondary" href={link({ page: 'preview', story, chapter: adjacent[0].id })}>← {adjacent[0].title}</a> : <span />}
          {adjacent[1] && <a className="secondary" href={link({ page: 'preview', story, chapter: adjacent[1].id })}>{adjacent[1].title} →</a>}
        </nav>
      </>}
  </div>;
}
