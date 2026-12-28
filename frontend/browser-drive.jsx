import React, { useEffect, useState } from 'react';
import { chapterFile } from '../shared/folder-import.mjs';
import { publicApi } from './public-api.mjs';
import { readBrowser, updateBrowser } from './browser-storage.mjs';
import { jsonRequest } from './workspace-records.jsx';

const clientId = import.meta.env.VITE_NARRATIVE_ATLAS_GOOGLE_CLIENT_ID;
const testing = import.meta.env.VITE_NARRATIVE_ATLAS_GOOGLE_TESTING === 'true';
const folderMime = 'application/vnd.google-apps.folder';
const docMime = 'application/vnd.google-apps.document';
const wordMime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const tracksKey = 'google-drive-folders';
const scope = 'https://www.googleapis.com/auth/drive.readonly';
const driveRoot = { id: 'root', name: 'My Drive' };
const fileLimit = 12 * 1024 * 1024;
let access;
let identity;
let timer;
let latestListener;
const running = new Set();

function googleIdentity() {
  identity ??= new Promise((resolve, reject) => {
    if (window.google?.accounts?.oauth2) return resolve(window.google.accounts.oauth2);
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.onload = () => window.google?.accounts?.oauth2 ? resolve(window.google.accounts.oauth2) :
      reject(new Error('Google sign-in could not load.'));
    script.onerror = () => { identity = undefined; reject(new Error('Google sign-in could not load.')); };
    document.head.append(script);
  });
  return identity;
}

async function drive(path, query) {
  const session = access;
  if (!session || session.expires <= Date.now()) throw new Error('Sign in to resume Google Drive sync.');
  const url = new URL(`https://www.googleapis.com/drive/v3/${path}`);
  url.search = new URLSearchParams(query ?? {}).toString();
  const response = await fetch(url, { headers: { Authorization: `Bearer ${session.token}` }, redirect: 'error',
    cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer',
    signal: AbortSignal.any([session.controller.signal, AbortSignal.timeout(30_000)]) });
  if (!response.ok) throw new Error(response.status === 401 ? 'Sign in to resume Google Drive sync.' : `Google Drive returned HTTP ${response.status}.`);
  return response;
}

async function downloadChapter(item) {
  if (!/^[\w-]+$/.test(item.id) || !/^\d+$/.test(item.version ?? '')) throw new Error('Google Drive did not return a readable chapter version.');
  if (Number(item.size) > fileLimit) throw new Error('Chapter exceeds 12 MB.');
  const isDoc = item.mimeType === docMime;
  const reply = isDoc ? await drive(`files/${item.id}/export`, { mimeType: 'application/zip' }) :
    await drive(`files/${item.id}`, { alt: 'media', supportsAllDrives: 'true' });
  if (Number(reply.headers.get('content-length')) > fileLimit) throw new Error('Chapter exceeds 12 MB.');
  const reader = reply.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > fileLimit) throw new Error('Chapter exceeds 12 MB.');
      chunks.push(value);
    }
  } finally { await reader.cancel().catch(() => {}); }
  const latest = await (await drive(`files/${item.id}`, { fields: 'version,trashed', supportsAllDrives: 'true' })).json();
  if (latest.trashed || latest.version !== item.version) throw new Error('The chapter changed during download.');
  const name = item.name.replace(/[\\/]/g, '／');
  const extension = isDoc ? '.zip' : /\.docx$/i.test(name) ? '' : '.docx';
  return { name: name + extension, bytes: new Blob(chunks) };
}

async function children(id, mode = 'folder') {
  if (!/^[\w-]+$/.test(id)) throw new Error('Choose a Google Drive folder.');
  const items = [];
  let pageToken;
  do {
    const parents = id === 'shared' ? 'sharedWithMe = true' : `'${id}' in parents`;
    const types = mode === 'browse' ? '' : ` and (mimeType = '${folderMime}' or mimeType = '${docMime}' or mimeType = '${wordMime}')`;
    const result = await (await drive('files', { q: `${parents} and trashed = false${types}`,
      fields: 'nextPageToken,files(id,name,mimeType,version,size)', pageSize: '100', supportsAllDrives: 'true', includeItemsFromAllDrives: 'true',
      ...(pageToken ? { pageToken } : {}) })).json();
    items.push(...result.files ?? []);
    pageToken = result.nextPageToken;
    if (items.length > 12000) throw new Error('Choose a smaller Google Drive folder.');
  } while (pageToken);
  return items;
}

