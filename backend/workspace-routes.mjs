import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Router, json, raw } from 'express';
import { parseFragment } from 'parse5';
import { fictionKey } from '../shared/fiction.mjs';
import { locateEvidence } from '../shared/manuscript-review.mjs';
import { deleteBook, getChapter, listChapters } from './library.mjs';
import { createWorkspaceStore, WorkspaceError } from './workspace-store.mjs';
import { generateText } from './workspace-ai.mjs';
import { extractPdfReference } from './pdf-reference.mjs';
import { convert } from './convert.mjs';
import { auditFiction } from './continuity-index.mjs';

export function chapterPassages(html) {
  const result = [];
  let scene = 1;
  let paragraph = 0;
  const textOf = node => node.value ?? (node.tagName === 'br' ? '\n' : (node.childNodes ?? []).map(textOf).join(''));
  function visit(node) {
    if (node.tagName === 'hr' || node.attrs?.some(attr => attr.name === 'class' && attr.value === 'scene-break')) { scene++; return; }
    if (node.tagName === 'p' || /^h[1-6]$/.test(node.tagName ?? '')) {
      const text = textOf(node).trim();
      if (text) result.push({ scene, paragraph: ++paragraph, text });
      return;
    }
    for (const child of node.childNodes ?? []) visit(child);
  }
  visit(parseFragment(html));
  return result;
}

export function createWorkspaceRoutes({ drive } = {}) {
  const router = Router();
  let database;
  function store() {
    if (!database) {
      const directory = new URL('../.local/', import.meta.url);
      mkdirSync(directory, { recursive: true });
      database = createWorkspaceStore(fileURLToPath(new URL('workspace.sqlite', directory)), { listChapters, getChapter });
    }
    return database;
  }

  router.use((request, response, next) => {
    const origin = request.get('origin');
    if (origin && origin !== `${request.protocol}://${request.headers.host}`) return response.sendStatus(403);
    if (['POST', 'PUT'].includes(request.method) && !request.is(request.path === '/pdf-text' ? 'application/pdf' : 'application/json')) {
      throw new WorkspaceError(request.path === '/pdf-text' ? 'Choose a PDF file.' : 'An application/json request is required.');
    }
    next();
  }, json({ limit: '1mb' }));

  router.get('/fictions', (_request, response) => response.json({ fictions: store().fictionNames() }));
  router.delete('/fictions', (request, response) => {
    const story = request.query.story;
    if (typeof story !== 'string' || !story || !store().knownStory(story)) throw new WorkspaceError('Choose a book from the library.', 404);
    response.json(deleteBook(story));
  });
  router.post('/fictions', (request, response) => response.status(201).json({ title: store().createFiction(request.body?.title) }));
  router.get('/records', (request, response) => response.json({ records: store().list(request.query.story ?? '', request.query.archived === '1') }));
  router.post('/records', (request, response) => response.status(201).json({ record: store().save(request.body) }));
  router.put('/records/:id', (request, response) => response.json({ record: store().save(request.body, request.params.id) }));
  router.get('/records/:id/history', (request, response) => response.json({ revisions: store().history(request.params.id) }));
  router.get('/activity', (request, response) => response.json({ activity: store().activity(request.query.story ?? '') }));
  router.get('/export', (_request, response) => response.attachment('narrative-atlas-workspace.json').json(store().exportRecords()));
  router.post('/pdf-text', raw({ type: 'application/pdf', limit: '32mb', inflate: false }), async (request, response) =>
    response.json(await extractPdfReference(request.body, request.query.first, request.query.last)));
  router.post('/drive-reference', async (request, response) => {
    if (!drive) throw new WorkspaceError('Google Drive is unavailable in this environment.', 503);
    const { file, bytes } = await drive.loadReference(request.body?.url);
    const title = file.name.slice(0, 200);
    const version = file.version ? ` · Drive version ${file.version}` : '';
    const sheet = file.mimeType === 'application/vnd.google-apps.spreadsheet';
    if (file.mimeType === 'application/pdf') {
      const pdf = await extractPdfReference(bytes, request.body?.first, request.body?.last);
      return response.json({ ...pdf, title, source: `${title}${version}`.slice(0, 240) });
    }
    const text = file.mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ?
      chapterPassages((await convert('Reference.docx', bytes)).html).map(item => item.text).join('\n\n') : bytes.toString('utf8');
    if (!text.trim()) throw new WorkspaceError('The Drive file did not contain readable text.');
    response.json({ title, source: `${title}${sheet ? ' · First worksheet' : ''}${version}`.slice(0, 240), text: text.slice(0, 150000),
      firstWorksheet: sheet, truncated: text.length > 150000 });
  });
  router.get('/passages/:id', (request, response) => {
    const chapter = getChapter(request.params.id);
    if (!chapter) throw new WorkspaceError('Chapter not found.', 404);
    response.json({ passages: chapterPassages(chapter.html) });
  });
  router.get('/audit', (request, response) => {
    const { story } = request.query;
    if (typeof story !== 'string' || !story) throw new WorkspaceError('Choose a fiction to check.');
    const records = [...store().list(story), ...store().list('').filter(item => ['canon', 'knowledge', 'learning'].includes(item.kind))];
    const latest = new Map();
    for (const chapter of listChapters().filter(item => fictionKey(item) === story)) {
      const key = chapter.driveSource?.fileId ?? JSON.stringify([chapter.sourceKind, chapter.number, chapter.title]);
      const previous = latest.get(key);
      if (!previous || (chapter.driveSource ? BigInt(chapter.driveSource.version) > BigInt(previous.driveSource.version) :
        (chapter.importedAt ?? '') > (previous.importedAt ?? ''))) latest.set(key, chapter);
    }
    response.json(auditFiction(records, [...latest.values()].map(item => ({ ...item, passages: chapterPassages(getChapter(item.id).html) }))));
  });
  router.get('/evidence', (request, response) => {
    const { story, term, source = 'lore' } = request.query;
    if (typeof story !== 'string' || !story || typeof term !== 'string' || !term.trim() || term.length > 160) throw new WorkspaceError('Enter a search term of up to 160 characters for this fiction.');
    const local = store().list(story);
    const universal = store().list('');
    const sources = [...local, ...universal].filter(item => ['knowledge', 'canon', 'characters', 'timeline'].includes(item.kind));
    const records = source === 'chapters' ? [] : locateEvidence(sources.map(item => ({ id: item.id, title: item.title, kind: item.kind, story: item.story,
      status: item.fields.status, text: `${item.title}\n${item.body}` })), term);
    const passages = [];
    for (const chapter of source === 'chapters' || source === 'both' ? listChapters().filter(item => fictionKey(item) === story) : []) {
      passages.push(...locateEvidence(chapterPassages(getChapter(chapter.id).html), term, 80 - passages.length)
        .map(match => ({ ...match, id: chapter.id, title: chapter.title, number: chapter.number })));
      if (passages.length >= 80) break;
    }
    response.json({ passages, records });
  });
  router.post('/generate', async (request, response) => response.json(await generateText(request.body)));
  return { router, knownStory: story => store().knownStory(story) };
}
