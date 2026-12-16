import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createWorkspaceStore } from '../backend/workspace-store.mjs';
import { chapterPassages } from '../backend/workspace-routes.mjs';
import { generateText } from '../backend/workspace-ai.mjs';
import { extractPdfReference } from '../backend/pdf-reference.mjs';
import { ideaState } from '../shared/workspace.mjs';
import { locateEvidence, proofFindings, timelineFindings } from '../shared/manuscript-review.mjs';

function workspace(t) {
  const chapters = [{ id: 'twelve', story: 'Heart', number: '12' }, { id: 'nineteen', story: 'Ravens', number: '19' }];
  const store = createWorkspaceStore(':memory:', { listChapters: () => chapters, getChapter: id => chapters.find(item => item.id === id) });
  t.after(store.close);
  return store;
}

const entry = (kind, title, fields = {}, story = 'Heart') => ({ kind, title, story, fields, body: 'Original text.' });

test('fiction records have separate scopes, universal sources and revision history', t => {
  const store = workspace(t);
  assert.equal(store.createFiction(' A New Fiction '), 'A New Fiction');
  assert.throws(() => store.createFiction('heart'), { status: 409 });
  assert.throws(() => store.createFiction('A new fiction'), { status: 409 });
  const idea = store.save({ ...entry('ideas', 'A clue'), body: '  Preserve my phrasing.\n' });
  assert.equal(idea.body, '  Preserve my phrasing.\n');
  store.save(entry('knowledge', 'Local lore', { chapter: 'twelve' }));
  store.save(entry('knowledge', 'Universal lore', {}, ''));
  assert.throws(() => store.save(entry('knowledge', 'Wrong source', { chapter: 'nineteen' })), /this fiction/);
  assert.throws(() => store.save(entry('ideas', 'Universal idea', {}, '')), /Open a fiction/);
  assert.deepEqual(store.list('Ravens'), []);
  assert.deepEqual(store.list('').map(item => item.title), ['Universal lore']);
  const updated = store.save({ ...idea, title: 'The first clue' }, idea.id);
  assert.equal(updated.revision, 2);
  assert.throws(() => store.save(idea, idea.id), { status: 409 });
  const archived = store.save({ ...updated, archived: true }, idea.id);
  assert.equal(store.list('Heart').some(record => record.id === idea.id), false);
  assert.equal(store.list('Heart', true).find(record => record.id === idea.id).archived, true);
  assert.equal(store.save({ ...archived, archived: false }, idea.id).archived, false);
  assert.deepEqual(store.history(idea.id).map(item => item.revision), [4, 3, 2, 1]);
  assert.equal(store.activity('Heart').length, 5);
  assert.deepEqual(store.exportRecords().fictions, ['A New Fiction']);
});

test('timeline prerequisite cycles, opportunity reminders and incarnation constraints use fiction boundaries', t => {
  const store = workspace(t);
  const gate = store.save(entry('timeline', 'Open the gate', { chapterNumber: '19', status: 'Planned' }));
  const arrival = store.save(entry('timeline', 'Arrive', { prerequisite: gate.id, chapterNumber: '18', status: 'Occurred' }));
  const idea = store.save(entry('ideas', 'Return', { prerequisite: gate.id, fromChapter: '20' }));
  assert.throws(() => store.save({ ...gate, fields: { ...gate.fields, prerequisite: arrival.id } }, gate.id), /cannot form a loop/);
  assert.throws(() => store.save(entry('timeline', 'Cross-scope event', { prerequisite: gate.id }, 'Ravens')), /this fiction/);
  assert.equal(timelineFindings([gate, arrival]).length, 2);
  assert.equal(ideaState(idea, [gate, arrival], '19'), 'From chapter 20');
  assert.equal(ideaState(idea, [gate, arrival], '20'), 'Waiting for timeline event');
  assert.equal(ideaState(idea, [{ ...gate, fields: { status: 'Occurred' } }], '20'), 'Ready to consider');
  store.save(entry('characters', 'One', { incarnation: 'Eternity', identity: 'Eternity', world: 'World A' }));
  assert.throws(() => store.save(entry('characters', 'Two', { incarnation: 'Eternity', identity: 'Eternity', world: 'world a' })), { status: 409 });
  store.save(entry('characters', 'Two elsewhere', { incarnation: 'Eternity', identity: 'Eternity', world: 'World A' }, 'Ravens'));
  for (let index = 1; index <= 6; index++) store.save(entry('characters', `Character ${index}`, { incarnation: 'Oblivion', identity: `Identity ${index}` }));
  assert.throws(() => store.save(entry('characters', 'Extra', { incarnation: 'Oblivion', identity: 'Another identity' })), /up to six/);
});

test('local review attaches evidence to the exact source scene and paragraph', () => {
  const passages = chapterPassages('<p>The gate is open.</p><hr><p>She saw the the <strong>gate</strong> !</p>');
  assert.deepEqual(passages.map(({ scene, paragraph }) => [scene, paragraph]), [[1, 1], [2, 2]]);
  assert.deepEqual(proofFindings(passages).map(item => [item.title, item.scene, item.paragraph]),
    [['Repeated word', 2, 2], ['Space before punctuation', 2, 2]]);
  assert.equal(locateEvidence(passages, 'GATE').length, 2);
});

test('the selected AI provider receives only the supplied prompt and its API key', async () => {
  const input = { model: 'sample-model', apiKey: 'sample-key', prompt: 'Review this synthetic text.' };
  for (const provider of ['openai', 'gemini']) {
    const result = await generateText({ ...input, provider }, async (url, options) => {
      const payload = JSON.parse(options.body);
      if (provider === 'openai') {
        assert.equal(url, 'https://api.openai.com/v1/responses');
        assert.equal(options.headers.Authorization, `Bearer ${input.apiKey}`);
        assert.equal(payload.input, input.prompt);
        assert.equal(payload.store, false);
        return Response.json({ status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: 'Checked.' }] }] });
      }
      assert.match(url, /^https:\/\/generativelanguage.googleapis.com\/v1beta\/models\/sample-model:generateContent$/);
      assert.equal(options.headers['x-goog-api-key'], input.apiKey);
      assert.equal(payload.contents[0].parts[0].text, input.prompt);
      return Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ thought: true, text: 'Internal' }, { text: 'Checked.' }] } }] });
    });
    assert.deepEqual(result, { text: 'Checked.', model: input.model, provider, incomplete: false });
  }
});

test('PDF references extract selectable text with a page citation', async () => {
  const drawing = 'BT /F1 16 Tf 20 90 Td (Local reference) Tj ET';
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 120] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', `<< /Length ${drawing.length} >>\nstream\n${drawing}\nendstream`];
  let pdf = '%PDF-1.4\n';
  const positions = objects.map((content, index) => {
    const offset = pdf.length;
    pdf += `${index + 1} 0 obj\n${content}\nendobj\n`;
    return `${String(offset).padStart(10, '0')} 00000 n \n`;
  });
  const xref = pdf.length;
  pdf += `xref\n0 6\n0000000000 65535 f \n${positions.join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  assert.deepEqual(await extractPdfReference(Buffer.from(pdf)), { text: '[Page 1]\nLocal reference', first: 1, last: 1, pageCount: 1, truncated: false });
  await assert.rejects(extractPdfReference(Buffer.from(pdf), '2'), /has 1 pages/);
});
