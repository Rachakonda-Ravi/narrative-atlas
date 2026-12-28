import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ChapterReader } from './chapter-reader.jsx';
import { Dashboard, PageHeading } from './dashboard.jsx';
import { DrivePanel } from './drive.jsx';
import { BrowserDrive } from './browser-drive.jsx';
import { FictionPage, FictionShelf } from './fiction-library.jsx';
import { PublishingPage } from './publishing.jsx';
import { Sidebar } from './sidebar.jsx';
import { updateBrowser } from './browser-storage.mjs';
import { FictionForm, workspacePath } from './workspace-records.jsx';
import { WorkspaceTools } from './workspace-tools.jsx';
import { LocalSources, useFolderMonitoring } from './local-sources.jsx';
import { publicBuild, readRoute, readTheme, routeHref, sectionNames, themes } from './navigation.mjs';
import { buildFictions, fictionKey, fictionName, groupByAct, UNFILED } from '../shared/fiction.mjs';
import './reader.css';
import './workspace.css';
import './workspace-tools.css';

const themeKey = 'narrative-atlas.theme';
const chapterKey = 'narrative-atlas.last-chapter';

function localValue(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}

function saveLocal(key, value) {
  try { localStorage.setItem(key, value); } catch { /* The selected value still works for this page. */ }
}

const initialTheme = readTheme(localValue(themeKey));
document.documentElement.dataset.theme = initialTheme;

async function api(url, options) {
  if (publicBuild) return (await import('./public-api.mjs')).publicApi(url, options);
  const response = await fetch(url, options);
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? 'The local reader could not complete the request.');
  return result;
}

function ThemeOptions({ theme, onTheme, id }) {
  return <label className="theme-select" htmlFor={id}>
    <span className="theme-label">Theme</span>
    <select id={id} value={theme} onChange={event => onTheme(event.target.value)}>
      {Object.entries(themes).map(([option, name]) => <option key={option} value={option}>{name}</option>)}
    </select>
  </label>;
}

function LocalImport({ api, onRefresh, link, story }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);

  const [title, setTitle] = useState('');
  const [draft, setDraft] = useState('');
  const [rich, setRich] = useState('');
  const [summary, setSummary] = useState('');
  async function importFiles(files) {
    if (!files.length || busy) return;
    setBusy(true);
    setError('');
    setResult(null);
    setSummary('');
    const errors = [];
    let duplicates = 0;
    for (const file of files) {
      try {
      const imported = await api('/api/chapters', { method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream', 'X-File-Name': encodeURIComponent(file.name),
          ...(story ? { 'X-Fiction': encodeURIComponent(story) } : {}) }, body: file });
      if (imported.duplicate) duplicates++;
      setResult(imported);
      } catch (problem) { errors.push(file.name + ': ' + problem.message); }
    }
    setSummary(`${files.length - errors.length} of ${files.length} processed, ${duplicates} already in the library.`);
    try { await onRefresh(); }
    catch (problem) { errors.push(problem.message); }
    finally { setBusy(false); }
    setError(errors.join(' · '));
  }

  return <section className="surface import-card">
    <h2>Import chapter files</h2><p>Choose one or more DOCX, HTML, TXT, or Google Docs HTML ZIP files{story ? ` for ${fictionName(story)}` : ''}.</p>
    <label className="drive-file">Chapter files <input type="file" multiple disabled={busy} accept=".docx,.html,.htm,.zip,.txt" onChange={event => {
      const files = Array.from(event.target.files);
      event.target.value = '';
      importFiles(files);
    }} /></label>
    <h3>Paste from Google Docs</h3>
    <p>Copy a chapter from your document. Editing the pasted text switches to plain text.</p>
    <label className="fiction-search">Chapter title<input value={title} onChange={event => setTitle(event.target.value)} /></label>
    <textarea style={{width:'100%', font:'inherit'}} rows={6} aria-label="Chapter text" value={draft}
      onChange={event => { setDraft(event.target.value); setRich(''); }}
      onPaste={event => {
        const text = event.clipboardData.getData('text/plain');
        if (!text) return;
        if (event.target.selectionEnd - event.target.selectionStart !== draft.length) return;
        event.preventDefault();
        setDraft(text);
        setRich(event.clipboardData.getData('text/html'));
      }} />
    <div className="actions"><button type="button" className="primary-button" disabled={busy || !title.trim() || !draft.trim()}
      onClick={() => importFiles([new File([rich || draft], title.trim() + (rich ? '.html' : '.txt'))])}>Import pasted chapter</button>
      <button type="button" className="secondary" disabled={busy} onClick={() => { setTitle(''); setDraft(''); setRich(''); }}>Clear text</button></div>
    {summary && <p role="status">{summary}</p>}
    {busy && <p role="status">Converting chapter…</p>}
    {error && <p className="message error" role="alert">{error}</p>}
    {result && <div className="import-result" role="status">
      <span><strong>{result.chapter.title}</strong><small>{result.reconverted ? 'Conversion updated' : result.duplicate ? 'Already in your library' : 'Imported into your library'}</small></span>
      <a className="primary-button" href={link({ page: 'preview', chapter: result.chapter.id })}>Open chapter preview →</a>
    </div>}
  </section>;
}

