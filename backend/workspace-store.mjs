import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { fictionKey, UNFILED } from '../shared/fiction.mjs';
import { numberPattern, recordTypes } from '../shared/workspace.mjs';

export class WorkspaceError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

function fieldText(value, length, label, required = false) {
  if (value === undefined && !required) return '';
  if (typeof value !== 'string' || value.length > length || (required && !value.trim())) {
    throw new WorkspaceError(`${label} needs ${required ? '1 to' : 'at most'} ${length.toLocaleString()} characters.`);
  }
  return value;
}

const decode = row => ({ ...row, archived: Boolean(row.archived), fields: JSON.parse(row.fields) });
const labelKey = value => value.normalize('NFKC').trim().toLocaleLowerCase('en');

export function createWorkspaceStore(fileName, { listChapters = () => [], getChapter = () => null } = {}) {
  const db = new DatabaseSync(fileName);
  db.exec(`PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS workspace_fictions (title TEXT PRIMARY KEY, title_key TEXT UNIQUE NOT NULL);
    CREATE TABLE IF NOT EXISTS workspace_records (
      id TEXT PRIMARY KEY, story TEXT NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL,
      fields TEXT NOT NULL, archived INTEGER NOT NULL, revision INTEGER NOT NULL, updated TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS workspace_records_scope ON workspace_records(story, kind, archived);
    CREATE TABLE IF NOT EXISTS workspace_revisions (
      record_id TEXT NOT NULL, revision INTEGER NOT NULL, snapshot TEXT NOT NULL, PRIMARY KEY(record_id, revision));`);
  const select = db.prepare('SELECT * FROM workspace_records WHERE id = ?');
  const ownRecords = db.prepare('SELECT * FROM workspace_records WHERE story = ? AND archived = 0 ORDER BY updated DESC, title');
  const fictionNames = () => db.prepare('SELECT title FROM workspace_fictions ORDER BY title').all().map(row => row.title);
  const knownStory = story => story === UNFILED && listChapters().some(item => fictionKey(item) === UNFILED) ||
    fictionNames().includes(story) || listChapters().some(item => fictionKey(item) === story);

  function checkScope(story) {
    if (typeof story !== 'string' || (story && !knownStory(story))) throw new WorkspaceError('Choose a fiction from the library.', 404);
  }

  function findRelation(value, kind, story) {
    const row = select.get(value);
    if (!row || row.kind !== kind || row.story !== story || row.archived) throw new WorkspaceError('Choose an active record from this fiction.');
    return decode(row);
  }

  function sanitizeFields(kind, fields, story, id, previous) {
    if (!fields || typeof fields !== 'object' || Array.isArray(fields)) throw new WorkspaceError('Record fields are missing.');
    return Object.fromEntries(Object.entries(recordTypes[kind].fields).map(([name, spec]) => {
      const limit = spec.type === 'multiline' ? 30000 : spec.type === 'url' ? 2048 : 240;
      const raw = fieldText(fields[name], limit, spec.label);
      const value = spec.type === 'multiline' ? raw : raw.trim();
      if (!value) return [name, spec.options?.[0] ?? ''];
      if (spec.options && !spec.options.includes(value)) throw new WorkspaceError(`Choose a valid value for ${spec.label}.`);
      if (spec.type === 'number' && !numberPattern.test(value)) throw new WorkspaceError(`${spec.label} must be a chapter number, such as 18 or 37.5.`);
      if (spec.type === 'url') {
        let url;
        try { url = new URL(value); } catch { throw new WorkspaceError('Enter a complete HTTP or HTTPS source link.'); }
        if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new WorkspaceError('Use an HTTP or HTTPS source link.');
      }
      if (spec.type === 'chapter') {
        const source = getChapter(value);
        if (!source || fictionKey(source) !== story) throw new WorkspaceError('Choose a source chapter from this fiction.');
      }
      if (spec.type === 'event' && value !== previous?.fields[name]) {
        let next = value;
        const visited = new Set([id]);
        while (next) {
          if (visited.has(next)) throw new WorkspaceError('Timeline prerequisites cannot form a loop.');
          visited.add(next);
          next = findRelation(next, 'timeline', story).fields.prerequisite;
        }
      }
      return [name, value];
    }));
  }

  function validateIncarnation(record) {
    const { incarnation, identity, world } = record.fields;
    if (record.kind !== 'characters' || record.archived || incarnation === 'Ordinary') return;
    if (!identity || (incarnation === 'Eternity' && !world)) throw new WorkspaceError('This incarnation needs its universal identity and, for Eternity, a world.');
    const others = ownRecords.all(record.story).filter(row => row.kind === 'characters' && row.id !== record.id).map(decode);
    const sameRule = others.filter(item => item.fields.incarnation === incarnation);
    const duplicate = sameRule.some(item => incarnation === 'Oblivion' ? labelKey(item.fields.identity) === labelKey(identity) : labelKey(item.fields.world) === labelKey(world));
    if (duplicate) throw new WorkspaceError('This fiction already has an incarnation for that identity or world.', 409);
    if (incarnation === 'Oblivion' && sameRule.length >= 6) throw new WorkspaceError('A fiction can have up to six Oblivion incarnations.', 409);
  }

  function save(input, existingId) {
    const story = input?.story;
    const kind = input?.kind;
    const type = Object.hasOwn(recordTypes, kind) && recordTypes[kind];
    if (!type) throw new WorkspaceError('Choose a workspace section.');
    checkScope(story);
    if (!story && !type.universal) throw new WorkspaceError('Open a fiction before saving this record.');
    const id = existingId ?? randomUUID();
    db.exec('BEGIN IMMEDIATE');
    try {
      const row = existingId && select.get(id);
      if (existingId && (!row || row.kind !== kind || row.story !== story)) throw new WorkspaceError('Record not found.', 404);
      if (row && row.revision !== input.revision) throw new WorkspaceError('This record changed in another tab. Refresh it before trying again.', 409);
      const previous = row && decode(row);
      const record = {
        id, story, kind, title: fieldText(input.title, 200, 'Title', true).trim(),
        body: fieldText(input.body, 150000, 'Text'), fields: sanitizeFields(kind, input.fields, story, id, previous),
        archived: Boolean(row && input.archived === true), revision: (row?.revision ?? 0) + 1, updated: new Date().toISOString(),
      };
      validateIncarnation(record);
      db.prepare(`INSERT INTO workspace_records VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET title=excluded.title, body=excluded.body, fields=excluded.fields,
        archived=excluded.archived, revision=excluded.revision, updated=excluded.updated`)
        .run(id, story, kind, record.title, record.body, JSON.stringify(record.fields), Number(record.archived), record.revision, record.updated);
      db.prepare('INSERT INTO workspace_revisions VALUES (?, ?, ?)').run(id, record.revision, JSON.stringify(record));
      db.exec('COMMIT');
      return record;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  return {
    fictionNames,
    knownStory,
    createFiction(value) {
      const title = fieldText(value, 200, 'Fiction title', true).trim();
      const key = labelKey(title);
      if ([UNFILED, ...listChapters().map(fictionKey)].some(existing => labelKey(existing) === key) ||
        !db.prepare('INSERT OR IGNORE INTO workspace_fictions VALUES (?, ?)').run(title, key).changes) {
        throw new WorkspaceError('This fiction already exists.', 409);
      }
      return title;
    },
    list(story, archived = false) {
      checkScope(story);
      const rows = archived ? db.prepare('SELECT * FROM workspace_records WHERE story = ? ORDER BY updated DESC, title').all(story) : ownRecords.all(story);
      return rows.map(decode);
    },
    history(id) {
      return db.prepare('SELECT snapshot FROM workspace_revisions WHERE record_id = ? ORDER BY revision DESC').all(id).map(row => JSON.parse(row.snapshot));
    },
    exportRecords() {
      return { format: 'narrative-atlas-workspace', version: 1, fictions: fictionNames(),
        records: db.prepare('SELECT * FROM workspace_records ORDER BY story, kind, title').all().map(decode),
        revisions: db.prepare('SELECT snapshot FROM workspace_revisions ORDER BY record_id, revision').all().map(row => JSON.parse(row.snapshot)) };
    },
    activity(story) {
      if (story) checkScope(story);
      return db.prepare(`SELECT record_id AS id, revision, json_extract(snapshot, '$.story') AS story,
        json_extract(snapshot, '$.kind') AS kind, json_extract(snapshot, '$.title') AS title,
        json_extract(snapshot, '$.updated') AS updated, json_extract(snapshot, '$.archived') AS archived
        FROM workspace_revisions WHERE (? = '' OR json_extract(snapshot, '$.story') = ?)
        ORDER BY updated DESC, rowid DESC LIMIT 100`).all(story, story);
    },
    save,
    close: () => db.close(),
  };
}
