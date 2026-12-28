import { randomUUID } from 'node:crypto';
import { Router, json, raw } from 'express';
import { uploadLimit } from './convert.mjs';
import { addChapter, commitFolderScan, folderEntries, folderSettings, listChapters, saveFolderSetting } from './library.mjs';
import { chapterFile, localChapterFile } from '../shared/folder-import.mjs';

const validLocal = /^local:[\da-f-]{36}$/i;
const validDrive = /^[\w-]{1,200}$/;

const chapterStories = () => [...new Set(listChapters().map(item => item.story).filter(Boolean))];

export function createFolderSync(drive) {
  const router = Router();
  const running = new Map();
  const received = new Map();

  function monitor(folder) {
    if (running.has(folder.id)) return running.get(folder.id);
    const operation = scan(folder).finally(() => running.delete(folder.id));
    running.set(folder.id, operation);
    return operation;
  }

  async function scan(folder) {
    try {
      const { root, files } = await drive.scanChapters(folder.folderId, folder.key);
      const previous = new Map(folderEntries(folder.id).map(item => [item.path, item]));
      const known = chapterStories();
      const claims = [];
      const failures = [];
      let added = 0;
      for (const { file, trail } of files) {
        const path = file.id;
        const folders = trail.map(item => item.name);
        const revision = JSON.stringify([file.version, file.name, ...folders]);
        const old = previous.get(path);
        if (old?.revision === revision) { claims.push(old); continue; }
        try {
          const parent = trail.at(-1);
          const { chapter } = await drive.importFile({ folderId: parent.id, folderKey: parent.resourceKey, fileId: file.id,
            fileKey: file.resourceKey, expectedVersion: file.version }, undefined, {
            tracking: { source: folder.id, path, revision }, placement: { folders, known },
          });
          claims.push({ path, revision, id: chapter.id });
          added++;
        } catch (error) {
          failures.push(`${file.name}: ${error.message}`);
          if (old) claims.push(old);
        }
      }
      if (!folderSettings('drive:').some(item => item.id === folder.id)) return;
      commitFolderScan(folder.id, claims);
      saveFolderSetting({ ...folder, name: root.name, count: claims.length, added, failures: failures.slice(0, 12), checkedAt: new Date().toISOString() });
    } catch (error) {
      if (folderSettings('drive:').some(item => item.id === folder.id)) {
        saveFolderSetting({ ...folder, failures: [error.message], checkedAt: new Date().toISOString() });
      }
    }
  }

  router.use((request, response, next) => {
    const origin = request.get('origin');
    if (origin && origin !== `${request.protocol}://${request.headers.host}`) return response.sendStatus(403);
    if (request.method === 'POST' && !request.is(request.path.endsWith('/file') ? 'application/octet-stream' : 'application/json')) return response.status(415).json({ error: 'Upload chapter bytes or a JSON scan.' });
    next();
  }, json({ limit: '2mb' }));

  router.get('/drive', (_request, response) => response.json({ folders: folderSettings('drive:').map(folder => ({ ...folder, key: undefined, syncing: running.has(folder.id) })) }));
  router.post('/drive', (request, response) => {
    const { folderId, key, name } = request.body ?? {};
    if (!validDrive.test(folderId ?? '') || (key && !validDrive.test(key))) return response.status(400).json({ error: 'Choose a Google Drive folder.' });
    const id = `drive:${folderId}`;
    const old = folderSettings('drive:').find(item => item.id === id);
    const folder = { ...old, id, folderId, key: key || old?.key, name: typeof name === 'string' ? name.slice(0, 250) : 'Google Drive folder' };
    saveFolderSetting(folder);
    void monitor(folder);
    response.status(202).json({ id });
  });

  router.post('/local', (_request, response) => response.status(201).json({ id: `local:${randomUUID()}` }));
  router.get('/local/:id', (request, response) => {
    if (!validLocal.test(request.params.id)) return response.status(400).json({ error: 'Choose a local folder.' });
    response.json({ entries: folderEntries(request.params.id) });
  });
  router.post('/local/:id/file', raw({ type: 'application/octet-stream', limit: uploadLimit, inflate: false }), async (request, response) => {
    const { id } = request.params;
    let path, revision;
    try { path = decodeURIComponent(request.get('x-relative-path') ?? ''); revision = decodeURIComponent(request.get('x-source-revision') ?? ''); }
    catch { return response.status(400).json({ error: 'The folder entry path is invalid.' }); }
    const parts = path.split('/');
    const name = parts.pop();
    if (!validLocal.test(id) || !revision || revision.length > 100 || path.length > 1500 || parts.some(segment => !segment || segment === '..') ||
      /[\\\x00-\x1f]/.test(path) || !chapterFile.test(name) || !localChapterFile.test(name)) return response.status(400).json({ error: 'Choose a supported chapter file in a local folder.' });
    const known = chapterStories();
    const result = await addChapter(request.body, name, { tracking: { source: id, path, revision }, placement: { folders: parts, known } });
    const staged = received.get(id) ?? new Map();
    staged.set(path, { path, id: result.chapter.id, revision });
    received.set(id, staged);
    response.json({ id: result.chapter.id });
  });
  router.post('/local/:id/commit', (request, response) => {
    const { id } = request.params;
    const { paths } = request.body;
    if (!validLocal.test(id) || !Array.isArray(paths) || paths.length > 10000 || paths.some(item => typeof item !== 'string' || item.length > 1500)) {
      return response.status(400).json({ error: 'The folder scan has too many or invalid entries.' });
    }
    const existing = new Map(folderEntries(id).map(item => [item.path, item]));
    const staged = received.get(id);
    const claims = [...new Set(paths)].map(path => staged?.get(path) ?? existing.get(path)).filter(Boolean);
    commitFolderScan(id, claims);
    received.delete(id);
    response.json({ count: claims.length });
  });

  const timer = setInterval(() => {
    const pending = folderSettings('drive:').filter(folder => !running.has(folder.id));
    if (pending.length) void monitor(pending.sort((a, b) => (a.checkedAt ?? '').localeCompare(b.checkedAt ?? ''))[0]);
  }, 30_000);
  timer.unref();
  return { router, close: () => clearInterval(timer) };
}
