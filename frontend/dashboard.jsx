import React from 'react';
import { fictionName } from '../shared/fiction.mjs';
import { publicBuild } from './navigation.mjs';

const numbers = new Intl.NumberFormat();

export function PageHeading({ title, children, actions }) {
  return <div className="page-heading"><div><h1>{title}</h1>{children && <p>{children}</p>}</div>{actions && <div className="actions">{actions}</div>}</div>;
}

function Task({ glyph, title, description, link, target }) {
  return <a className="task-card" href={link(target)}>
    <span className="task-icon" aria-hidden="true">{glyph}</span><span><strong>{title}</strong><small>{description}</small></span><span className="card-arrow" aria-hidden="true">↗</span>
  </a>;
}

export function Dashboard({ chapters, groups, featured, drive, drafts, plans, link, loading, audits }) {
  const verified = drafts.filter(record => record.review_url).length;
  const pending = drafts.length - verified;
  return <div className="page-content dashboard">
    <section className="dashboard-hero" aria-labelledby="home-heading">
      <div className="hero-text"><h1 id="home-heading">Prepare your next AO3 chapter</h1>
        <p>Bring in chapters you write, review grammar and continuity, and prepare uploads for Archive of Our Own.</p>
        <div className="actions"><a className="primary-button" href={link({ page: 'import' })}>Import a chapter <span aria-hidden="true">↓</span></a>
          <a className="quiet-button" href={link({ page: 'library' })}>Open library <span aria-hidden="true">↗</span></a></div>
      </div>
      {featured && <a className="hero-chapter" href={link({ page: 'preview', chapter: featured.id })}>
        <span className="hero-chapter-label">Chapter preview <span aria-hidden="true">↗</span></span>
        <strong>{featured.title}</strong><small>{[featured.story, featured.number && `Chapter ${featured.number}`].filter(Boolean).join(' · ')}</small>
      </a>}
    </section>

    <section className="workspace-metrics" aria-label="Workspace totals">
      <div><strong>{loading ? '—' : numbers.format(groups.size)}</strong><span>Story collections</span></div>
      <div><strong>{loading ? '—' : numbers.format(chapters.length)}</strong><span>Local chapters</span></div>
      <div><strong>{loading ? '—' : numbers.format(chapters.reduce((sum, chapter) => sum + chapter.wordCount, 0))}</strong><span>Words in library</span></div>
      {!publicBuild && <div><strong>{numbers.format(verified)}</strong><span>Verified AO3 drafts</span></div>}
    </section>

    <div className="dashboard-grid">
      <section aria-labelledby="chapter-workflow-title">
        <h2 id="chapter-workflow-title">Chapter workflow</h2>
        <div className="task-list">
          <Task glyph="↓" title="Import" description="Bring in chapters from local files or Google Drive." link={link} target={{ page: 'import' }} />
          <Task glyph="◫" title="Chapter preview" description="Read the formatted chapter or inspect its AO3 HTML." link={link} target={{ page: 'preview', chapter: featured?.id }} />
          <Task glyph="✓" title="Editorial Studio" description="Check the text or compare saved revisions." link={link} target={{ page: 'editorial' }} />
          <Task glyph="↗" title="Publishing" description="Prepare AO3 drafts or FanFiction.Net uploads." link={link} target={{ page: 'upload' }} />
        </div>
      </section>
      <section aria-labelledby="connections-title">
        <h2 id="connections-title">Connections and releases</h2>
        <div className="connection-card">
          <div><span><strong>Google Drive</strong><small>Chapter import</small></span><a href={link({ page: 'import', source: 'drive' })} className="status-tag">{drive ? drive.connected ? 'Connected' : 'Set up' : 'Check connection'}</a></div>
          <div><span><strong>AO3 publishing</strong><small>{pending ? `${pending} unverified draft attempts` : 'Chapter drafts and release plans'}</small></span>
            <a href={link({ page: 'upload' })} className="status-tag">Open</a></div>
          <div><span><strong>Release schedule</strong><small>Local release plans</small></span><a href={link({ page: 'upload', tab: 'schedule' })} className="status-tag">{plans.length ? `${plans.length} planned` : 'Open'}</a></div>
        </div>
      </section>
    </div>

    <section aria-labelledby="story-collections-title" className="dashboard-stories">
      <div className="section-heading"><h2 id="story-collections-title">Story collections</h2><a className="text-link" href={link({ page: 'library' })}>View library →</a></div>
      {!groups.size && <p className="surface empty-section">Import a chapter to start a story collection.</p>}
      <div className="story-grid">{[...groups].map(([story, items]) => {
        const result = audits.get(story);
        const report = result?.report;
        const count = report && report.findings.length + report.grammar;
        return <div key={story}>
          <a className="story-tile" href={link({ page: 'library', story })}>
            <span className="story-mark" aria-hidden="true">{fictionName(story)[0]}</span><span><strong>{fictionName(story)}</strong><small>{items.length} local {items.length === 1 ? 'chapter' : 'chapters'}</small></span><span className="card-arrow" aria-hidden="true">↗</span>
          </a>
          {items.length > 0 && <div className="story-check-status">
            {report ? <a className="text-link" href={link({ page: 'continuity', story })}>{count ? `${count} ${count === 1 ? 'finding' : 'findings'} to review` : 'No findings from local checks'} →</a> :
              result?.error ? <a className="text-link" href={link({ page: 'continuity', story })}>Check results unavailable →</a> : <small>Checking chapters…</small>}
          </div>}
        </div>;
      })}</div>
    </section>
    <footer className="actions"><a className="text-link" href="https://github.com/Rachakonda-Ravi/narrative-atlas">Source code and setup</a><a className="text-link" href="./privacy.html">Privacy policy</a><a className="text-link" href="./terms.html">Terms of use</a></footer>
  </div>;
}

