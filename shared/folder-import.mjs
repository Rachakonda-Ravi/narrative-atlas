export const chapterFile = /^chapter(?=[\s_.:\-–—\d]|$)/i;
export const localChapterFile = /\.(?:docx|html?|zip|txt)$/i;

const collectionFolder = /^(?:chapters?|manuscripts?|drafts?|exports?|documents?|files?|fics?|fictions?|stories|writing|my drive)(?:\s+(?:drafts?|folder|exports?))?$/i;
const sectionFolder = /^(?:act|part|phase|volume|book|chapter)\s+(?:\d+[a-z]?|[ivxlcdm]+)(?:\s*(?:$|[:.\-–—]))/i;

const compact = value => value.normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

function taggedTitle(text) {
  return text.match(/^(?:fiction|fic|story|series|book)(?:\s+title)?\s*[:–—]\s*([^\n]{2,200})$/im)?.[1]?.trim();
}

export function chapterPlacement({ name, folders = [], firstLines = [], known = [] }) {
  const file = name.replace(/\.(?:docx|html?|zip|txt)$/i, '');
  const metadata = taggedTitle(firstLines.join('\n')) ?? taggedTitle(file);
  if (metadata) return known.find(story => compact(story) === compact(metadata)) ?? metadata;
  const candidates = [file, ...firstLines.slice(0, 5), ...folders].map(compact);
  const matched = [...known].filter(Boolean).sort((a, b) => b.length - a.length).find(story => {
    const token = compact(story);
    return token.length > 2 && candidates.some(item => ` ${item} `.includes(` ${token} `));
  });
  if (matched) return matched;
  const namedBook = [...folders].reverse().find(folder => !collectionFolder.test(folder) && !sectionFolder.test(folder));
  return namedBook?.trim() || undefined;
}

export function firstChapterLines(html) {
  return [...html.matchAll(/<(?:p|h[1-6])(?:\s[^>]*)?>([\s\S]*?)<\/(?:p|h[1-6])>/gi)].slice(0, 5)
    .map(match => match[1].replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').trim().slice(0, 300));
}
