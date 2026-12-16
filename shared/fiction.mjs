export const UNFILED = 'local:';

export const fictionKey = chapter => chapter.story?.trim() || UNFILED;
export const fictionName = key => key === UNFILED ? 'Unfiled chapters' : key;

const alphabet = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

export function buildFictions(chapters, fictionNames = []) {
  const groups = Map.groupBy(chapters, fictionKey);
  for (const name of fictionNames) if (!groups.has(name)) groups.set(name, []);
  return new Map([...groups].sort(([left], [right]) => alphabet.compare(fictionName(left), fictionName(right)))
    .map(([key, items]) => [key, [...items].sort(compareChapters)]));
}

function compareChapters(left, right) {
  const leftNumber = left.number ? Number(left.number) : Infinity;
  const rightNumber = right.number ? Number(right.number) : Infinity;
  return leftNumber - rightNumber || alphabet.compare(left.title, right.title) || String(left.id).localeCompare(String(right.id));
}

function actNumber(label) {
  if (/^\d+$/.test(label)) return Number(label);
  const values = { I: 1, V: 5, X: 10, L: 50, C: 100 };
  const digits = [...label.toUpperCase()].map(char => values[char]);
  return digits.reduce((total, value, index) => total + (value < (digits[index + 1] ?? 0) ? -value : value), 0);
}

export function actLabel(value, explicitStart = false) {
  const search = explicitStart ? /^act[\s_.-]+([1-9]\d*|[IVXLC]+)(?=$|[\s_.():–—-])/i :
    /(?:^|[\s_.([:–—-])act[\s_.-]+([1-9]\d*|[IVXLC]+)(?=$|[\s_.()[\]:–—-])/i;
  const label = typeof value === 'string' ? value.trim().match(search)?.[1] : null;
  if (!label) return null;
  const number = actNumber(label);
  return Number.isSafeInteger(number) && number > 0 ? { number, name: `Act ${label.toUpperCase()}` } : null;
}

export function groupByAct(chapters) {
  const groups = new Map();
  for (const chapter of [...chapters].sort(compareChapters)) {
    const act = actLabel(chapter.act, true) ?? actLabel(chapter.fileName ?? chapter.title);
    const number = act?.number ?? Infinity;
    if (!groups.has(number)) groups.set(number, { name: act?.name ?? null, items: [] });
    groups.get(number).items.push(chapter);
  }
  return [...groups].sort(([left], [right]) => left - right).map(([, group]) => group);
}

export function fictionSidebar(groups, active) {
  const others = [...groups.keys()].filter(key => key !== active).sort((left, right) => alphabet.compare(fictionName(right), fictionName(left)));
  return groups.has(active) ? [active, ...others] : [];
}
