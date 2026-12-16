import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readRoute, readTheme, routeHref } from '../frontend/navigation.mjs';
import { actLabel, buildFictions, fictionSidebar, groupByAct } from '../shared/fiction.mjs';

test('home, import, preview, and publishing schedule have separate routes', () => {
  assert.equal(readRoute('').page, 'home');
  const schedule = { page: 'upload', chapter: 'chapter1', tab: 'schedule' };
  assert.deepEqual(readRoute(routeHref(schedule).slice(1)), { ...schedule, story: null, record: null, section: null, paragraph: null, source: 'local' });
  const drive = { page: 'import', source: 'drive' };
  assert.equal(routeHref({ ...drive, chapter: 'ignored' }), '/?page=import&source=drive');
});

test('fiction selection survives links between contents, preview, publishing and knowledge', () => {
  for (const page of ['library', 'preview', 'upload', 'knowledge']) {
    const story = 'A & B: two worlds';
    const route = readRoute(routeHref({ page, story, chapter: 'chapter1' }).slice(1));
    assert.equal(route.page, page);
    assert.equal(route.story, story);
    assert.equal(route.chapter, ['preview', 'upload'].includes(page) ? 'chapter1' : null);
  }
});

test('the fiction sidebar is empty at the shelf and shows the active fiction before descending alphabetical order', () => {
  const chapters = [
    { id: '10', story: 'Echo', number: '10' }, { id: '1', story: 'Echo', number: '1' },
    { id: '2', story: 'Echo', number: '2' }, { id: '2.5', story: 'Echo', number: '2.5' },
    { id: '1a', story: 'Alpha', number: '1' }, { id: '1z', story: 'Zenith', number: '1' },
  ];
  const groups = buildFictions(chapters);
  assert.deepEqual(groups.get('Echo').map(chapter => chapter.id), ['1', '2', '2.5', '10']);
  assert.deepEqual(fictionSidebar(groups, null), []);
  assert.deepEqual(fictionSidebar(groups, 'Echo'), ['Echo', 'Zenith', 'Alpha']);
});

test('only explicit Act labels split contents and chapter numbers stay ordered within each act', () => {
  const chapters = [
    { id: '39', number: '39', act: 'Act II' }, { id: '37.5', number: '37.5', fileName: 'Chapter 37.5 - Home (Act 2).docx' },
    { id: '5', number: '5', fileName: 'Chapter 5 - Act I - Smoke.docx' }, { id: '3', number: '3', fileName: 'Chapter 3 - Action.docx' },
  ];
  assert.deepEqual(groupByAct(chapters).map(group => [group.name, group.items.map(chapter => chapter.id)]),
    [['Act I', ['5']], ['Act 2', ['37.5', '39']], [null, ['3']]]);
  assert.equal(actLabel('Phase 2'), null);
  assert.equal(actLabel('An Act 2 folder', true), null);
});

test('existing chapter links and OAuth callbacks open the appropriate new pages', () => {
  assert.equal(readRoute('?chapter=chapter1').page, 'preview');
  assert.equal(readRoute('?drive=connected&chapter=chapter1').page, 'import');
  assert.equal(readRoute('?drive=failed').source, 'drive');
  assert.equal(readTheme(null), 'system');
  assert.equal(readTheme('dark'), 'dark');
  assert.equal(readTheme('light'), 'light');
  assert.equal(readTheme('invalid'), 'system');
});
