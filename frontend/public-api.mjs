import { auditFiction } from '../backend/continuity-index.mjs';
import { withSceneBreaks } from '../shared/chapter-html.mjs';
import { chapterPlacement, firstChapterLines } from '../shared/folder-import.mjs';
import { fictionKey } from '../shared/fiction.mjs';
import { locateEvidence } from '../shared/manuscript-review.mjs';
import { recordTypes } from '../shared/workspace.mjs';
import { readBrowser, updateBrowser } from './browser-storage.mjs';
import { convertBrowser } from './browser-convert.mjs';

const storageKey = 'public-library';
const initial = () => ({ chapters: [], fictions: [], records: [], revisions: [], folders: {} });
const headerValue = (options, name) => decodeURIComponent(new Headers(options?.headers).get(name) ?? '');
const asJson = options => JSON.parse(options.body);
const fail = message => { throw new Error(message); };

function chapterPassages(html) {
  let scene = 1;
  const passages = [];
  const work = new DOMParser().parseFromString(withSceneBreaks(html), 'text/html');
  for (const element of work.querySelectorAll('hr,p,h1,h2,h3,h4,h5,h6')) {
    if (element.matches('hr,.scene-break')) scene++;
    else if (element.textContent.trim()) passages.push({ scene, paragraph: passages.length + 1, text: element.textContent.trim() });
  }
  return passages;
}

function currentChapters(state) {
  const active = new Set(Object.values(state.folders).flatMap(items => items.map(item => item.id)));
  return state.chapters.filter(item => !item.tracking || active.has(item.id));
}

async function storeChapter(name, bytes, { story, tracking, signal } = {}) {
  const converted = await convertBrowser(name, bytes);
  const fingerprint = new Uint8Array(await crypto.subtle.digest('SHA-256', await bytes.arrayBuffer()));
  const hash = Array.from(fingerprint, byte => byte.toString(16).padStart(2, '0')).join('');
  let output;
  await updateBrowser(storageKey, data => {
    signal?.throwIfAborted();
    const state = data ?? initial();
    if (tracking && state.pausedSources?.includes(tracking.source)) fail('Folder sync stopped. Choose the folder again to resume.');
    if (tracking) story = chapterPlacement({ name, firstLines: firstChapterLines(converted.html), folders: tracking.path.split('/').slice(0, -1),
      known: [...state.fictions, ...currentChapters(state).map(item => item.story).filter(Boolean)] });
    const existing = state.chapters.find(item => item.hash === hash && item.story === story && item.fileName === name &&
      (tracking ? item.tracking?.source === tracking.source && item.tracking?.path === tracking.path && item.tracking?.revision === tracking.revision : !item.tracking));
    const chapter = existing ?? { ...converted, story, tracking, hash, id: crypto.randomUUID(), importedAt: new Date().toISOString() };
    if (!existing) state.chapters.push(chapter);
    output = { chapter, duplicate: Boolean(existing), id: chapter.id };
    return state;
  });
  return output;
}

