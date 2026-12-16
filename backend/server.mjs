import express from 'express';
import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';
import { ImportError, uploadLimit } from './convert.mjs';
import { addChapter, getChapter, getDriveChapter, listChapters } from './library.mjs';
import { createDriveAuth, readDesktopClient } from './drive-auth.mjs';
import { createDriveFiles } from './drive-files.mjs';
import { windowsDriveVault } from './drive-vault.mjs';
import { DriveError } from './drive-errors.mjs';
import { Ao3Error } from './ao3-draft.mjs';
import { createAo3Routes } from './ao3-routes.mjs';
import { createWorkspaceRoutes } from './workspace-routes.mjs';
import { WorkspaceError } from './workspace-store.mjs';
import { createFolderSync } from './folder-sync.mjs';

const server = express();
const port = 4173;
const origin = `http://127.0.0.1:${port}`;
const webRoot = fileURLToPath(new URL('../dist/', import.meta.url));
async function releaseClient(path) {
  if (!path) return undefined;
  try { return readDesktopClient(JSON.parse(await readFile(path, 'utf8'))); }
  catch { throw new Error('The publisher’s Google Desktop client file is missing or invalid.'); }
}

const appClient = await releaseClient(process.env.NARRATIVE_ATLAS_DRIVE_CLIENT_FILE);
const pickerClient = await releaseClient(process.env.NARRATIVE_ATLAS_PICKER_CLIENT_FILE) ?? appClient;
const driveAuth = createDriveAuth({ redirectUri: origin, vault: windowsDriveVault, appClient });
const pickerAuth = createDriveAuth({ redirectUri: origin, vault: windowsDriveVault, appClient: pickerClient, picker: true });
const drive = createDriveFiles({ getToken: () => driveAuth.token(), addChapter, getDriveChapter });
const pickerDrive = createDriveFiles({ getToken: () => pickerAuth.token(), addChapter, getDriveChapter });
const ao3 = createAo3Routes();
const workspace = createWorkspaceRoutes({ drive });
const folderSync = createFolderSync(drive);
server.disable('x-powered-by');
server.use((request, response, next) => {
  if (![new URL(origin).host, `localhost:${port}`].includes(request.headers.host)) return response.sendStatus(403);
  response.set({
    'Content-Security-Policy': "default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
  });
  next();
});
server.use('/api', (_request, response, next) => {
  response.set('Cache-Control', 'no-store');
  next();
});
server.get('/', async (request, response, next) => {
  if (!request.query.state && !request.query.code && !request.query.error) return next();
  response.set('Cache-Control', 'no-store');
  const picker = pickerAuth.ownsState(request.query.state);
  const mode = picker ? 'folder' : 'browse';
  const auth = picker ? pickerAuth : driveAuth;
  try {
    const { story } = await auth.complete({ state: request.query.state, code: request.query.code, denied: Boolean(request.query.error), pickedFileIds: request.query.picked_file_ids });
    return response.redirect(303, `/?${new URLSearchParams({ drive: 'connected', driveMode: mode, ...(story ? { story } : {}) })}`);
  } catch (error) {
    const message = error instanceof DriveError ? error.message : 'Google Drive sign-in could not finish.';
    return response.redirect(303, `/?${new URLSearchParams({ drive: 'failed', driveMode: mode, message })}`);
  }
});

