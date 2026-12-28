import assert from 'node:assert/strict';
import { test } from 'node:test';
import { auditFiction, datedRange } from '../backend/continuity-index.mjs';

test('appearance changes link both chapters in story order and normalize equivalent colors', () => {
  const chapter = (number, text) => ({ id: String(number), number, story: 'Harbor', passages: [{ text, paragraph: 3 }] });
  const report = auditFiction([], [chapter(2, 'Mira’s eyes were green. Mira had grey hair.'),
    chapter(1, 'Mira had blue eyes. Mira had gray hair.')]);
  const changes = report.findings.filter(item => item.kind === 'character');
  assert.equal(changes.length, 1);
  assert.equal(changes[0].source.id, '2');
  assert.equal(changes[0].compared.id, '1');
  assert.equal(changes[0].compared.paragraph, 3);
  assert.equal(datedRange('Date: 2025-02-29'), null);
  assert.equal(datedRange('Date: 2024-02-29').start, '2024-02-29');
});
import { findReferenceSections, masterReferences, referenceSections } from '../shared/reference-reading.mjs';

test('automatic chronology uses explicit dated rows and reports the original evidence', () => {
  const body = `Division 1: Chapter archive
Ch. 60
Nov 3, 1990
A river
A small journey.
Ch. 61
Nov 2 to Nov 10, 1990
Drafting in stone
The story continues.
Group B: Later questions`;
  assert.equal(datedRange('Feb 30, 1990'), null);
  assert.equal(datedRange('Nov 14'), null);
  const report = auditFiction([{ id: 'tracker', kind: 'knowledge', title: 'Tracker', body, story: 'Story' }], []);
  assert.deepEqual(report.events.map(item => [item.number, item.start, item.end]), [['60', '1990-11-03', '1990-11-03'], ['61', '1990-11-02', '1990-11-10']]);
  assert.equal(report.findings[0].source.line, 5);
  assert.equal(report.findings[0].compared.id, 'tracker');
});

test('character checks compare explicit descriptions to story profiles and suppress a negated description', () => {
  const lore = { id: 'lore', title: 'Local lore', kind: 'knowledge', story: 'Story',
    body: '3. Character Personality Bible\n3.1 Main cast\nHestia (Vesta): Personality: Warm, deeply caring and devoted to her friends.\n4. The setting' };
  const chapter = { id: 'chapter', title: 'Sample chapter', story: 'Story', number: '1', passages: [
    { text: 'Hestia was not uncaring.', paragraph: 1 }, { text: 'Hestia was uncaring toward all her old friends.', paragraph: 2 },
  ] };
  const result = auditFiction([lore], [chapter]);
  assert.equal(result.profiles.length, 1);
  assert.equal(result.findings.length, 1);
  assert.equal(result.findings[0].source.id, 'chapter');
  assert.equal(result.findings[0].compared.id, lore.id);
  assert.match(result.findings[0].quote, /toward all her old friends/);
});

test('reference search ranks section matches and links to the matching line, excluding Learn excerpts', () => {
  const guide = { id: 'guide', title: 'Master Guide', kind: 'knowledge', fields: {}, story: '',
    body: 'Master Guide\nDivision 1: Rules\nEach entry shape belongs to a family.\nTier 1: Domain Creators\nDetails.' };
  const learn = { id: 'pdf', title: 'PDF', kind: 'learning', fields: { category: 'Writing craft' }, body: 'Entry shape.' };
  const sections = referenceSections(guide);
  assert.deepEqual(sections.map(item => item.title), ['Division 1: Rules', 'Tier 1: Domain Creators']);
  const [result] = findReferenceSections(masterReferences([guide, learn]), 'entry shapes');
  assert.equal(result.id, 'guide');
  assert.equal(result.section, 2);
  assert.equal(result.sectionTitle, 'Division 1: Rules');
});

test('learns manuscript characteristics and compares matching lore from a master guide', () => {
  const guide = { id: 'guide', title: 'Story bible', kind: 'knowledge', story: '',
    body: '# Characters\nCharacter: Iona\nPersonality: Reserved and observant.\n# World rules\nGate material: Brass' };
  const chapter = { id: 'chapter', title: 'Departure', story: 'Story', number: '1', passages: [
    { text: 'Iona was stoic and protective.', paragraph: 1 },
    { text: 'Vale said, “Wait.”', paragraph: 2 },
    { text: 'Vale was reckless by the harbor.', paragraph: 3 },
    { text: 'Lore: Gate material = Iron', paragraph: 4 },
  ] };
  const report = auditFiction([guide], [chapter]);
  assert.equal(report.profiles.find(item => item.name === 'Iona').source.id, guide.id);
  assert.equal(report.candidates.find(item => item.name === 'Vale').observations[0].source.paragraph, 3);
  assert.equal(report.candidates.find(item => item.name === 'Iona').observations[0].source.paragraph, 1);
  const conflict = report.findings.find(item => item.kind === 'lore');
  assert.equal(conflict.source.paragraph, 4);
  assert.equal(conflict.compared.id, guide.id);
  assert.equal(auditFiction([guide], []).candidates.length, 0);
});

test('checks later chapters after a busy chapter and links findings to both sides of a conflict', () => {
  const noisy = Array.from({ length: 55 }, (_, index) => ({ text: 'The copper gate opens at noon.', paragraph: index + 3 }));
  const chapters = [
    { id: 'first', title: 'Departure', number: '1', passages: [
      { text: 'Date: May 6, 2028', paragraph: 1 }, { text: 'They they waved.', paragraph: 2 }, ...noisy,
    ] },
    { id: 'later', title: 'Return', number: '2', passages: [
      { text: 'Date: May 4, 2028', paragraph: 1 }, { text: 'The copper gate opens at noon.', paragraph: 2 },
    ] },
    { id: 'quiet', title: 'Harbor', number: '3', passages: [{ text: 'Iona looked across the harbor.', paragraph: 1 }] },
  ];
  const record = { id: 'rule', title: 'Gate schedule', kind: 'canon', body: 'The gate is closed at noon.', fields: { contradiction: 'opens at noon' } };
  const report = auditFiction([record], chapters);
  assert.deepEqual(report.chapterChecks.map(item => [item.id, item.findings.grammar, item.findings.timeline, item.findings.canon]),
    [['first', 1, 1, 50], ['later', 0, 1, 1], ['quiet', 0, 0, 0]]);
  assert.equal(report.grammarFindings[0].source.paragraph, 2);
  assert.equal(report.findings.filter(item => item.kind === 'timeline').length, 1);
});