export async function publicApi(path, options = {}) {
  options.signal?.throwIfAborted();
  const url = new URL(path, window.location.origin);
  const route = url.pathname;
  const method = options.method ?? 'GET';
  const story = url.searchParams.get('story') ?? '';
  if (route === '/api/workspace/fictions' && method === 'DELETE') {
    if (!story) fail('Choose a book to delete.');
    let sources;
    await updateBrowser(storageKey, saved => {
      const state = saved ?? initial();
      const removed = state.chapters.filter(item => fictionKey(item) === story);
      const ids = new Set(removed.map(item => item.id));
      sources = [...new Set(removed.map(item => item.tracking?.source).filter(Boolean))];
      state.pausedSources = [...new Set([...(state.pausedSources ?? []), ...sources])];
      state.chapters = state.chapters.filter(item => !ids.has(item.id));
      state.fictions = state.fictions.filter(name => name !== story);
      state.records = state.records.filter(item => item.story !== story);
      state.revisions = state.revisions.filter(item => item.story !== story);
      state.plans = (state.plans ?? []).filter(plan => !ids.has(plan.chapter_id));
      for (const source of sources) {
        state.folders[source] = (state.folders[source] ?? []).filter(entry => !ids.has(entry.id));
      }
      return state;
    });
    return { sources };
  }
  if (route === '/api/chapters' && method === 'POST') return storeChapter(headerValue(options, 'x-file-name'), options.body,
    { story: headerValue(options, 'x-fiction') || undefined, signal: options.signal });
  if (route === '/api/folders/local' && method === 'POST') return { id: `local:${crypto.randomUUID()}` };
  if (route === '/api/folders/drive') return { folders: [] };
  const folder = route.match(/^\/api\/folders\/local\/([^/]+)(?:\/(file|commit))?$/);
  const sourceId = folder && decodeURIComponent(folder[1]);
  if (folder && !/^(?:local:[a-f0-9-]{36}|drive:[\w-]{1,200}(?::[\w-]{1,200})?)$/i.test(sourceId)) fail('Invalid folder source.');
  if (folder && method === 'PUT' && !folder[2]) {
    await updateBrowser(storageKey, saved => {
      const state = saved ?? initial();
      state.pausedSources = state.pausedSources?.filter(id => id !== sourceId);
      return state;
    });
    return {};
  }
  if (folder?.[2] === 'file' && method === 'POST') {
    const relative = headerValue(options, 'x-relative-path');
    return storeChapter(relative.split('/').at(-1), options.body, { signal: options.signal,
      tracking: { source: sourceId, path: relative, revision: headerValue(options, 'x-source-revision') } });
  }
  if (folder?.[2] === 'commit' && method === 'POST') {
    const { paths } = asJson(options);
    if (!Array.isArray(paths) || paths.some(path => typeof path !== 'string')) fail('Invalid folder entries.');
    const state = await updateBrowser(storageKey, data => {
      options.signal?.throwIfAborted();
      const state = data ?? initial();
      if (state.pausedSources?.includes(sourceId)) fail('Folder sync stopped.');
      const current = new Map();
      for (const chapter of state.chapters.filter(item => item.tracking?.source === sourceId)) current.set(chapter.tracking.path, chapter);
      state.folders[sourceId] = [...new Set(paths)].flatMap(path => {
        const chapter = current.get(path);
        return chapter ? [{ path, revision: chapter.tracking.revision, id: chapter.id }] : [];
      });
      return state;
    });
    return { count: state.folders[sourceId].length };
  }
  if (route === '/api/workspace/fictions' && method === 'POST') {
    const title = asJson(options).title?.trim();
    if (!title || title.length > 200) fail('Enter a fiction title.');
    await updateBrowser(storageKey, data => {
      const state = data ?? initial();
      if ([...state.fictions, ...currentChapters(state).map(item => item.story)].some(item => item?.toLowerCase() === title.toLowerCase())) fail('This fiction already exists.');
      state.fictions.push(title);
      return state;
    });
    return { title };
  }
  if (route === '/api/ao3/schedule' && method === 'POST') {
    const { chapterId, planAt, timeZone } = asJson(options);
    if (typeof planAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(planAt) ||
        !(Date.parse(planAt) > Date.now())) fail('Choose a future date and time.');
    if (typeof timeZone !== 'string' || !/^[\w/+.-]{1,100}$/.test(timeZone)) fail('The device time zone could not be read.');
    new Intl.DateTimeFormat('en', { timeZone });
    const plan = { chapter_id: chapterId, plan_at: planAt, time_zone: timeZone };
    await updateBrowser(storageKey, saved => {
      const state = saved ?? initial();
      if (!currentChapters(state).some(item => item.id === chapterId)) fail('Choose a chapter from the local library.');
      state.plans = [...(state.plans ?? []).filter(item => item.chapter_id !== chapterId), plan];
      return state;
    });
    return { plan };
  }
  if (route.startsWith('/api/workspace/records') && ['POST', 'PUT'].includes(method)) {
    const data = asJson(options);
    let record;
    await updateBrowser(storageKey, stored => {
      const state = stored ?? initial();
      const type = Object.hasOwn(recordTypes, data.kind) ? recordTypes[data.kind] : null;
      if (!type || typeof data.title !== 'string' || !data.title.trim() || data.title.length > 200 ||
          typeof data.story !== 'string' || (!data.story && !type.universal) || typeof data.body !== 'string' ||
          data.body.length > 150000) fail('Enter a title, reference text and scope within their size limits.');
      const prior = state.records.find(item => item.id === data.id);
      if (method === 'PUT' && (!prior || prior.revision !== data.revision)) fail('Reload the record before saving a new revision.');
      record = { ...data, id: prior?.id ?? crypto.randomUUID(), revision: (prior?.revision ?? 0) + 1, updated: new Date().toISOString() };
      state.records = [record, ...state.records.filter(item => item.id !== record.id)];
      state.revisions.unshift(record);
      return state;
    });
    return { record };
  }

  const state = await readBrowser(storageKey) ?? initial();
  const chapters = currentChapters(state);
  if (folder) return { entries: state.folders[sourceId] ?? [] };
  if (route === '/api/chapters') return chapters.map(({ html, hash, tracking, ...chapter }) => chapter);
  if (route.startsWith('/api/chapters/')) {
    const chapter = state.chapters.find(item => item.id === route.split('/').at(-1));
    if (!chapter) fail('Chapter not found.');
    return { ...chapter, html: withSceneBreaks(chapter.html) };
  }
  if (route === '/api/workspace/fictions') return { fictions: state.fictions };
  if (route === '/api/workspace/records') return { records: state.records.filter(item => item.story === story && (!item.archived || url.searchParams.has('archived'))) };
  if (/\/records\/[^/]+\/history$/.test(route)) return { revisions: state.revisions.filter(item => item.id === route.split('/').at(-2)) };
  if (route === '/api/workspace/activity') return { activity: state.revisions.filter(item => !story || item.story === story).slice(0, 100) };
  if (route.startsWith('/api/workspace/passages/')) {
    const chapter = state.chapters.find(item => item.id === route.split('/').at(-1));
    return { passages: chapter ? chapterPassages(chapter.html) : [] };
  }
  if (route === '/api/workspace/audit') return auditFiction(state.records.filter(item => item.story === story || !item.story && ['canon', 'knowledge', 'learning'].includes(item.kind)),
    chapters.filter(item => fictionKey(item) === story).map(item => ({ ...item, passages: chapterPassages(item.html) })));
  if (route === '/api/workspace/evidence') {
    const term = url.searchParams.get('term') ?? '';
    const source = url.searchParams.get('source');
    const passages = source === 'lore' ? [] : chapters.filter(item => fictionKey(item) === story).flatMap(item => locateEvidence(chapterPassages(item.html), term).map(match => ({ ...match, id: item.id, title: item.title, number: item.number })));
    const records = source === 'chapters' ? [] : locateEvidence(state.records.filter(item => !item.archived && (!item.story || item.story === story) && ['canon', 'knowledge', 'characters', 'timeline'].includes(item.kind))
      .map(item => ({ ...item, text: `${item.title}\n${item.body}` })), term);
    return { passages: passages.slice(0, 80), records };
  }
  if (route === '/api/workspace/export') return { fictions: state.fictions, records: state.records, revisions: state.revisions };
  if (route === '/api/drive/status') return { configured: false, connected: false };
  if (route === '/api/ao3/drafts') return { drafts: [] };
  if (route === '/api/ao3/schedule') return { plans: [...(state.plans ?? [])].sort((a, b) => a.plan_at.localeCompare(b.plan_at)) };
  if (route === '/api/workspace/generate') return fail('Cloud provider checks are available in the downloadable app.');
  if (route === '/api/workspace/pdf-text') return fail('Use a text reference in the browser or import the PDF through the downloadable app.');
  if (route.startsWith('/api/')) return fail('This operation is available in the downloadable app.');
  return fail('Unknown workspace operation.');
}
