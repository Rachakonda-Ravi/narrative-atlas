import React, { useState } from 'react';
import { chapterFile } from '../shared/folder-import.mjs';
import { publicApi } from './public-api.mjs';
import { readBrowser, updateBrowser } from './browser-storage.mjs';
import { jsonRequest } from './workspace-records.jsx';

const clientId = import.meta.env.VITE_NARRATIVE_ATLAS_GOOGLE_CLIENT_ID;
const folderMime = 'application/vnd.google-apps.folder';
const docMime = 'application/vnd.google-apps.document';
const wordMime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const tracksKey = 'google-drive-folders';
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
    script.onload = () => resolve(window.google.accounts.oauth2);
    script.onerror = () => { identity = undefined; reject(new Error('Google sign-in could not load.')); };
    document.head.append(script);
  });
  return identity;
}

async function drive(path, query) {
  if (!access || access.expires < Date.now()) throw new Error('Sign in to resume Google Drive sync.');
  const url = new URL(`https://www.googleapis.com/drive/v3/${path}`);
  url.search = new URLSearchParams(query ?? {}).toString();
  const response = await fetch(url, { headers: { Authorization: `Bearer ${access.token}` }, redirect: 'error', signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(response.status === 401 ? 'Sign in to resume Google Drive sync.' : `Google Drive returned HTTP ${response.status}.`);
  return response;
}

async function children(id) {
  if (!/^[\w-]+$/.test(id)) throw new Error('Choose a Google Drive folder.');
  const items = [];
  let pageToken;
  do {
    const result = await (await drive('files', { q: `'${id}' in parents and trashed = false and (mimeType = '${folderMime}' or mimeType = '${docMime}' or mimeType = '${wordMime}')`,
      fields: 'nextPageToken,files(id,name,mimeType,version,size)', pageSize: '100', supportsAllDrives: 'true', includeItemsFromAllDrives: 'true',
      ...(pageToken ? { pageToken } : {}) })).json();
    items.push(...result.files ?? []);
    pageToken = result.nextPageToken;
    if (items.length > 12000) throw new Error('Choose a smaller Google Drive folder.');
  } while (pageToken);
  return items;
}

async function sync(track) {
  if (running.has(track.id)) return null;
  running.add(track.id);
  try {
    const endpoint = `/api/folders/local/${encodeURIComponent(track.source)}`;
    const root = await (await drive(`files/${encodeURIComponent(track.id)}`, { fields: 'id,name,trashed', supportsAllDrives: 'true' })).json();
    if (root.trashed) throw new Error('This source folder was moved to trash.');
    const existing = new Map((await publicApi(endpoint)).entries.map(item => [item.path, item]));
    const pending = [{ id: root.id, path: root.name.replaceAll('/', '／') }];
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
        const name = item.name.replaceAll('/', '／');
        if (item.mimeType === folderMime) { pending.push({ id: item.id, path: `${folder.path}/${name}` }); continue; }
        if (!chapterFile.test(name)) continue;
        const extension = item.mimeType === docMime ? '.zip' : /\.docx$/i.test(name) ? '' : '.docx';
        const path = `${folder.path}/${name}${extension}`;
        paths.push(path);
        if (existing.get(path)?.revision === item.version) continue;
        try {
          if (Number(item.size) > 12 * 1024 * 1024) throw new Error('Chapter exceeds 12 MB.');
          const reply = item.mimeType === docMime ? await drive(`files/${item.id}/export`, { mimeType: 'application/zip' }) :
            await drive(`files/${item.id}`, { alt: 'media', supportsAllDrives: 'true' });
          const download = await reply.blob();
          const latest = await (await drive(`files/${item.id}`, { fields: 'version,trashed', supportsAllDrives: 'true' })).json();
          if (latest.trashed || latest.version !== item.version) throw new Error('The chapter changed during download.');
          await publicApi(`${endpoint}/file`, { method: 'POST', headers: { 'X-Relative-Path': encodeURIComponent(path), 'X-Source-Revision': item.version }, body: download });
          changed = true;
        } catch (error) { errors.push(`${item.name}: ${error.message}`); }
      }
    }
    const { count } = await publicApi(`${endpoint}/commit`, jsonRequest('POST', { paths }));
    if (changed || paths.length !== existing.size) await latestListener?.();
    return { count, errors };
  } finally { running.delete(track.id); }
}

export function BrowserDrive({ onRefresh, link }) {
  const [folder, setFolder] = useState(null);
  const [items, setItems] = useState([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  latestListener = onRefresh;
  async function run(action) {
    setBusy(true); setError('');
    try { await action(); }
    catch (problem) { setError(problem.message); }
    finally { setBusy(false); }
  }
  async function browse(next) {
    setItems((await children(next.id)).filter(item => item.mimeType === folderMime));
    setFolder(next);
  }
  function connect() {
    run(async () => {
      const oauth = await googleIdentity();
      const token = await new Promise((resolve, reject) => {
        const client = oauth.initTokenClient({ client_id: clientId, scope: 'https://www.googleapis.com/auth/drive.readonly', include_granted_scopes: false,
          callback: result => result.access_token ? resolve(result) : reject(new Error(result.error_description || 'Google sign-in did not finish.')),
          error_callback: () => reject(new Error('Open the Google sign-in pop-up to continue.')) });
        client.requestAccessToken();
      });
      access = { token: token.access_token, expires: Date.now() + Number(token.expires_in) * 1000 };
      await browse({ id: 'root', name: 'My Drive' });
      clearInterval(timer);
      timer = setInterval(async () => {
        if (document.hidden || access.expires < Date.now()) return;
        for (const track of await readBrowser(tracksKey) ?? []) await sync(track).catch(() => {});
      }, 30_000);
    });
  }
  async function trackFolder() {
    const track = { id: folder.id, source: `drive:${folder.id}`, name: folder.name };
    await updateBrowser(tracksKey, existing => [...(existing ?? []).filter(item => item.id !== track.id), track]);
    const result = await sync(track);
    if (result) { setNotice(`${result.count} chapters in the library.`); setError(result.errors.slice(0, 4).join(' ')); }
  }
  return <section className="surface import-card"><h2>Google Drive</h2>
    {!clientId ? <><p>Direct browser sign-in requires the publisher’s Google OAuth configuration. You can import a folder from Google Drive for desktop.</p>
      <a className="secondary" href={link({ page: 'import' })}>Choose a local folder</a></> : <>
      <button type="button" className="primary-button" disabled={busy} onClick={connect}>Sign in with Google</button>
      {folder && <><h3>{folder.name}</h3><div className="actions"><button type="button" className="secondary" disabled={busy} onClick={() => run(() => browse({ id: 'root', name: 'My Drive' }))}>My Drive</button>
        {folder.id !== 'root' && <button type="button" className="primary-button" disabled={busy} onClick={() => run(trackFolder)}>Import and sync this folder</button>}</div>
        <ul className="worktool-entry-list">{items.map(item => <li key={item.id}><button type="button" className="secondary" onClick={() => run(() => browse(item))}>{item.name}</button></li>)}</ul></>}
      {busy && <p role="status">Working with Google Drive…</p>}
      {notice && <p role="status">{notice}</p>}
      {error && <p className="message error" role="alert">{error}</p>}
    </>}
  </section>;
}
