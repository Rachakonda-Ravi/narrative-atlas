const text = label => ({ label, type: 'text' });
const choice = (label, options) => ({ label, type: 'choice', options });
const chapterNumber = label => ({ label, type: 'number' });
const chapter = { label: 'Source chapter', type: 'chapter' };
const prerequisite = { label: 'Required timeline event', type: 'event' };
const act = text('Act');
const phase = text('Phase');

export const recordTypes = {
  ideas: { singular: 'idea', body: 'Idea in your own words', fields: {
    fromChapter: chapterNumber('Earliest chapter'), act, phase, prerequisite, status: choice('Idea status', ['Saved', 'Used']),
  } },
  knowledge: { singular: 'lore entry', universal: true, body: 'Claim and supporting evidence', fields: {
    chapter, act, phase, perspective: choice('Whose knowledge?', ['Fiction truth', 'Universal truth', 'Character knowledge', 'Reader knowledge']),
    source: text('Source or character'), url: { label: 'Source link', type: 'url' }, status: choice('Review status', ['Proposed', 'Author confirmed']),
    contradiction: text('Exact wording that conflicts with this lore'),
  } },
  characters: { singular: 'character', body: 'Profile and knowledge limits', fields: {
    identity: text('Universal identity'), world: text('World'), incarnation: choice('Incarnation rule', ['Ordinary', 'Oblivion', 'Eternity']), chapter,
  } },
  timeline: { singular: 'event', body: 'Event and consequences', fields: {
    chapterNumber: chapterNumber('Chapter number'), act, phase, prerequisite, status: choice('Event status', ['Planned', 'Occurred']),
  } },
  canon: { singular: 'canon source', universal: true, body: 'Source notes or excerpt', fields: {
    fandom: text('Fandom'), era: text('Era'), continuity: choice('Source type', ['Official canon', 'Alternate continuity', 'Mythology', 'Fan interpretation', 'Author override']),
    url: { label: 'Source link', type: 'url' },
    contradiction: text('Exact wording that conflicts with this source'),
  } },
  learning: { singular: 'reference', universal: true, body: 'Reference text or excerpt', fields: {
    source: text('Source or author'), url: { label: 'Source link', type: 'url' }, category: choice('Category', ['Writing craft', 'Style guide', 'Worldbuilding', 'Research']),
  } },
  editorial: { singular: 'review note', body: 'Author notes or accepted wording', fields: {
    chapter, status: choice('Review status', ['Open', 'Resolved', 'Intentional wording']),
  } },
};

export const numberPattern = /^\d{1,6}(?:\.\d{1,4})?$/;

export function ideaState(record, events, currentChapter) {
  const { status, fromChapter, prerequisite } = record.fields;
  if (status === 'Used') return 'Used';
  if (fromChapter && (!currentChapter || Number(currentChapter) < Number(fromChapter))) return `From chapter ${fromChapter}`;
  if (prerequisite && !events.some(event => event.id === prerequisite && event.fields.status === 'Occurred')) return 'Waiting for timeline event';
  return 'Ready to consider';
}

export function timelineOrder(records) {
  return [...records].sort((left, right) =>
    Number(left.fields.chapterNumber || Infinity) - Number(right.fields.chapterNumber || Infinity) || left.title.localeCompare(right.title));
}