async function sync(track) {
  if (!access || track.account !== access.account || running.has(track.source)) return null;
  const session = access;
  running.add(track.source);
  try {
    const endpoint = `/api/folders/local/${encodeURIComponent(track.source)}`;
    const root = await (await drive(`files/${encodeURIComponent(track.id)}`, { fields: 'id,name,trashed', supportsAllDrives: 'true' })).json();
    if (root.trashed) throw new Error('This source folder was moved to trash.');
    const existing = new Map((await publicApi(endpoint)).entries.map(item => [item.path, item]));
    const pending = [{ id: root.id, path: root.name.replace(/[\\/]/g, '／') }];
    const seen = new Set();
    const paths = [];
    const errors = [];
    let changed = false;
    while (pending.length) {
      const folder = pending.shift();
      if (seen.has(folder.id)) continue;
      if (seen.size >= 2500) throw new Error('Choose a smaller Google Drive folder.');
      seen.add(folder.id);
      for (const item of await children(folder.id)) {
        const name = item.name.replace(/[\\/]/g, '／');
        if (item.mimeType === folderMime) { pending.push({ id: item.id, path: `${folder.path}/${name}` }); continue; }
        if (!chapterFile.test(name)) continue;
        const extension = item.mimeType === docMime ? '.zip' : /\.docx$/i.test(name) ? '' : '.docx';
        const path = `${folder.path}/${name}${extension}`;
        paths.push(path);
        const revision = `${item.id}:${item.version}`;
        if (existing.get(path)?.revision === revision) continue;
        try {
          const { bytes } = await downloadChapter(item);
          await publicApi(`${endpoint}/file`, { method: 'POST', signal: session.controller.signal,
            headers: { 'X-Relative-Path': encodeURIComponent(path), 'X-Source-Revision': revision }, body: bytes });
          changed = true;
        } catch (error) { errors.push(`${item.name}: ${error.message}`); }
      }
    }
    const { count } = await publicApi(`${endpoint}/commit`, { ...jsonRequest('POST', { paths }), signal: session.controller.signal });
    if (changed || paths.length !== existing.size) await latestListener?.();
    return { count, errors };
  } finally { running.delete(track.source); }
}

