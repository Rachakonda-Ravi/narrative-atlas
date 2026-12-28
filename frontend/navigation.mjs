export const publicBuild = import.meta.env?.MODE === 'public';

export const sections = [
  { label: 'Workspace', items: [
    ['home', 'Home', '⌂'], ['library', 'Library', '▤'], ['import', 'Import', '↓'], ['preview', 'Chapter preview', '◫'], ['upload', 'Publishing', '↗'],
  ] },
  { label: 'Review', items: [
    ['editorial', 'Checks', '✓'], ['ideas', 'Suggestions', '◈'],
  ] },
  { label: 'Knowledge', items: [
    ['continuity', 'Continuity Centre', '↔'], ['knowledge', 'Knowledge Vault', '▣'], ['characters', 'Character Registry', '◎'], ['timeline', 'Timeline', '⋯'], ['canon', 'Canon Research', '⌕'], ['learning', 'Learning Centre', '▱'],
  ] },
  { label: 'Tools', items: [
    ['activity', 'Activity Log', '≡'], ['extensions', 'Extensions', '⊕'], ['settings', 'Settings', '⚙'],
  ] },
];

export const sectionNames = Object.fromEntries(sections.flatMap(section => section.items.map(([id, name]) => [id, name])));

export function readRoute(search) {
  const params = new URLSearchParams(search);
  const requested = params.get('page');
  const chapter = params.get('chapter');
  const oauth = params.has('drive');
  const page = oauth ? 'import' : Object.hasOwn(sectionNames, requested) ? requested : chapter ? 'preview' : 'home';
  const paragraph = params.get('paragraph');
  return { page, chapter, story: params.get('story'), record: params.get('record'),
    section: /^\d{1,6}$/.test(params.get('section') ?? '') ? Number(params.get('section')) : null,
    paragraph: page === 'preview' && /^\d{1,6}$/.test(paragraph ?? '') && Number(paragraph) > 0 ? Number(paragraph) : null,
    source: oauth || params.get('source') === 'drive' ? 'drive' : 'local',
    tab: ['ffn', 'schedule'].includes(params.get('tab')) ? params.get('tab') : 'drafts' };
}

export function routeHref({ page, chapter, story, source, tab, record, paragraph, section }) {
  const params = new URLSearchParams();
  if (page !== 'home') params.set('page', page);
  if (chapter && ['preview', 'upload', 'editorial'].includes(page)) params.set('chapter', chapter);
  if (paragraph && page === 'preview') params.set('paragraph', paragraph);
  if (story && page !== 'home') params.set('story', story);
  if (record) params.set('record', record);
  if (section != null && page === 'knowledge') params.set('section', section);
  if (page === 'import' && source === 'drive') params.set('source', 'drive');
  if (page === 'upload' && ['ffn', 'schedule'].includes(tab)) params.set('tab', tab);
  const base = import.meta.env?.BASE_URL ?? "/";
  return params.size ? `${base}?${params}` : base;
}

export const themes = { system: 'System', light: 'Light', dark: 'Dark', ocean: 'Ocean', plum: 'Plum', amber: 'Amber', midnight: 'Midnight' };
export const readTheme = value => Object.hasOwn(themes, value) ? value : 'system';
