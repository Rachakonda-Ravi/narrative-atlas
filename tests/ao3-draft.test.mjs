import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ao3Work, chapterRows, draftPosition, isOnlyDraftSubmission, verifiedDraft } from '../backend/ao3-draft.mjs';

const work = ao3Work('https://archiveofourown.org/works/100/chapters/123?view_adult=true');
const chapter = { story: 'Example story', number: '3', title: 'New chapter', html: '<p>First line.</p>\n<p>Another line.</p>' };
const manage = '<div id="manage-chapters"><ul id="sortable_chapter_list">' +
  '<li id="chapter_121"><input name="chapters[]"><span id="position-for-121">1</span>. Opening <ul><li>Edit</li></ul></li>' +
  '<li id="chapter_122"><input name="chapters[]"><span id="position-for-122">2</span>. <em>Second</em> (Draft)<ul><li>Edit</li></ul></li></ul></div>';

test('AO3 target accepts only HTTPS canonical work and chapter URLs', () => {
  assert.equal(work.form, 'https://archiveofourown.org/works/100/chapters/new');
  for (const url of ['https://archiveofourown.org.example.com/works/100', 'http://archiveofourown.org/works/100',
    'https://user@archiveofourown.org/works/100', 'https://archiveofourown.org/works/100/edit']) assert.throws(() => ao3Work(url));
});

test('reads Manage Chapters and refuses duplicates, occupied positions, and silent out-of-order append', () => {
  const rows = chapterRows(manage);
  assert.deepEqual(rows, [{ id: '121', position: 1, draft: false, title: 'Opening' }, { id: '122', position: 2, draft: true, title: 'Second' }]);
  assert.equal(draftPosition(chapter, rows), 3);
  assert.throws(() => draftPosition({ ...chapter, title: ' second  ' }, rows), /already lists/);
  assert.throws(() => draftPosition({ ...chapter, number: '2' }, rows), /position 2/);
  assert.throws(() => draftPosition({ ...chapter, number: '4' }, rows), /next slot is 3/);
  assert.equal(draftPosition({ ...chapter, number: '4' }, rows, true), 3);
  assert.throws(() => chapterRows('<form><input name="user[login]"></form>'), /Manage Chapters/);
  assert.throws(() => chapterRows(manage.replace('>2</span>', '>4</span>')), /order could not be verified/);
});

test('network guard permits the exact encoded Save As Draft request and rejects publication', () => {
  const expected = { ...chapter, position: 3 };
  const data = new URLSearchParams({ save_button: 'Save as Draft', authenticity_token: 'fixture-token', 'chapter[title]': chapter.title,
    'chapter[position]': '3', 'chapter[content]': chapter.html.replaceAll('\n', '\r\n') });
  const request = { url: work.submit, method: 'POST', contentType: 'application/x-www-form-urlencoded', body: data.toString() };
  assert.equal(isOnlyDraftSubmission(request, work, expected), true);
  assert.equal(isOnlyDraftSubmission({ ...request, url: `${work.submit}/123/post` }, work, expected), false);
  assert.equal(isOnlyDraftSubmission({ ...request, url: 'https://archiveofourown.org/works/101/chapters' }, work, expected), false);
  assert.equal(isOnlyDraftSubmission({ ...request, body: `${request.body}&post_without_preview_button=Post` }, work, expected), false);
  data.set('chapter[position]', '2');
  assert.equal(isOnlyDraftSubmission({ ...request, body: data.toString() }, work, expected), false);
  data.set('chapter[position]', '3');
  data.delete('save_button');
  data.set('preview_button', 'Preview');
  assert.equal(isOnlyDraftSubmission({ ...request, body: data.toString() }, work, expected), false);
});

test('draft status needs the returned preview ID and a matching Draft marker in Manage Chapters', () => {
  const expected = { ...chapter, position: 3 };
  const preview = `${work.submit}/123/preview`;
  const rows = [...chapterRows(manage), { id: '123', title: chapter.title, position: 3, draft: true }];
  assert.deepEqual(verifiedDraft(work, expected, preview, rows), { id: '123', position: 3, url: preview });
  assert.throws(() => verifiedDraft(work, expected, `${work.submit}/123`, rows), /expected draft preview/);
  assert.throws(() => verifiedDraft(work, expected, preview, rows.map(row => ({ ...row, draft: false }))), /could not be confirmed/);
  assert.throws(() => verifiedDraft(work, expected, preview, rows.map(row => ({ ...row, position: 2 }))), /could not be confirmed/);
});
