import React, { useEffect, useState } from 'react';

const drivePath = '/api/drive';
const initialUrl = new URL(window.location.href);
const defaultFolderKey = 'narrative-atlas.default-drive-folder';

function readDefaultFolder() {
  try { return JSON.parse(localStorage.getItem(defaultFolderKey)); } catch { return null; }
}

function jsonPost(body = {}) {
  return { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
}

function BrowseDrivePanel({ api, chapters, onRead, onRefresh }) {
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(() => initialUrl.searchParams.get('driveMode') !== 'folder' && initialUrl.searchParams.get('drive') === 'failed' ? initialUrl.searchParams.get('message') ?? 'Google sign-in did not finish.' : '');
  const [notice, setNotice] = useState(() => initialUrl.searchParams.get('driveMode') !== 'folder' && initialUrl.searchParams.get('drive') === 'connected' ? 'Google Drive is connected.' : '');
  const [query, setQuery] = useState('');
  const [results, setResults] = useState(null);
  const [folderView, setFolderView] = useState(null);
  const [trail, setTrail] = useState([]);
  const [selected, setSelected] = useState(new Set());
  const [issues, setIssues] = useState({});
  const [defaultFolder, setDefaultFolder] = useState(readDefaultFolder);
  const [startFolder, setStartFolder] = useState(false);
  const [monitored, setMonitored] = useState([]);

  useEffect(() => {
    let active = true;
    const load = () => api('/api/folders/drive').then(result => { if (active) setMonitored(result.folders); }).catch(() => {});
    load();
    const refresh = setInterval(load, 3000);
    return () => { active = false; clearInterval(refresh); };
  }, [api]);

  useEffect(() => {
    const controller = new AbortController();
    api(`${drivePath}/status`, { signal: controller.signal }).then(setStatus).catch(error => {
      if (error.name !== 'AbortError') setProblem(error.message);
    });
    return () => controller.abort();
  }, [api]);

  async function run(action) {
    setBusy(true);
    setProblem('');
    setNotice('');
    try { await action(); }
    catch (error) { setProblem(error.message); }
    finally { setBusy(false); }
  }

  async function configure(event) {
    const [file] = event.target.files;
    event.target.value = '';
    if (!file) return;
    await run(async () => {
      if (file.size > 16384) throw new Error('Choose the Google Desktop app OAuth client JSON.');
      let input;
      try { input = JSON.parse(await file.text()); }
      catch { throw new Error('The selected file is not valid JSON.'); }
      const saved = await api(`${drivePath}/client`, jsonPost(input));
      setStatus(previous => ({ ...previous, ...saved }));
      setNotice('Desktop client saved. Connect Google Drive to continue.');
    });
  }

  async function openFolder(folder, path) {
    const key = folder.resourceKey ? `?${new URLSearchParams({ key: folder.resourceKey })}` : '';
    const view = await api(`${drivePath}/folders/${encodeURIComponent(folder.id)}${key}`);
    setFolderView(view);
    setTrail([...path, view.folder]);
    setSelected(new Set());
    setIssues({});
  }

  useEffect(() => {
    if (!status?.connected || startFolder) return;
    setStartFolder(true);
    run(() => openFolder(defaultFolder ?? { id: 'root' }, []));
  }, [status?.connected, startFolder, defaultFolder]);

  function chooseDefault(folder) {
    setDefaultFolder(folder);
    try {
      if (folder) localStorage.setItem(defaultFolderKey, JSON.stringify({ id: folder.id, name: folder.name, resourceKey: folder.resourceKey }));
      else localStorage.removeItem(defaultFolderKey);
    } catch { /* The default can still be used while this page is open. */ }
  }

  function search(event) {
    event.preventDefault();
    return run(async () => {
      const found = await api(`${drivePath}/folders?${new URLSearchParams({ search: query.trim() })}`);
      setFolderView(null);
      setResults(found);
      setTrail([]);
      setSelected(new Set());
      setIssues({});
      if (found.direct) await openFolder(found.folders[0], []);
    });
  }

  function importSelected() {
    return run(async () => {
      const batch = folderView.chapters.filter(file => selected.has(file.id));
      const failures = {};
      let imported = 0;
      let existing = 0;
      for (const file of batch) {
        try {
          const outcome = await api(`${drivePath}/import`, jsonPost({ folderId: folderView.folder.id, folderKey: folderView.folder.resourceKey,
            fileId: file.id, fileKey: file.resourceKey, expectedVersion: file.version,
            folderParents: trail.slice(0, -1).map(folder => ({ id: folder.id, key: folder.resourceKey })) }));
          if (outcome.duplicate) existing++;
          else imported++;
        } catch (error) {
          failures[file.id] = error.message;
        }
      }
      setIssues(failures);
      setSelected(new Set(Object.keys(failures)));
      await onRefresh();
      const parts = [];
      if (imported) parts.push(`${imported} imported`);
      if (existing) parts.push(`${existing} already in the library`);
      if (Object.keys(failures).length) parts.push(`${Object.keys(failures).length} couldn’t be imported`);
      setNotice(parts.join(' · '));
    });
  }

  const byRevision = new Map(chapters.filter(chapter => chapter.driveSource).map(chapter =>
    [`${chapter.driveSource.fileId}:${chapter.driveSource.version}`, chapter.id]));

  return <section className="drive-panel">
    {problem && <p className="message error" role="alert">{problem}</p>}
    {notice && <p className="message" role="status">{notice}</p>}
    {!status ? !problem && <p role="status">Checking Drive connection…</p> : !status.connected ? <div className="drive-card">
      <h1>Connect Google Drive</h1>
      <p>Find a story folder, then choose the chapters to save in this local library. Google asks for read access to Drive. The reader imports only the chapters you select.</p>
      <p className="drive-help">Use Chrome or another regular browser for Google sign-in.</p>
      {!status.configured ? <p>Google sign-in is awaiting the app publisher’s Drive client configuration.</p> :
        <button type="button" className="drive-primary" disabled={busy} onClick={() => run(async () => {
          const { url } = await api(`${drivePath}/connect`, jsonPost());
          window.location.assign(url);
        })}>Sign in with Google</button>}
      {status.privateSetup && <details className="drive-help"><summary>Developer setup for this copy</summary>
        <label className="drive-file">Desktop client JSON<input type="file" accept=".json,application/json" disabled={busy} onChange={configure} /></label>
      </details>}
    </div> : <div className="drive-card">
      <div className="drive-card-heading"><h1>Browse Google Drive</h1>
        <button type="button" className="secondary" disabled={busy} onClick={() => run(async () => {
          setStatus(await api(`${drivePath}/disconnect`, jsonPost()));
          setResults(null);
          setFolderView(null);
          setTrail([]);
          setStartFolder(false);
          chooseDefault(null);
          setSelected(new Set());
          setIssues({});
        })}>Disconnect from reader</button>
      </div>
      <div className="actions worktool-actions">
        <button type="button" className="secondary" disabled={busy} onClick={() => run(() => openFolder({ id: 'root' }, []))}>My Drive</button>
        {defaultFolder && <button type="button" className="secondary" disabled={busy} onClick={() => run(() => openFolder(defaultFolder, []))}>{defaultFolder.name}</button>}
      </div>
      <p className="drive-help">The current connection has read-only Drive access. A default folder sets the starting location.</p>
      <form className="drive-search" onSubmit={search}>
        <label htmlFor="drive-folder-query">Start of folder name or Google Drive folder link</label>
        <div><input id="drive-folder-query" value={query} onChange={event => setQuery(event.target.value)} placeholder="Folder name or link" maxLength={500} />
          <button type="submit" className="secondary" disabled={busy || !query.trim()}>Find folder</button></div>
      </form>
      {busy && <p className="drive-help" role="status">Working with Google Drive…</p>}
      {!folderView && results && <div className="drive-results">
        {results.truncated && <p className="drive-help">Refine the folder search to see more matches.</p>}
        {results.folders.length ? results.folders.map(folder => <button type="button" className="secondary drive-folder" key={folder.id} disabled={busy}
          onClick={() => run(() => openFolder(folder, []))}>{folder.name} →</button>) : <p>No folders matched. Try the start of the full folder name or paste its link.</p>}
      </div>}
      {folderView && <section className="drive-results" aria-label="Drive folder contents">
        <nav className="drive-path" aria-label="Drive folder path">
          {results && <button type="button" className="secondary" disabled={busy} onClick={() => { setFolderView(null); setTrail([]); setSelected(new Set()); }}>Search results</button>}
          {trail.map((folder, index) => index === trail.length - 1 ? <span key={folder.id} aria-current="location">{folder.name}</span> :
            <button type="button" className="secondary" key={folder.id} disabled={busy} onClick={() => run(() => openFolder(folder, trail.slice(0, index)))}>{folder.name}</button>)}
          <button type="button" className="secondary" disabled={busy} onClick={() => run(() => openFolder(folderView.folder, trail.slice(0, -1)))}>Refresh</button>
          <button type="button" className="secondary" disabled={busy} onClick={() => chooseDefault(defaultFolder?.id === folderView.folder.id ? null : folderView.folder)}>
            {defaultFolder?.id === folderView.folder.id ? 'Clear default folder' : 'Open this folder by default'}
          </button>
          <button type="button" className="drive-primary" disabled={busy} onClick={() => run(async () => {
            const folder = folderView.folder;
            await api('/api/folders/drive', jsonPost({ folderId: folder.id, name: folder.name, key: folder.resourceKey }));
            setMonitored((await api('/api/folders/drive')).folders);
            setNotice('Folder sync started. It includes every subfolder.');
          })}>Import and sync this folder</button>
        </nav>
        {folderView.folders.map(folder => <button type="button" className="secondary drive-folder" key={folder.id} disabled={busy}
          onClick={() => run(() => openFolder(folder, trail))}>{folder.name} →</button>)}
        {folderView.truncated && <p className="drive-help">This folder has more than 1,000 matches. Open a smaller subfolder to browse the rest.</p>}
        {folderView.chapters.length ? <><div className="drive-card-heading drive-import-heading">
          <h2>Documents</h2>
          <button type="button" className="drive-primary" disabled={busy || selected.size === 0} onClick={importSelected}>Import selected{selected.size ? ` (${selected.size})` : ''}</button>
        </div><ul className="drive-files">
          {[...folderView.chapters].sort((a, b) => (Number(a.number ?? Infinity) - Number(b.number ?? Infinity)) || a.title.localeCompare(b.title)).map(file => {
            const localId = byRevision.get(`${file.id}:${file.version}`);
            return <li key={file.id}>
              <label><input type="checkbox" disabled={busy || Boolean(localId) || file.capabilities?.canDownload === false} checked={selected.has(file.id)} onChange={event => {
                const checked = event.target.checked;
                setSelected(current => {
                  const updated = new Set(current);
                  if (checked) updated.add(file.id); else updated.delete(file.id);
                  return updated;
                });
              }} /><span>{file.name}<small>{file.format}{!file.number && ' · Unnumbered'}{file.capabilities?.canDownload === false && ' · Download restricted'}</small></span></label>
              {localId && <button type="button" className="secondary" onClick={() => onRead(localId)}>Open in reader</button>}
              {issues[file.id] && <p role="alert">{issues[file.id]}</p>}
            </li>;
          })}
        </ul></> : <p>No Google Docs or DOCX files in this folder.</p>}
      </section>}
      {monitored.length > 0 && <section className="drive-results"><h3>Synced Drive folders</h3><ul className="worktool-entry-list">{monitored.map(folder => <li key={folder.id}>
        <strong>{folder.name}</strong><small>{folder.syncing ? 'Scanning folder and subfolders…' : `${folder.count ?? 0} chapters`}</small>
        {folder.failures?.map(message => <small key={message}>{message}</small>)}</li>)}</ul></section>}
    </div>}
  </section>;
}

function FolderDrivePanel({ api, chapters, story, onRead, onRefresh }) {
  const base = `${drivePath}/picker`;
  const [status, setStatus] = useState(null);
  const [items, setItems] = useState(null);
  const [folder, setFolder] = useState(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(() => initialUrl.searchParams.get('driveMode') === 'folder' && initialUrl.searchParams.get('drive') === 'failed' ? initialUrl.searchParams.get('message') : '');
  const [selected, setSelected] = useState(new Set());
  const [issues, setIssues] = useState({});
  const [notice, setNotice] = useState('');

  async function loadFolder(item, options) {
    const key = item.resourceKey ? `?${new URLSearchParams({ key: item.resourceKey })}` : '';
    setFolder(await api(`${base}/folders/${encodeURIComponent(item.id)}${key}`, options));
    setSelected(new Set());
  }

  useEffect(() => {
    const controller = new AbortController();
    const options = { signal: controller.signal };
    (async () => {
      try {
        const current = (await api(`${drivePath}/status`, options)).picker;
        setStatus(current);
        if (!current.connected) return;
        const result = await api(`${base}/selection`, options);
        setItems(result);
        if (result.folders.length === 1 && result.chapters.every(chapter => chapter.parents?.includes(result.folders[0].id))) await loadFolder(result.folders[0], options);
      } catch (error) { if (error.name !== 'AbortError') setProblem(error.message); }
    })();
    return () => controller.abort();
  }, [api, base]);

  async function run(action) {
    setBusy(true);
    setProblem('');
    setNotice('');
    try { await action(); } catch (error) { setProblem(error.message); }
    finally { setBusy(false); }
  }

  function authorize(folders) {
    run(async () => {
      const { url } = await api(`${base}/connect`, jsonPost({ folders, story, folderId: folder?.folder.id }));
      window.location.assign(url);
    });
  }

  const view = folder ?? items;
  const byRevision = new Map(chapters.filter(chapter => chapter.driveSource).map(chapter =>
    [`${chapter.driveSource.fileId}:${chapter.driveSource.version}`, chapter.id]));

  function importFiles() {
    run(async () => {
      const errors = {};
      let saved = 0;
      for (const file of view.chapters.filter(item => selected.has(item.id))) {
        try {
          await api(`${base}/import`, jsonPost({ fileId: file.id, fileKey: file.resourceKey, expectedVersion: file.version,
            ...(folder ? { folderId: folder.folder.id, folderKey: folder.folder.resourceKey } : {}), ...(story ? { story } : {}) }));
          saved++;
        } catch (error) { errors[file.id] = error.message; }
      }
      setSelected(new Set(Object.keys(errors)));
      setIssues(errors);
      if (saved) { await onRefresh(); setNotice(`${saved} ${saved === 1 ? 'chapter ready' : 'chapters ready'} in the local library.`); }
    });
  }

  return <section className="drive-panel">
    {problem && <p className="message error" role="alert">{problem}</p>}
    {notice && <p className="message" role="status">{notice}</p>}
    <div className="drive-card">
      <h2>{folder?.folder.name ?? 'Choose a folder'}</h2>
      <p>Use Google’s picker to find the story folder and grant access to the chapters you select.</p>
      {!status && !problem && <p role="status">Checking folder access…</p>}
      {status && !status.configured && <p>Google sign-in is awaiting the app publisher’s Drive client configuration.</p>}
      {status?.configured && <div className="actions">
        <button type="button" className="drive-primary" disabled={busy} onClick={() => authorize(!folder)}>{folder ? 'Choose chapter files' : status.connected ? 'Open Google Picker' : 'Sign in and choose a folder'}</button>
        {folder && <button type="button" className="secondary" onClick={() => { setFolder(null); setSelected(new Set()); }}>Picker selection</button>}
        {status.connected && <button type="button" className="secondary" disabled={busy} onClick={() => run(async () => {
          setStatus(await api(`${base}/disconnect`, jsonPost())); setItems(null); setFolder(null); setSelected(new Set()); setIssues({});
        })}>Disconnect folder access</button>}
      </div>}
      {view?.folders?.length > 0 && !folder && <div className="drive-results">{view.folders.map(item => <button key={item.id} type="button" className="secondary drive-folder" disabled={busy}
        onClick={() => run(() => loadFolder(item))}>{item.name} →</button>)}</div>}
      {folder && !view.chapters.length && <p>Choose chapter files in Google Picker to grant access to their contents. Selecting a folder alone does not grant access to its files.</p>}
      {items?.unavailable > 0 && <p className="drive-help">Some items could not be opened. Reselect those items in Google Picker.</p>}
      {view?.chapters.length > 0 && <section className="drive-results"><div className="drive-card-heading"><h3>Chapter documents</h3>
        <button type="button" className="drive-primary" disabled={busy || !selected.size} onClick={importFiles}>Import selected{selected.size ? ` (${selected.size})` : ''}</button></div>
        <ul className="drive-files">{view.chapters.map(file => {
          const localId = byRevision.get(`${file.id}:${file.version}`);
          return <li key={file.id}><label><input type="checkbox" checked={selected.has(file.id)} disabled={busy || Boolean(localId) || file.capabilities?.canDownload === false}
            onChange={event => { const checked = event.target.checked; setSelected(previous => { const next = new Set(previous); if (checked) next.add(file.id); else next.delete(file.id); return next; }); }} />{file.name}</label>
            {localId && <button type="button" className="secondary" onClick={() => onRead(localId)}>Open in reader</button>}
            {issues[file.id] && <p role="alert">{issues[file.id]}</p>}</li>;
        })}</ul>
      </section>}
    </div>
  </section>;
}

export function DrivePanel(props) {
  const [mode, setMode] = useState(() => initialUrl.searchParams.has('drive') ? initialUrl.searchParams.get('driveMode') ?? 'browse' : null);

  useEffect(() => {
    const url = new URL(window.location.href);
    if (!url.searchParams.has('drive')) return;
    for (const key of ['drive', 'driveMode', 'message']) url.searchParams.delete(key);
    url.searchParams.set('page', 'import');
    url.searchParams.set('source', 'drive');
    window.history.replaceState(null, '', url);
  }, []);

  return <>
    <div className="drive-modes" aria-label="Google Drive access">
      <button type="button" className="surface drive-mode" aria-pressed={mode === 'folder'} onClick={() => setMode('folder')}>
        <strong>Choose a folder</strong><span>Find a folder in Google Picker and grant access to selected chapters.</span></button>
      <button type="button" className="surface drive-mode" aria-pressed={mode === 'browse'} onClick={() => setMode('browse')}>
        <strong>Browse Drive</strong><span>Open My Drive with read-only access to folders and files.</span></button>
    </div>
    {mode === 'folder' && <FolderDrivePanel {...props} />}
    {mode === 'browse' && <BrowseDrivePanel {...props} />}
  </>;
}
