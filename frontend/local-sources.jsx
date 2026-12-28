import React, { useEffect, useRef, useState } from 'react';
import { chapterFile, localChapterFile } from '../shared/folder-import.mjs';
import { readBrowser, updateBrowser } from './browser-storage.mjs';
import { jsonRequest } from './workspace-records.jsx';

const base = '/api/folders/local';
const key = 'local-folders';
const openScans = new Set();

async function walk(directory, prefix, files) {
  for await (const entry of directory.values()) {
    const path = `${prefix}/${entry.name}`;
    if (entry.kind === 'directory') await walk(entry, path, files);
    else if (chapterFile.test(entry.name) && localChapterFile.test(entry.name)) files.push({ path, file: await entry.getFile() });
  }
}

async function scan(folder, api, supplied) {
  if (openScans.has(folder.id)) return null;
  openScans.add(folder.id);
  try {
    const files = supplied ?? [];
    if (!supplied) {
      if (await folder.handle.queryPermission({ mode: 'read' }) !== 'granted') return { ...folder, permission: true };
      await walk(folder.handle, folder.name, files);
    }
    if (files.length > 10000) throw new Error('Choose a folder with fewer than 10,000 chapter files.');
    const endpoint = `${base}/${encodeURIComponent(folder.id)}`;
    const { entries } = await api(endpoint);
    const previous = new Map(entries.map(entry => [entry.path, entry]));
    let changed = files.length !== previous.size;
    const errors = [];
    for (const { path, file } of files) {
      const revision = `${file.lastModified}:${file.size}`;
      if (previous.get(path)?.revision === revision) continue;
      try {
        await api(`${endpoint}/file`, { method: 'POST', headers: {
          'Content-Type': 'application/octet-stream', 'X-Relative-Path': encodeURIComponent(path), 'X-Source-Revision': revision,
        }, body: file });
        changed = true;
      } catch (error) { errors.push(`${file.name}: ${error.message}`); }
    }
    const { count } = await api(`${endpoint}/commit`, jsonRequest('POST', { paths: files.map(entry => entry.path) }));
    return { ...folder, permission: false, count, errors: errors.slice(0, 8), changed };
  } finally { openScans.delete(folder.id); }
}

function saveFolder(folder, background = false) {
  return updateBrowser(key, (existing = []) => {
    if (background && !existing.some(item => item.id === folder.id)) return existing;
    return [...existing.filter(item => item.id !== folder.id), folder];
  });
}

export function useFolderMonitoring(api, onRefresh) {
  const callback = useRef(onRefresh);
  callback.current = onRefresh;
  useEffect(() => {
    let running = false;
    let stopped = false;
    let driveStamp;
    async function refresh() {
      if (running || document.hidden) return;
      running = true;
      try {
        let changed = false;
        for (const folder of await readBrowser(key) ?? []) {
          if (stopped) return;
          if (!folder.handle) continue;
          try {
            const updated = await scan(folder, api);
            if (updated) { changed ||= Boolean(updated.changed); await saveFolder(updated, true); }
          } catch (error) { await saveFolder({ ...folder, errors: [error.message], changed: false }, true); }
        }
        const drive = await api('/api/folders/drive').catch(() => null);
        const stamp = drive?.folders.filter(folder => folder.checkedAt).map(folder => folder.checkedAt).join('/');
        if (!stopped && (changed || Boolean(stamp && stamp !== driveStamp))) await callback.current();
        driveStamp = stamp;
      } finally { running = false; }
    }
    const sync = () => { void refresh().catch(() => {}); };
    const timer = setInterval(sync, 15_000);
    document.addEventListener('visibilitychange', sync);
    sync();
    return () => { stopped = true; clearInterval(timer); document.removeEventListener('visibilitychange', sync); };
  }, [api]);
}

export function LocalSources({ api, onRefresh }) {
  const [folders, setFolders] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const manual = useRef(null);
  const canWatch = typeof window.showDirectoryPicker === 'function';

  useEffect(() => {
    const read = () => { readBrowser(key).then(value => setFolders(value ?? [])).catch(problem => setError(problem.message)); };
    read();
    const timer = setInterval(read, 3000);
    return () => clearInterval(timer);
  }, []);

  async function run(action) {
    setError(''); setBusy(true);
    try { await action(); }
    catch (problem) { if (problem.name !== 'AbortError') setError(problem.message); }
    finally { setBusy(false); }
  }

  async function refresh(folder, supplied) {
    const result = await scan(folder, api, supplied);
    if (!result) return;
    setFolders(await saveFolder(result));
    await onRefresh();
  }

  function choose() {
    run(async () => {
      const handle = await window.showDirectoryPicker({ mode: 'read' });
      const existing = await readBrowser(key) ?? [];
      let folder;
      for (const item of existing) {
        if (item.handle && await handle.isSameEntry(item.handle)) { folder = item; break; }
      }
      if (!folder) folder = { ...(await api(base, jsonRequest('POST', {}))), name: handle.name };
      await refresh({ ...folder, handle });
    });
  }

  function snapshots(event) {
    const originals = [...event.target.files];
    event.target.value = '';
    if (!originals.length) return;
    run(async () => {
      const name = originals[0].webkitRelativePath.split('/')[0];
      const files = originals.filter(file => chapterFile.test(file.name) && localChapterFile.test(file.name)).map(file => ({ file, path: file.webkitRelativePath }));
      const existing = (await readBrowser(key) ?? []).find(item => !item.handle && item.name === name);
      const folder = existing ?? { ...(await api(base, jsonRequest('POST', {}))), name };
      await refresh(folder, files);
    });
  }

  return <section className="surface import-card folder-panel"><h2>Local folders</h2>
    <p>Import files named Chapter from the folder and every subfolder.</p>
    <div className="actions"><button type="button" className="primary-button" disabled={busy} onClick={canWatch ? choose : () => manual.current.click()}>Choose local folder</button>
      {canWatch && <button type="button" className="secondary" disabled={busy} onClick={() => manual.current.click()}>Import a folder snapshot</button>}
      <input hidden type="file" webkitdirectory="" ref={manual} onChange={snapshots} /></div>
    {busy && <p role="status">Scanning the folder…</p>}
    {error && <p className="message error" role="alert">{error}</p>}
    {folders.length > 0 && <ul className="worktool-entry-list">{folders.map(folder => <li key={folder.id}><strong>{folder.name}</strong>
      <small>{folder.count ?? 0} chapters · {folder.permission ? 'Folder permission needed' : folder.handle ? 'Syncs while this app is open' : 'Folder snapshot'}</small>
      {folder.handle && <button type="button" className="secondary" disabled={busy} onClick={() => run(async () => {
        if (await folder.handle.requestPermission({ mode: 'read' }) === 'granted') await refresh(folder);
      })}>{folder.permission ? 'Allow folder access' : 'Sync now'}</button>}
      {folder.errors?.map(message => <small key={message}>{message}</small>)}</li>)}</ul>}
  </section>;
}
