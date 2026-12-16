import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chapterFile, chapterPlacement, firstChapterLines, localChapterFile } from '../shared/folder-import.mjs';
import { createDriveFiles } from '../backend/drive-files.mjs';

test('nested chapter imports preserve fiction boundaries and accept explicit document metadata', () => {
  assert.equal(chapterFile.test('Chapter_01.docx'), true);
  assert.equal(chapterFile.test('Chapters outline.docx'), false);
  assert.equal(localChapterFile.test('Chapter 01.txt'), true);
  assert.equal(chapterPlacement({ name: 'Chapter 01 - Dusk.docx', folders: ['Stories', 'Nightfall', 'Act 2', 'Chapters'] }), 'Nightfall');
  assert.equal(chapterPlacement({ name: 'Chapter 07.docx', folders: ['Scans'], firstLines: firstChapterLines('<h1>Fiction: Northwind</h1><p>Chapter Seven</p>') }), 'Northwind');
  assert.equal(chapterPlacement({ name: 'Chapter 3 - Northwind - Storm.docx', folders: ['Scans'], known: ['Northwind'] }), 'Northwind');
});

test('Drive scans visit all descendants and collect chapter documents only', async () => {
  const folderType = 'application/vnd.google-apps.folder';
  const docType = 'application/vnd.google-apps.document';
  const root = { id: 'root1', name: 'Stories', mimeType: folderType };
  const nested = { id: 'nested1', name: 'Storm', mimeType: folderType, parents: [root.id] };
  const act = { id: 'act1', name: 'Act 1', mimeType: folderType, parents: [nested.id] };
  const files = {
    root1: [nested], nested1: [act, { id: 'outline1', name: 'Outline', mimeType: docType }],
    act1: [{ id: 'chapter12', name: 'Chapter 12 - A Storm', mimeType: docType }],
  };
  const drive = createDriveFiles({ getToken: () => 'fixture-token', request: async url => {
    if (url.pathname.endsWith('/root1')) return Response.json(root);
    const id = url.searchParams.get('q').match(/'([^']+)' in parents/)[1];
    return Response.json({ files: files[id] });
  } });
  const result = await drive.scanChapters(root.id);
  assert.deepEqual(result.files.map(item => item.file.id), ['chapter12']);
  assert.deepEqual(result.files[0].trail.map(item => item.name), ['Stories', 'Storm', 'Act 1']);
});
