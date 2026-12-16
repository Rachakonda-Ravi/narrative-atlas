import { proofFindings, reviewSuggestions, timelineFindings } from '../shared/manuscript-review.mjs';

const chapterMarker = /^(?:Ch\.|Chapter)\s*(\d+(?:\.\d+)?)[.:]?$/i;
const majorHeading = /^(?:\d+\.\s|(?:Act|Phase|Group)\s+[\w]+\s*[:–—-])/i;
const monthDate = /\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+(\d{1,2})(?:,?\s+(\d{4}))?\b/gi;
const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

export function datedRange(label) {
  const dates = [...label.matchAll(monthDate)];
  const fallbackYear = dates.at(-1)?.[3];
  if (!dates.length || !fallbackYear || dates.length > 2) return null;
  const values = dates.map(([, month, day, year]) => {
    const numericMonth = months.indexOf(month.slice(0, 3).toLowerCase());
    const timestamp = Date.UTC(Number(year ?? fallbackYear), numericMonth, Number(day));
    const parsed = new Date(timestamp);
    if (parsed.getUTCMonth() !== numericMonth || parsed.getUTCDate() !== Number(day)) return null;
    return parsed.toISOString().slice(0, 10);
  });
  if (values.some(date => !date) || values.at(-1) < values[0]) return null;
  return { start: values[0], end: values.at(-1), date: label.trim() };
}

function fromRecord(record, line) {
  return { id: record.id, type: 'reference', title: record.title, story: record.story, line };
}

function fromChapter(chapter, passage) {
  return { id: chapter.id, type: 'chapter', title: chapter.title, story: chapter.story, paragraph: passage.paragraph };
}

export function referenceEvents(record) {
  const lines = record.body.split(/\r?\n/).map(line => line.trim());
  const events = [];
  for (let index = 0; index < lines.length - 2; index++) {
    const match = lines[index].match(chapterMarker);
    if (!match) continue;
    const date = datedRange(lines[index + 1]);
    const title = lines[index + 2];
    if (!date || !title || title.length > 170 || chapterMarker.test(title) || majorHeading.test(title)) continue;
    const notes = [];
    for (let next = index + 3; next < lines.length; next++) {
      const line = lines[next];
      if (chapterMarker.test(line) || majorHeading.test(line) || /^Unresolved|^Continuity audit/i.test(line) || notes.length === 4) break;
      if (line) notes.push(line);
    }
    events.push({ ...date, title, number: match[1], quote: notes.join(' ').slice(0, 750), source: fromRecord(record, index) });
  }
  return events;
}

function chapterEvent(chapter) {
  const marker = chapter.passages.slice(0, 8).find(passage => /^(?:Date|Timeline|Scene date)\s*:/i.test(passage.text));
  const date = marker && datedRange(marker.text.split('\n')[0]);
  return date && chapter.number ? { ...date, title: chapter.title, number: chapter.number, quote: marker.text, source: fromChapter(chapter, marker) } : null;
}