export function BrowserDrive({ onRefresh, link }) {
  const [mode, setMode] = useState('folder');
  const [oauth, setOauth] = useState(null);
  const [folder, setFolder] = useState(null);
  const [items, setItems] = useState([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState('');
  const [folderUrl, setFolderUrl] = useState('');
  const [repeatConsent, setRepeatConsent] = useState(false);
  latestListener = onRefresh;
  useEffect(() => {
    if (!clientId) return;
    let active = true;
    googleIdentity().then(value => { if (active) setOauth(value); })
      .catch(error => { if (active) setError(error.message); });
    if (access?.expires > Date.now()) run(() => browse(driveRoot, mode));
    return () => { active = false; };
  }, []);
  async function run(action) {
    setBusy(true); setError('');
    try { await action(); }
    catch (problem) { setError(problem.message); }
    finally { setBusy(false); }
  }
  async function browse(next, view = mode) {
    setItems(await children(next.id, view));
    setFilter('');
    setFolder(next);
  }
  async function openFolder() {
    const id = folderUrl.trim().match(/^https:\/\/drive\.google\.com\/drive\/(?:u\/\d+\/)?folders\/([\w-]+)\/?(?:[?#].*)?$/)?.[1];
    if (!id) throw new Error('Paste a Google Drive folder link.');
    const target = await (await drive('files/' + id, { fields: 'id,name,mimeType,trashed', supportsAllDrives: 'true' })).json();
    if (target.trashed || target.mimeType !== folderMime) throw new Error('Choose an available Drive folder.');
    await browse(target);
  }
  function connect(nextMode) {
    setMode(nextMode);
    if (access?.expires > Date.now() && access.account) return run(() => browse(driveRoot, nextMode));
    run(async () => {
      const token = await new Promise((resolve, reject) => {
        const client = oauth.initTokenClient({ client_id: clientId, scope, include_granted_scopes: false,
          callback: result => result.access_token && result.scope?.split(/\s+/).length === 1 && result.scope === scope ?
            resolve(result) : reject(new Error('Google did not grant read-only Drive access.')),
          error_callback: () => reject(new Error('Open the Google sign-in pop-up to continue.')) });
        client.requestAccessToken({ prompt: testing && repeatConsent ? 'select_account consent' : 'select_account' });
      });
      access?.controller.abort();
      const expires = Number(token.expires_in);
      if (!Number.isFinite(expires) || expires <= 0) throw new Error('Google returned an invalid sign-in session.');
      access = { token: token.access_token, expires: Date.now() + expires * 1000, controller: new AbortController() };
      const { user } = await (await drive('about', { fields: 'user(permissionId)' })).json();
      if (!/^[\w-]{1,128}$/.test(user?.permissionId ?? '')) throw new Error('Google Drive did not identify the signed-in account.');
      access.account = user.permissionId;
      await browse(driveRoot, nextMode);
      clearInterval(timer);
      timer = setInterval(async () => {
        const session = access;
        if (document.hidden || !session?.account || session.expires <= Date.now()) return;
        try {
          for (const track of await readBrowser(tracksKey) ?? []) {
            if (access !== session) break;
            if (track.account === session.account) await sync(track).catch(() => {});
          }
        } catch { /* Browser storage may be unavailable. */ }
      }, 30_000);
    });
  }
  function disconnect() {
    access?.controller.abort();
    access = undefined;
    clearInterval(timer);
    setFolder(null);
    setItems([]);
    setError('');
    setNotice('Disconnected. Imported chapters remain in the local library.');
  }
  async function trackFolder() {
    if (!access?.account) throw new Error('Sign in to resume Google Drive sync.');
    const track = { id: folder.id, account: access.account, source: `drive:${access.account}:${folder.id}` };
    await publicApi(`/api/folders/local/${encodeURIComponent(track.source)}`, { method: 'PUT' });
    await updateBrowser(tracksKey, existing => [...(existing ?? []).filter(item => item.source !== track.source), track]);
    const result = await sync(track);
    if (result) { setNotice(`${result.count} chapters in the library.`); setError(result.errors.slice(0, 4).join(' ')); }
  }
  async function importFile(item) {
    const signal = access?.controller.signal;
    const { name, bytes } = await downloadChapter(item);
    const result = await publicApi('/api/chapters', { method: 'POST', signal, headers: { 'X-File-Name': encodeURIComponent(name) }, body: bytes });
    await onRefresh();
    setNotice(result.duplicate ? 'That chapter is already in your library.' : 'Chapter imported.');
  }
  return <section className="surface import-card"><h2>Google Drive</h2>
    {!clientId ? <><p>Sign in on the GitHub Pages edition to import a Drive folder and its subfolders. That edition keeps a separate library in your browser. To import here, paste from Google Docs or select downloaded files below.</p>
      <div className="actions">
        <a className="primary-button" href="https://rachakonda-ravi.github.io/narrative-atlas/?page=import&source=drive" target="_blank" rel="noopener noreferrer">Open Drive import on GitHub Pages</a>
        <a className="secondary" href="https://github.com/Rachakonda-Ravi/narrative-atlas#connect-your-own-google-drive">Drive setup and source code</a>
        <a className="secondary" href={link({ page: 'import' })}>Choose a local folder</a>
      </div></> : <>
      {testing && <p>Access to Google Drive may be limited while the app’s Google verification is incomplete. <a href={link({ page: 'import' })}>Local folder import</a> is available to everyone.</p>}
      <p>Google asks for read-only Drive access for both options. Atlas reads chapters in folders you choose to sync or individual files you import.</p>
      <label className="worktool-search">Filter Drive items<input type="search" value={filter} onChange={event => setFilter(event.target.value)} /></label>
      {testing && !folder && <label><input type="checkbox" checked={repeatConsent} onChange={event => setRepeatConsent(event.target.checked)} /> Show the Google permission screen again</label>}
      <div className="actions">
        <button type="button" className="primary-button" disabled={busy || !oauth} onClick={() => connect('folder')}>Choose a folder</button>
        <button type="button" className="secondary" disabled={busy || !oauth} onClick={() => connect('browse')}>Browse Drive</button>
        {folder && <button type="button" className="secondary" disabled={busy} onClick={disconnect}>Disconnect</button>}
      </div>
      {folder && <><label className="worktool-search">Google Drive folder link<input type="url" value={folderUrl} onChange={event => setFolderUrl(event.target.value)} /></label>
        <button type="button" className="secondary" disabled={busy || !folderUrl.trim()} onClick={() => run(openFolder)}>Open folder link</button>
        <h3>{folder.name}</h3><div className="actions"><button type="button" className="secondary" disabled={busy} onClick={() => run(() => browse(driveRoot))}>My Drive</button>
        {mode === 'browse' && <button type="button" className="secondary" disabled={busy} onClick={() => run(() => browse({ id: 'shared', name: 'Shared with me' }))}>Shared with me</button>}
        {!['root', 'shared'].includes(folder.id) && <button type="button" className="primary-button" disabled={busy} onClick={() => run(trackFolder)}>Import and sync this folder</button>}</div>
        <ul className="worktool-entry-list">{items.filter(item => (mode === 'browse' || item.mimeType === folderMime) &&
          item.name.toLowerCase().includes(filter.trim().toLowerCase())).map(item => <li key={item.id}>
          {[folderMime, docMime, wordMime].includes(item.mimeType) ? <button type="button" className="secondary" disabled={busy}
            onClick={() => run(() => {
              if (item.mimeType !== folderMime) return importFile(item);
              setFilter('');
              return browse(item);
            })}>{item.name}</button> : <span>{item.name}</span>}</li>)}</ul></>}
      {busy && <p role="status">Working with Google Drive…</p>}
      {notice && <p role="status">{notice}</p>}
      {error && <p className="message error" role="alert">{error}</p>}
    </>}
    <p><a href="./privacy.html">Privacy policy</a></p>
  </section>;
}