const driveRouter = express.Router();
driveRouter.use((request, response, next) => {
  const requestOrigin = request.get('origin');
  if (requestOrigin && requestOrigin !== `${request.protocol}://${request.headers.host}`) return response.sendStatus(403);
  if (request.method === 'POST' && !request.is('application/json')) return response.status(400).json({ error: 'An application/json request is required.' });
  next();
}, express.json({ limit: '16kb' }));
driveRouter.get('/status', async (_request, response) => {
  const [browse, picker] = await Promise.all([driveAuth.status(), pickerAuth.status()]);
  response.json({ ...browse, picker, privateSetup: !appClient && !pickerClient });
});
driveRouter.post('/client', async (request, response) => {
  await driveAuth.configure(request.body);
  return response.json(await driveAuth.status());
});
driveRouter.post('/connect', async (_request, response) => response.json({ url: await driveAuth.begin() }));
driveRouter.post('/disconnect', async (_request, response) => {
  await driveAuth.disconnect();
  return response.json(await driveAuth.status());
});
driveRouter.post('/picker/connect', async (request, response) => {
  const story = request.body?.story || undefined;
  if (story && !workspace.knownStory(story)) throw new WorkspaceError('Choose a fiction from the local library.', 404);
  const folders = request.body?.folders !== false;
  const candidate = request.body?.folderId;
  const keepFolder = !folders && candidate && (await pickerAuth.pickedIds()).includes(candidate) ? candidate : undefined;
  response.json({ url: await pickerAuth.begin({ folders, story, keepFolder }) });
});
driveRouter.post('/picker/disconnect', async (_request, response) => {
  await pickerAuth.disconnect();
  response.json(await pickerAuth.status());
});
driveRouter.get('/picker/selection', async (_request, response) => response.json(await pickerDrive.pickedItems(await pickerAuth.pickedIds())));
driveRouter.get('/picker/folders/:id', async (request, response) => {
  if (!(await pickerAuth.pickedIds()).includes(request.params.id)) throw new DriveError('Choose this folder in Google Picker first.', 403);
  response.json(await pickerDrive.browse(request.params.id, request.query.key));
});
driveRouter.post('/picker/import', async (request, response) => {
  const story = request.body?.story || undefined;
  if (story && !workspace.knownStory(story)) throw new WorkspaceError('Choose a fiction from the local library.', 404);
  const result = await pickerDrive.importFile(request.body ?? {}, { ids: await pickerAuth.pickedIds(), story });
  response.status(result.duplicate ? 200 : 201).json({ chapterId: result.chapter.id, duplicate: result.duplicate });
});
driveRouter.get('/folders', async (request, response) => response.json(await drive.findFolders(request.query.search)));
driveRouter.get('/folders/:id', async (request, response) => response.json(await drive.browse(request.params.id, request.query.key)));
driveRouter.post('/import', async (request, response) => {
  const result = await drive.importFile(request.body ?? {});
  return response.status(result.duplicate ? 200 : 201).json({ chapterId: result.chapter.id, duplicate: result.duplicate });
});
server.use('/api/drive', driveRouter);
server.use('/api/folders', folderSync.router);
server.use('/api/ao3', ao3.router);
server.use('/api/workspace', workspace.router);

server.get('/api/chapters', (_request, response) => response.json(listChapters()));
server.get('/api/chapters/:id', (request, response) => {
  const chapter = getChapter(request.params.id);
  if (!chapter) return response.status(404).json({ error: 'Chapter not found.' });
  return response.json(chapter);
});
server.post('/api/chapters', (request, response, next) => {
  const requestOrigin = request.get('origin');
  if (requestOrigin && requestOrigin !== `${request.protocol}://${request.headers.host}`) return response.sendStatus(403);
  if (!request.is('application/octet-stream') || !request.get('x-file-name')) return response.status(400).json({ error: 'Choose a local chapter file.' });
  next();
}, express.raw({ type: 'application/octet-stream', limit: uploadLimit, inflate: false }), async (request, response) => {
  let fileName, story;
  try {
    fileName = decodeURIComponent(request.get('x-file-name'));
    story = decodeURIComponent(request.get('x-fiction') ?? '');
  } catch {
    return response.status(400).json({ error: 'The file name is invalid.' });
  }
  if (!fileName || fileName.length > 255 || /[\\/\x00-\x1f]/.test(fileName)) return response.status(400).json({ error: 'The file name is invalid.' });
  if (story && !workspace.knownStory(story)) throw new WorkspaceError('Choose a fiction from the local library.', 404);
  const result = await addChapter(request.body ?? Buffer.alloc(0), fileName, story ? { story, dedupeByStory: true } : undefined);
  return response.status(result.duplicate ? 200 : 201).json(result);
});
server.use(express.static(webRoot));
server.use((error, request, response, _next) => {
  if (error.type === 'entity.too.large') {
    const message = request.path === '/api/workspace/pdf-text' ? 'Choose a PDF smaller than 32 MB.' :
      request.path.startsWith('/api/workspace/') ? 'This workspace request exceeds the size limit.' : 'Choose a file smaller than 12 MB.';
    return response.status(413).json({ error: message });
  }
  if (error.type === 'entity.parse.failed') return response.status(400).json({ error: 'The selected file is not valid JSON.' });
  if (error instanceof DriveError || error instanceof Ao3Error) return response.status(error.status).json({ error: error.message });
  if (error instanceof WorkspaceError) return response.status(error.status).json({ error: error.message });
  if (error instanceof ImportError) return response.status(422).json({ error: error.message });
  console.error('Reader error:', error.code ?? error.name);
  return response.status(500).json({ error: 'The reader could not complete the request.' });
});
const listener = server.listen(port, '127.0.0.1', error => {
  if (error) {
    console.error(`Could not start the reader on ${origin} (${error.code}).`);
    process.exitCode = 1;
    return;
  }
  console.log(`Narrative Atlas is listening at ${origin}`);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, async () => {
    try { await ao3.close(); }
    finally { listener.close(); }
  });
}