function App() {
  const [search, setSearch] = useState(() => window.location.search);
  const route = readRoute(search);
  const [theme, setTheme] = useState(initialTheme);
  const [layout, setLayout] = useState(() => localValue('atlas.layout') === 'top' ? 'top' : 'side');
  const [collapsed, setCollapsed] = useState(() => localValue('atlas.collapsed') === 'true');
  const [chapters, setChapters] = useState([]);
  const [fictionNames, setFictionNames] = useState([]);
  const [loading, setLoading] = useState(true);
  const [problem, setProblem] = useState('');
  const [drive, setDrive] = useState(null);
  const [drafts, setDrafts] = useState([]);
  const [plans, setPlans] = useState([]);
  const [audits, setAudits] = useState(() => new Map());
  const [auditRevision, setAuditRevision] = useState(0);
  const auditCache = useRef(new Map());
  const changeChannel = useRef(null);
  const groups = useMemo(() => buildFictions(chapters, fictionNames), [chapters, fictionNames]);
  const requested = chapters.find(chapter => chapter.id === route.chapter);
  const active = groups.has(route.story) ? route.story : requested ? fictionKey(requested) : null;
  const [sidebarStory, setSidebarStory] = useState(null);
  useEffect(() => { if (active) setSidebarStory(active); }, [active]);
  const storyChapters = useMemo(() => active ? groupByAct(groups.get(active)).flatMap(group => group.items) : [], [active, groups]);
  const featured = chapters.find(chapter => chapter.id === localValue(chapterKey)) ??
    chapters[0];
  const page = route.page;
  const requestedInStory = requested && fictionKey(requested) === active ? requested : undefined;
  const selected = requestedInStory ?? (page === 'preview' ? storyChapters[0] : undefined);
  const audit = audits.get(active);
  const link = target => routeHref(typeof target === 'string' ? { page: target } : target);

  function navigate(url) {
    const next = new URL(url, window.location.href);
    if (next.href === window.location.href) return;
    window.history.pushState(null, '', next);
    setSearch(next.search);
    const sidebar = document.querySelector('.atlas-sidebar');
    const offset = sidebar?.scrollTop;
    window.scrollTo(0, 0);
    if (sidebar) requestAnimationFrame(() => { sidebar.scrollTop = offset; });
  }

  function followInternalLink(event) {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    const anchor = event.target.closest('a[href]');
    if (!anchor || anchor.target || anchor.hasAttribute('download')) return;
    const url = new URL(anchor.href);
    if (url.origin !== window.location.origin || url.pathname !== new URL('.', location.href).pathname || url.hash) return;
    event.preventDefault();
    navigate(url);
  }

  function onRecordsChanged() {
    setAuditRevision(value => value + 1);
    changeChannel.current?.postMessage('updated');
  }

  async function refreshChapters() {
    setChapters(await api('/api/chapters'));
    changeChannel.current?.postMessage('updated');
  }
  useFolderMonitoring(api, refreshChapters);

  useEffect(() => {
    if (typeof BroadcastChannel !== 'function') return;
    const channel = new BroadcastChannel('narrative-atlas-workspace');
    changeChannel.current = channel;
    channel.onmessage = () => {
      setAuditRevision(value => value + 1);
      api('/api/chapters').then(setChapters).catch(() => {});
      api(`${workspacePath}/fictions`).then(result => setFictionNames(result.fictions)).catch(() => {});
    };
    return () => { channel.close(); changeChannel.current = null; };
  }, []);

  useEffect(() => {
    if (loading) return;
    const controller = new AbortController();
    const { signal } = controller;
    const stories = active ? [active, ...[...groups.keys()].filter(story => story !== active)] : [...groups.keys()];
    const current = new Map();
    const pending = [];
    for (const story of stories) {
      const signature = JSON.stringify([auditRevision, ...groups.get(story).map(chapter => chapter.id)]);
      const previous = auditCache.current.get(story);
      if (previous?.signature === signature) current.set(story, previous);
      else pending.push({ story, signature });
    }
    auditCache.current = current;
    setAudits(new Map(current));
    async function checkFictions() {
      for (const { story, signature } of pending) {
        await new Promise(resolve => setTimeout(resolve, 0));
        if (signal.aborted) return;
        let result;
        try { result = { report: await api(`${workspacePath}/audit?${new URLSearchParams({ story })}`, { signal }) }; }
        catch (error) { result = { error: error.message }; }
        if (signal.aborted) return;
        if (result.report) current.set(story, { signature, ...result });
        setAudits(previous => new Map(previous).set(story, result));
      }
    }
    checkFictions();
    return () => controller.abort();
  }, [active, groups, loading, auditRevision]);

  useEffect(() => {
    const onBackOrForward = () => setSearch(window.location.search);
    window.addEventListener('popstate', onBackOrForward);
    return () => window.removeEventListener('popstate', onBackOrForward);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const options = { signal: controller.signal };
    Promise.all([api('/api/chapters', options).then(setChapters), api(`${workspacePath}/fictions`, options).then(result => setFictionNames(result.fictions))]).catch(error => {
      if (error.name !== 'AbortError') setProblem(error.message);
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    api('/api/drive/status', options).then(setDrive).catch(() => {});
    api('/api/ao3/drafts', options).then(result => setDrafts(result.drafts)).catch(() => {});
    api('/api/ao3/schedule', options).then(result => setPlans(result.plans)).catch(() => {});
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      document.documentElement.dataset.theme = theme;
      document.querySelector('meta[name="theme-color"]')?.setAttribute('content',
        getComputedStyle(document.body).backgroundColor);
    };
    apply();
    media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  }, [theme]);

  useEffect(() => {
    if (page === 'preview' && selected) saveLocal(chapterKey, selected.id);
  }, [page, selected]);

  useEffect(() => {
    document.title = page === 'home' ? 'Narrative Atlas' : `${active ? `${fictionName(active)} · ` : ''}${sectionNames[page]} — Narrative Atlas`;
  }, [page, active]);

  function chooseTheme(value) {
    saveLocal(themeKey, value);
    setTheme(value);
  }

  async function deleteBook() {
    if (!active || !window.confirm(`Delete “${fictionName(active)}” and its ${storyChapters.length} chapters, notes and review history from this library? Sync will stop for folders containing this book. Original files stay in place. This cannot be undone.`)) return;
    try {
      const { sources } = await api(`${workspacePath}/fictions?${new URLSearchParams({ story: active })}`, { method: 'DELETE' });
      setPlans(items => items.filter(plan => !storyChapters.some(chapter => chapter.id === plan.chapter_id)));
      setFictionNames(names => names.filter(name => name !== active));
      setChapters(items => items.filter(item => fictionKey(item) !== active));
      navigate(link('library'));
      onRecordsChanged();
      if (sources.length) {
        await updateBrowser('local-folders', items => (items ?? []).filter(item => !sources.includes(item.id)));
        await updateBrowser('google-drive-folders', items => (items ?? []).filter(item => !sources.includes(item.source)));
      }
      try { localStorage.removeItem('atlas:ao3:' + active); } catch {}
    } catch (error) { setProblem(error.message); }
  }

  return <div className="atlas-app" data-layout={layout} data-collapsed={collapsed} onClick={followInternalLink}>
    <a className="skip-link" href="#atlas-main">Skip to content</a>
    <Sidebar {...{ page, active, groups, link, layout }} sidebarStory={active ?? (groups.has(sidebarStory) ? sidebarStory : null)} chapter={selected?.id} />
    <div className="atlas-body">
      <header className="atlas-topbar">
        <button type="button" className="secondary layout-toggle" aria-expanded={!collapsed} onClick={() => {
          saveLocal('atlas.collapsed', String(!collapsed));
          setCollapsed(!collapsed);
        }}>{collapsed ? 'Show' : 'Hide'} {layout === 'top' ? 'tabs' : 'sidebar'}</button>
        <nav className="breadcrumbs" aria-label="Breadcrumb"><a href="./">Workspace</a><span aria-hidden="true">/</span>
          {active && page !== 'library' && <><a href={link({ page: 'library', story: active })}>{fictionName(active)}</a><span aria-hidden="true">/</span></>}
          <span aria-current="page">{active && page === 'library' ? fictionName(active) : sectionNames[page]}</span></nav>
        <div className="topbar-right"><span className="local"><i aria-hidden="true" />Local library</span><ThemeOptions id="topbar-theme" theme={theme} onTheme={chooseTheme} /></div>
      </header>
      <main id="atlas-main" className="atlas-main" tabIndex={-1}>
        {problem && <p className="message error" role="alert">{problem}</p>}
        {active && page !== 'continuity' && Boolean(audit?.report && (audit.report.findings.length || audit.report.grammar)) && <div className="continuity-banner" role="status">
          <a href={link({ page: 'continuity', story: active })}>{audit.report.findings.length + audit.report.grammar} chapter and reference findings to review →</a></div>}
        {audit?.error && ['continuity', 'timeline', 'characters'].includes(page) && <p className="message error" role="alert">{audit.error}</p>}
        {page === 'home' ? <Dashboard {...{ chapters, groups, featured, drive, drafts, plans, link, loading, audits }} /> :
          page === 'library' ? loading ? <p className="empty" role="status">Opening library…</p> :
            active ? <FictionPage key={active} story={active} chapters={storyChapters} link={link} onDelete={deleteBook} /> : <FictionShelf groups={groups} link={link}>
              <FictionForm api={api} onCreated={title => { setFictionNames(previous => [...previous, title]); navigate(link({ page: 'library', story: title })); }} />
            </FictionShelf> :
          page === 'import' ? <div className="page-content">
            <PageHeading title="Import chapters">Add one chapter per document. Open it in Chapter preview after import.</PageHeading>
            <nav className="page-tabs" aria-label="Import sources">
              <a aria-current={route.source === 'local' ? 'page' : undefined} href={link({ page: 'import', story: active })}>Local file</a>
              <a aria-current={route.source === 'drive' ? 'page' : undefined} href={link({ page: 'import', source: 'drive', story: active })}>Google Drive</a>
            </nav>
            {route.source === 'drive' ? publicBuild ? <><BrowserDrive onRefresh={refreshChapters} link={link} /><LocalImport api={api} onRefresh={refreshChapters} link={link} story={active === UNFILED ? undefined : active} /></> :
              <DrivePanel chapters={chapters} api={api} story={active === UNFILED ? undefined : active} onRefresh={refreshChapters}
                onRead={id => navigate(link({ page: 'preview', chapter: id }))} /> :
              <><LocalSources api={api} onRefresh={refreshChapters} /><LocalImport api={api} onRefresh={refreshChapters} link={link} story={active === UNFILED ? undefined : active} /></>}
          </div> :
          page === 'preview' ? loading ? <p className="empty" role="status">Opening chapter…</p> :
            active ? <ChapterReader key={`${selected?.id ?? active}:${route.paragraph ?? ''}`} {...{ selected, api, link }} chapters={storyChapters} story={active} paragraph={route.paragraph} /> :
              <FictionShelf groups={groups} link={link} title="Chapter preview" purpose="preview" /> :
          page === 'upload' ? loading ? <p className="empty" role="status">Opening publishing…</p> :
            active ? <PublishingPage key={active} {...{ selected, drafts, plans, api, link }} chapters={storyChapters} story={active} tab={route.tab}
              onRefresh={async () => setPlans((await api('/api/ao3/schedule')).plans)} /> :
              <FictionShelf groups={groups} link={link} title="Publishing" purpose="upload" tab={route.tab} /> :
          page === 'settings' ? <div className="page-content"><PageHeading title="Settings">Set up the workspace on this device.</PageHeading>
            <section className="surface settings-card"><h2>Appearance</h2><p>System follows the device’s light or dark setting.</p>
              <ThemeOptions id="settings-theme" theme={theme} onTheme={chooseTheme} />
              <label className="theme-select">Navigation
                <select value={layout} onChange={event => {
                  setLayout(event.target.value);
                  saveLocal('atlas.layout', event.target.value);
                  setCollapsed(false);
                  saveLocal('atlas.collapsed', 'false');
                }}><option value="side">Sidebar</option><option value="top">Top tabs</option></select>
              </label></section>
            <section className="surface settings-card"><h2>Connections</h2>
              <div className="actions"><a className="secondary" href={link({ page: 'import', source: 'drive' })}>Google Drive</a>{!publicBuild && <a className="secondary" href={link('upload')}>AO3 publishing</a>}</div></section>
          </div> : <WorkspaceTools {...{ page, groups, route, api, link, loading, onRecordsChanged }} name={sectionNames[page]} story={active}
            audit={audit?.report} auditError={audit?.error} chapters={storyChapters} allChapters={chapters} onChapterSaved={refreshChapters} />}
      </main>
    </div>
  </div>;
}

createRoot(document.getElementById('root')).render(<App />);
