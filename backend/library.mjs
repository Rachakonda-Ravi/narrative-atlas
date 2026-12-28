import { createHash } from 'node:crypto';
import { withSceneBreaks } from '../shared/chapter-html.mjs';
import { fictionKey } from '../shared/fiction.mjs';
import { existsSync, mkdirSync } from 'node:fs';
import { basename, extname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { convert, conversionVersion } from './convert.mjs';
import { chapterPlacement, firstChapterLines } from '../shared/folder-import.mjs';

const localPath = new URL('../.local/', import.meta.url);
const readerId = /^[a-f0-9]{64}$/;
let database;

function library() {
  if (!database) {
    mkdirSync(localPath, { recursive: true });
    database = new DatabaseSync(fileURLToPath(new URL('reader.sqlite', localPath)));
    database.exec(`PRAGMA busy_timeout = 5000;
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS chapters (id TEXT PRIMARY KEY, chapter TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS chapter_sources (id TEXT PRIMARY KEY REFERENCES chapters(id), bytes BLOB NOT NULL);
      CREATE TABLE IF NOT EXISTS folder_scans (source TEXT PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS folder_chapters (source TEXT NOT NULL, path TEXT NOT NULL, id TEXT NOT NULL REFERENCES chapters(id), revision TEXT NOT NULL, PRIMARY KEY(source,path));
      CREATE INDEX IF NOT EXISTS folder_chapters_id ON folder_chapters(id);
      CREATE TABLE IF NOT EXISTS tracked_chapters (id TEXT PRIMARY KEY REFERENCES chapters(id));`);
  }
  return database;
}

export function getDriveChapter(source) {
  return getChapter(driveChapterId(source));
}

function driveChapterId({ fileId, version }) {
  return createHash('sha256').update(`drive:${fileId}:${version}`).digest('hex');
}

export async function addChapter(bytes, fileName, { dedupeByStory, tracking, placement, ...metadata } = {}) {
  const id = tracking ? createHash('sha256').update(JSON.stringify([tracking.source, tracking.path, tracking.revision])).update(bytes).digest('hex') :
    metadata.driveSource ? driveChapterId(metadata.driveSource) :
      createHash('sha256').update(extname(fileName).toLowerCase()).update(dedupeByStory ? `\0${metadata.story}\0` : '').update(bytes).digest('hex');
  const existing = getChapter(id);
  if (existing && (existing.conversionVersion ?? 1) >= conversionVersion) return { chapter: existing, duplicate: true };

  const converted = await convert(fileName, bytes);
  if (placement) {
    const story = chapterPlacement({ name: fileName, folders: placement.folders, firstLines: firstChapterLines(converted.html), known: placement.known });
    if (story) metadata.story = story;
  }
  const chapter = existing ? {
    ...existing,
    html: converted.html,
    wordCount: converted.wordCount,
    omittedImages: converted.omittedImages,
    conversionVersion,
  } : { ...converted, ...metadata, id, fileName: basename(fileName), conversionVersion, importedAt: new Date().toISOString() };
  if (existing) {
    const result = library().prepare(`UPDATE chapters SET chapter = ? WHERE id = ?
      AND COALESCE(json_extract(chapter, '$.conversionVersion'), 1) < ?`).run(JSON.stringify(chapter), id, conversionVersion);
    return { chapter: result.changes ? chapter : getChapter(id), duplicate: true, reconverted: result.changes > 0 };
  }
  const db = library();
  const insert = db.prepare('INSERT INTO chapters (id, chapter) VALUES (?, ?) ON CONFLICT (id) DO NOTHING');
  if (!metadata.driveSource && !tracking) {
    const result = insert.run(id, JSON.stringify(chapter));
    return result.changes ? { chapter, duplicate: false } : { chapter: getChapter(id), duplicate: true };
  }
  db.exec('BEGIN IMMEDIATE');
  let result;
  try {
    result = insert.run(id, JSON.stringify(chapter));
    if (result.changes && metadata.driveSource) db.prepare('INSERT INTO chapter_sources (id, bytes) VALUES (?, ?)').run(id, bytes);
    if (result.changes && tracking) db.prepare('INSERT INTO tracked_chapters VALUES (?)').run(id);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  return result.changes ? { chapter, duplicate: false } : { chapter: getChapter(id), duplicate: true };
}

export function getChapter(id) {
  if (!readerId.test(id)) return null;
  const row = library().prepare('SELECT chapter FROM chapters WHERE id = ?').get(id);
  if (!row) return null;
  const chapter = JSON.parse(row.chapter);
  chapter.html = withSceneBreaks(chapter.html);
  return chapter;
}

export function listChapters() {
  const chapters = library().prepare(`SELECT json_remove(chapter, '$.html') AS summary FROM chapters
    WHERE EXISTS (SELECT 1 FROM folder_chapters WHERE folder_chapters.id = chapters.id)
    OR (NOT EXISTS (SELECT 1 FROM tracked_chapters WHERE tracked_chapters.id = chapters.id)
      AND NOT EXISTS (SELECT 1 FROM tracked_chapters JOIN chapters AS managed USING(id)
        WHERE json_extract(managed.chapter, '$.driveSource.fileId')=json_extract(chapters.chapter, '$.driveSource.fileId')))
    `).all();
  return chapters.map(row => JSON.parse(row.summary)).sort((first, second) =>
    (first.story ?? '').localeCompare(second.story ?? '') ||
    ((first.number === null ? Infinity : Number(first.number)) - (second.number === null ? Infinity : Number(second.number))) ||
    first.title.localeCompare(second.title));
}

export function folderEntries(source) {
  return library().prepare('SELECT path, id, revision FROM folder_chapters WHERE source=?').all(source);
}

export function deleteBook(story) {
  const db = library();
  const plans = fileURLToPath(new URL('ao3-drafts.sqlite', localPath));
  let attachedPlans = false;
  db.prepare('ATTACH DATABASE ? AS workspace').run(fileURLToPath(new URL('workspace.sqlite', localPath)));
  try {
    if (existsSync(plans)) {
      db.prepare('ATTACH DATABASE ? AS publishing').run(plans);
      attachedPlans = true;
    }
    db.exec('BEGIN IMMEDIATE');
    const sources = new Set();
    const chapters = db.prepare("SELECT id, json_extract(chapter,'$.story') AS story FROM chapters").all();
    for (const chapter of chapters) {
      if (fictionKey(chapter) !== story) continue;
      if (attachedPlans) db.prepare('DELETE FROM publishing.ao3_release_plans WHERE chapter_id=?').run(chapter.id);
      for (const row of db.prepare('SELECT source FROM folder_chapters WHERE id=?').all(chapter.id)) sources.add(row.source);
      for (const table of ['folder_chapters', 'tracked_chapters', 'chapter_sources', 'chapters']) {
        db.prepare('DELETE FROM ' + table + ' WHERE id=?').run(chapter.id);
      }
    }
    for (const source of sources) db.prepare('DELETE FROM folder_scans WHERE source=?').run(source);
    db.prepare('DELETE FROM workspace.workspace_revisions WHERE record_id IN (SELECT id FROM workspace.workspace_records WHERE story=?)').run(story);
    db.prepare('DELETE FROM workspace.workspace_records WHERE story=?').run(story);
    db.prepare('DELETE FROM workspace.workspace_fictions WHERE title=?').run(story);
    db.exec('COMMIT');
    return { sources: [...sources] };
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw error;
  } finally {
    if (attachedPlans) db.exec('DETACH DATABASE publishing');
    db.exec('DETACH DATABASE workspace');
  }
}

export function commitFolderScan(source, claims) {
  const db = library();
  db.exec('BEGIN IMMEDIATE');
  try {
    const tracked = db.prepare('SELECT 1 FROM tracked_chapters WHERE id=?');
    const deleteOld = db.prepare('DELETE FROM folder_chapters WHERE source=?');
    const insert = db.prepare('INSERT INTO folder_chapters VALUES (?, ?, ?, ?)');
    deleteOld.run(source);
    for (const item of claims) {
      if (!tracked.get(item.id)) throw new Error('The folder scan referenced a chapter outside its imports.');
      insert.run(source, item.path, item.id, item.revision);
    }
    db.exec('COMMIT');
  } catch (error) { db.exec('ROLLBACK'); throw error; }
}

export function folderSettings(prefix) {
  return library().prepare('SELECT data FROM folder_scans WHERE source LIKE ?').all(`${prefix}%`).map(row => JSON.parse(row.data));
}

export function saveFolderSetting(setting) {
  library().prepare('INSERT INTO folder_scans VALUES (?, ?) ON CONFLICT(source) DO UPDATE SET data=excluded.data').run(setting.id, JSON.stringify(setting));
}
