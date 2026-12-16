import { mkdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { Router, json } from 'express';
import { createAo3Browser } from './ao3-browser.mjs';
import { Ao3Error, ao3Work } from './ao3-draft.mjs';
import { getChapter } from './library.mjs';

function draftRecords() {
  let db;
  return () => {
    if (!db) {
      const directory = new URL('../.local/', import.meta.url);
      mkdirSync(directory, { recursive: true });
      db = new DatabaseSync(fileURLToPath(new URL('ao3-drafts.sqlite', directory)));
      db.exec(`CREATE TABLE IF NOT EXISTS ao3_drafts (
        chapter_id TEXT PRIMARY KEY, work_id TEXT NOT NULL, intended_position TEXT NOT NULL,
        draft_position INTEGER NOT NULL, review_url TEXT, remote_id TEXT,
        UNIQUE(work_id, intended_position));
        CREATE TABLE IF NOT EXISTS ao3_release_plans (
          chapter_id TEXT PRIMARY KEY, plan_at TEXT NOT NULL, time_zone TEXT NOT NULL)`);
    }
    return db;
  };
}

export function createAo3Routes() {
  const router = Router();
  const browser = createAo3Browser();
  const db = draftRecords();
  let busy = false;

  async function run(action) {
    if (busy) throw new Ao3Error('Another AO3 operation is running.');
    busy = true;
    try { return await action(); }
    catch (error) {
      if (error instanceof Ao3Error) throw error;
      throw new Ao3Error('The dedicated AO3 browser did not finish. Check Chrome, sign-in, and the work page.', 502);
    } finally { busy = false; }
  }

  function details(body) {
    const work = ao3Work(body?.workUrl);
    const chapter = getChapter(body?.chapterId ?? '');
    if (!chapter) throw new Ao3Error('Choose a chapter from the local reader.', 404);
    const record = db().prepare('SELECT * FROM ao3_drafts WHERE chapter_id = ? OR (work_id = ? AND intended_position = ?)')
      .get(chapter.id, work.id, chapter.number);
    if (record) throw new Ao3Error(record.review_url ? 'A draft was already verified for this chapter or target slot. Check its saved AO3 link.' :
      'A previous save attempt is unverified. Check AO3 Manage Chapters before trying to create another draft.');
    return { chapter, work, allowEarlier: body.allowEarlier === true };
  }

  router.use((request, response, next) => {
    const origin = request.get('origin');
    if (origin && origin !== `${request.protocol}://${request.headers.host}`) return response.sendStatus(403);
    if (request.method === 'POST' && !request.is('application/json')) return response.status(400).json({ error: 'An application/json request is required.' });
    next();
  }, json({ limit: '8kb' }));
  router.get('/drafts/:chapterId', (request, response) => {
    const record = db().prepare('SELECT work_id, draft_position, review_url, remote_id FROM ao3_drafts WHERE chapter_id = ?').get(request.params.chapterId);
    return response.json({ draft: record ?? null });
  });
  router.get('/drafts', (_request, response) => {
    return response.json({ drafts: db().prepare('SELECT chapter_id, work_id, draft_position, review_url, remote_id FROM ao3_drafts').all() });
  });
  router.get('/schedule', (_request, response) => {
    return response.json({ plans: db().prepare('SELECT chapter_id, plan_at, time_zone FROM ao3_release_plans ORDER BY plan_at').all() });
  });
  router.post('/schedule', (request, response) => {
    const { chapterId, planAt, timeZone } = request.body ?? {};
    if (typeof chapterId !== 'string' || !getChapter(chapterId)) throw new Ao3Error('Choose a chapter from the local library.', 404);
    if (typeof planAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(planAt) || !(Date.parse(planAt) > Date.now())) {
      throw new Ao3Error('Choose a future date and time.', 400);
    }
    if (typeof timeZone !== 'string' || !/^[\w/+.-]{1,100}$/.test(timeZone)) throw new Ao3Error('The device time zone could not be read.', 400);
    try { new Intl.DateTimeFormat('en', { timeZone }); }
    catch { throw new Ao3Error('The device time zone could not be read.', 400); }
    db().prepare(`INSERT INTO ao3_release_plans (chapter_id, plan_at, time_zone) VALUES (?, ?, ?)
      ON CONFLICT (chapter_id) DO UPDATE SET plan_at=excluded.plan_at, time_zone=excluded.time_zone`).run(chapterId, planAt, timeZone);
    return response.json({ plan: { chapter_id: chapterId, plan_at: planAt, time_zone: timeZone } });
  });
  router.post('/open', async (_request, response) => {
    await run(() => browser.open());
    return response.json({ opened: true });
  });
  router.post('/check', async (request, response) => {
    const { chapter, work, allowEarlier } = details(request.body);
    return response.json(await run(() => browser.check(work, chapter, allowEarlier)));
  });
  router.post('/draft', async (request, response) => {
    const { chapter, work, allowEarlier } = details(request.body);
    if (request.body.confirmDraft !== true || !Number.isSafeInteger(request.body.position)) {
      throw new Ao3Error('Check the target and confirm the draft before uploading.', 400);
    }
    let recorded = false;
    try {
      const draft = await run(() => browser.save(work, chapter, allowEarlier, position => {
        if (position !== request.body.position) throw new Ao3Error('The AO3 chapter order changed. Check the target again before uploading.');
        db().prepare('INSERT INTO ao3_drafts (chapter_id, work_id, intended_position, draft_position) VALUES (?, ?, ?, ?)')
          .run(chapter.id, work.id, chapter.number, position);
        recorded = true;
      }));
      db().prepare('UPDATE ao3_drafts SET remote_id = ?, review_url = ? WHERE chapter_id = ?').run(draft.id, draft.url, chapter.id);
      return response.status(201).json({ draft });
    } catch (error) {
      if (recorded) throw new Ao3Error('The save may have reached AO3. Check Manage Chapters for the draft before retrying. The reader will not submit a second copy.');
      throw error;
    }
  });
  return { router, close: () => browser.close() };
}
