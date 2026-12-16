const headingRules = [
  [/^#{1,4}\s+(.+)$/, line => line.match(/^#+/)[0].length],
  [/^\[([^\]]{2,100})\]$/, () => 1],
  [/^((?:Division|Part|Book|Act|Phase|Group)\s+(?:\d+[A-Z]?|[IVXLCDM]+|[A-Z])\s*[:–—-].+)$/i, () => 1],
  [/^((?:Tier|Chapter|Ch\.)\s+\d+(?:\.\d+)?(?:\s*[:–—-].*|\s*\([^)]+\))?)$/i, () => 2],
  [/^(\d+(?:\.\d+)*\.?(?:\s+)[\p{L}].{1,135})$/u, line => /^\d+\.\d/.test(line) ? 3 : 2],
];

export function referenceSections(record) {
  const lines = (record.body ?? '').split(/\r?\n/);
  const sections = [{ title: 'Overview', level: 1, line: 0, lines: [], indices: [] }];
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index].trim();
    if (index === 0 && normalizeReference(line) === normalizeReference(record.title)) continue;
    const entry = line.length < 145 && headingRules.find(([rule]) => rule.test(line));
    if (entry) {
      const [rule, level] = entry;
      sections.push({ title: line.match(rule)[1], level: level(line), line: index, lines: [], indices: [] });
    } else if (line) {
      sections.at(-1).lines.push(line);
      sections.at(-1).indices.push(index);
    }
  }
  return sections.filter((section, index) => index > 0 || section.lines.length);
}

export function normalizeReference(value) {
  return value.normalize('NFKD').replace(/\p{M}/gu, '').toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function simpleWord(word) {
  if (word.endsWith('ies') && word.length > 4) return `${word.slice(0, -3)}y`;
  return word.endsWith('s') && word.length > 3 && !word.endsWith('ss') ? word.slice(0, -1) : word;
}

export function referenceScore(text, query) {
  const normalized = normalizeReference(text);
  const phrase = normalizeReference(query);
  if (!phrase || !normalized) return 0;
  if (` ${normalized} `.includes(` ${phrase} `)) return 10;
  const content = new Set(normalized.split(' ').map(simpleWord));
  const terms = [...new Set(phrase.split(' ').map(simpleWord))];
  const matches = terms.filter(term => content.has(term)).length;
  if (matches === terms.length) return 6;
  return matches ? 1 : 0;
}

export function findReferenceSections(records, query) {
  if (!normalizeReference(query)) return [];
  const matches = [];
  for (const record of records) {
    const titleScore = referenceScore(record.title, query);
    const sections = referenceSections(record);
    if (titleScore >= 6) matches.push({ id: record.id, title: record.title, scope: record.story, section: null, score: titleScore + 4 });
    for (const section of sections) {
      const lines = [section.title, ...section.lines];
      const quotes = lines.map((text, index) => ({ text, line: index ? section.indices[index - 1] : section.line, score: referenceScore(text, query) })).sort((a, b) => b.score - a.score);
      const score = Math.max(quotes[0].score, referenceScore(lines.join(' '), query));
      if (score) {
        const quote = quotes[0].text;
        const target = normalizeReference(query).split(' ').sort((a, b) => b.length - a.length).find(term => quote.toLocaleLowerCase().includes(term));
        const offset = target ? Math.max(0, quote.toLocaleLowerCase().indexOf(target) - 88) : 0;
        matches.push({ id: record.id, title: record.title, scope: record.story, section: quotes[0].line, sectionTitle: section.title,
          quote: `${offset ? '…' : ''}${quote.slice(offset, offset + 240)}${quote.length > offset + 240 ? '…' : ''}`,
          score: score + (referenceScore(section.title, query) >= 6 ? 2 : 0) });
      }
    }
  }
  const best = Math.max(0, ...matches.map(item => item.score));
  return matches.filter(item => item.score >= (best >= 6 ? 6 : 1)).sort((a, b) => b.score - a.score).slice(0, 25);
}

export function masterReferences(records) {
  return records.filter(item => !item.archived && (item.kind === 'knowledge' || item.kind === 'canon' ||
    item.kind === 'learning' && ['Style guide', 'Worldbuilding'].includes(item.fields.category)));
}