function referenceProfiles(record) {
  const lines = record.body.split(/\r?\n/).map(line => line.trim());
  const first = lines.findIndex(line => /^(?:\d+\.\s*)?.*\b(?:Personality Bible|Personality Profiles Across Versions)\b/i.test(line) && line.length < 140);
  if (first < 0) return [];
  const start = first + 1;
  const last = lines.findIndex((line, index) => index >= start && /^\d+\.\s/.test(line));
  return lines.slice(start, last < 0 ? undefined : last).flatMap((line, offset) => {
    const profile = line.match(/^([\p{Lu}][^:]{1,120}):\s+(?:Personality:\s*)?(.{32,})$/u);
    if (!profile || /\b(?:rule|guardrail|cohort|allies|secret|mechanics)\b/i.test(profile[1])) return [];
    if (!/\bpersonality\b/i.test(line) && !/\b(?:disposition|temperament|affectionate|warm|proud|devoted|playful|caring|protective|stoic|loyal)\b/i.test(profile[2])) return [];
    const subject = profile[1].replace(/\s*\(Born\b[^)]*\)/i, '').trim();
    const firstName = subject.match(/^[\p{Lu}][\p{L}’'-]{2,}/u)?.[0];
    const alias = subject.match(/\(([\p{Lu}][\p{L}’'-]{2,})(?:\s*\)|\s*\/)/u)?.[1];
    return firstName ? [{ name: subject, aliases: [...new Set([firstName, alias].filter(Boolean))], quote: profile[2].slice(0, 800), source: fromRecord(record, start + offset) }] : [];
  });
}

const traitPairs = [
  { trait: 'warmth and care', usual: /\b(?:warm|caring|compassionate|motherly|kind-hearted)\b/i, contrary: /\b(?:cold[- ]hearted|uncaring|callous|unfeeling)\b/i },
  { trait: 'loyalty', usual: /\b(?:loyal|devoted|faithful)\b/i, contrary: /\b(?:disloyal|treacherous|unfaithful)\b/i },
  { trait: 'reticence', usual: /\b(?:reticent|reserved|stoic|soft-spoken)\b/i, contrary: /\b(?:boisterous|gregarious|loud[- ]mouthed)\b/i },
];
const escapePattern = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function characterFindings(profiles, chapters) {
  const observations = [];
  const targets = chapters.map(item => ({ passages: item.passages, source: passage => fromChapter(item, passage) }));
  for (const profile of profiles) {
    const rules = traitPairs.filter(rule => rule.usual.test(profile.quote));
    if (!rules.length || !profile.aliases.length) continue;
    const statement = new RegExp(`(?<![\\p{L}])(?:${profile.aliases.map(escapePattern).join('|')})\\s+(?:is|was|seemed|became|grew|appeared)\\s+([^.!?\\n]{1,100})`, 'giu');
    for (const target of targets) {
      for (const passage of target.passages) {
        const match = [...passage.text.matchAll(statement)].find(item => !/\b(?:not|never|neither|anything but)\b/i.test(item[1]) && rules.some(rule => rule.contrary.test(item[1])));
        if (!match) continue;
        const rule = rules.find(item => item.contrary.test(match[1]));
        observations.push({ kind: 'character', title: `Check ${profile.name}’s ${rule.trait}`, detail: 'An explicit description differs from the saved character profile.',
          quote: match[0], source: target.source(passage), compared: profile.source, comparedQuote: profile.quote });
        if (observations.length === 30) return observations;
      }
    }
  }
  return observations;
}

function speakerCandidates(chapters, profiles) {
  const known = new Set(profiles.flatMap(item => item.aliases).map(value => value.toLowerCase()));
  const candidates = new Map();
  for (const chapter of chapters) for (const passage of chapter.passages) {
    for (const match of passage.text.matchAll(/\b([A-Z][a-z]{2,}(?: [A-Z][a-z]+){0,2}) (?:said|asked|replied|muttered|answered|whispered|shouted)\b/g)) {
      const name = match[1];
      if (/^(?:Then|She|They|You|The |Someone|Nobody)\b/.test(name) || known.has(name.toLowerCase())) continue;
      const item = candidates.get(name) ?? { name, count: 0, source: fromChapter(chapter, passage), quote: match[0] };
      item.count++;
      candidates.set(name, item);
    }
  }
  return [...candidates.values()].filter(item => item.count >= 2).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)).slice(0, 45);
}

function dateFindings(events) {
  const findings = [];
  const bySource = Map.groupBy(events, event => event.source.type === 'chapter' ? 'chapters' : event.source.id);
  for (const items of bySource.values()) {
    for (let index = 1; index < items.length; index++) {
      const later = items[index];
      const earlier = items[index - 1];
      if (Number(later.number) <= Number(earlier.number) || later.start >= earlier.start) continue;
      findings.push({ kind: 'timeline', title: `Chapter ${later.number} starts before Chapter ${earlier.number}`,
        detail: 'Check whether the overlap, flashback, or date change is intentional.', quote: later.date, source: later.source,
        comparedQuote: earlier.date, compared: earlier.source });
    }
  }
  for (const items of Map.groupBy(events, event => Number(event.number)).values()) {
    const first = items[0];
    for (const item of items.slice(1)) {
      if (item.start <= first.end && item.end >= first.start) continue;
      findings.push({ kind: 'timeline', title: `Sources give different dates for Chapter ${item.number}`,
        detail: 'The two date ranges do not overlap.', quote: item.date, source: item.source, comparedQuote: first.date, compared: first.source });
    }
  }
  return findings;
}

const canonRules = [
  { title: 'Harry Potter’s Hogwarts house', url: 'https://www.harrypotter.com/fact-file/characters-and-pets/harry-potter', evidence: 'The official character profile lists Gryffindor.',
    pattern: /\bHarry(?: James)? Potter (?:was|is) (?:sorted into |a member of |in )?(?:Slytherin|Hufflepuff|Ravenclaw)\b/i },
  { title: 'Percy Jackson’s divine parent', url: 'https://rickriordan.com/character/percy-jackson/', evidence: 'Rick Riordan’s character profile identifies Poseidon as Percy’s father.',
    pattern: /\b(?:Percy|Perseus) Jackson (?:is|was) (?:the|a) (?:demigod )?son of (?:Zeus|Hades|Apollo|Ares|Hermes|Hephaestus)\b/i },
];

function sourceFindings(records, chapters) {
  const rules = [...canonRules, ...records.filter(item => ['canon', 'knowledge'].includes(item.kind) && item.fields?.contradiction?.trim())
    .map(item => ({ title: item.title, kind: item.kind === 'canon' ? 'canon' : 'lore', evidence: item.body.slice(0, 600),
      pattern: new RegExp(escapePattern(item.fields.contradiction.trim()), 'i'), source: { ...fromRecord(item), recordKind: item.kind } }))];
  const findings = [];
  for (const chapter of chapters) for (const passage of chapter.passages) for (const rule of rules) {
    const match = passage.text.match(rule.pattern);
    if (!match) continue;
    findings.push({ kind: rule.kind ?? 'canon', title: rule.title, detail: 'Review the wording against its source and any intentional divergence.', quote: match[0],
      source: fromChapter(chapter, passage), compared: rule.source ?? { type: 'official', url: rule.url, title: 'Official reference' }, comparedQuote: rule.evidence });
    if (findings.length === 50) return findings;
  }
  return findings;
}

export function auditFiction(records, chapters) {
  const active = records.filter(record => !record.archived);
  const lore = active.filter(record => record.kind === 'knowledge');
  const explicit = active.filter(record => record.kind === 'timeline');
  const events = [...lore.flatMap(referenceEvents), ...chapters.map(chapterEvent).filter(Boolean)]
    .sort((left, right) => Number(left.number) - Number(right.number));
  const profiles = [...lore.flatMap(referenceProfiles), ...active.filter(record => record.kind === 'characters').map(record => {
    const aliases = [record.title, record.fields.identity].filter(Boolean);
    return { name: record.title, aliases, quote: record.body.slice(0, 800), source: { ...fromRecord(record), recordKind: 'characters' } };
  })];
  const manual = timelineFindings(explicit).map(item => ({ kind: 'timeline', title: item.event.title, detail: item.issue,
    source: { ...fromRecord(item.event), recordKind: 'timeline' }, compared: item.required && { ...fromRecord(item.required), recordKind: 'timeline' } }));
  const findings = [...manual, ...dateFindings(events), ...characterFindings(profiles, chapters), ...sourceFindings(active, chapters)];
  const grammar = chapters.flatMap(chapter => proofFindings(chapter.passages).map(item => ({ ...item, source: { type: 'chapter', id: chapter.id, title: chapter.title, paragraph: item.paragraph } })));
  return { events, profiles, candidates: speakerCandidates(chapters, profiles), findings, grammar: grammar.length,
    suggestions: reviewSuggestions([...findings, ...grammar]),
    checked: { chapters: chapters.length, profiles: profiles.length, references: lore.length } };
}
