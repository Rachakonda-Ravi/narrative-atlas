import { proofFindings, reviewSuggestions, timelineFindings } from '../shared/manuscript-review.mjs';

const chapterMarker = /^(?:Ch\.|Chapter)\s*(\d+(?:\.\d+)?)[.:]?$/i;
const majorHeading = /^(?:\d+\.\s|(?:Act|Phase|Group)\s+[\w]+\s*[:–—-])/i;
const monthDate = /\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+(\d{1,2})(?:,?\s+(\d{4}))?\b/gi;
const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

export function datedRange(label) {
  const iso = label.match(/^(?:(?:Date|Timeline|Scene date)\s*:\s*)?(\d{4}-\d{2}-\d{2})$/i);
  if (iso) {
    const date = new Date(iso[1]);
    if (!Number.isFinite(date.getTime()) || !date.toISOString().startsWith(iso[1])) return null;
    return { start: iso[1], end: iso[1], date: label.trim() };
  }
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
  return { id: record.id, type: 'reference', title: record.title, story: record.story, line,
    recordKind: record.kind === 'learning' ? 'knowledge' : record.kind };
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
  const profiles = [];
  let inCast = false;
  let heading;
  for (const [index, line] of lines.entries()) {
    if (/^(?:#+\s*|\d+\.\s*)?(?:Characters?|Cast(?: list)?|Character (?:registry|profiles?|bible)|(?:Character )?Personality (?:bible|profiles(?: across versions)?))\s*:?$/i.test(line)) {
      inCast = true;
      heading = undefined;
      continue;
    }
    if (/^#{1,2}\s|^\d+\.\s/.test(line)) inCast = false;
    const explicit = line.match(/^(?:[-*]\s+)?Character:\s*([\p{Lu}][\p{L}’' ()/-]{1,80})(?::\s*(.*))?$/u);
    const label = explicit ?? line.match(/^(?:[-*]\s+)?([\p{Lu}][\p{L}’' ()/-]{1,80}):\s*(.*)$/u);
    if (label && (explicit || inCast) && !/\b(?:rule|guardrail|cohort|allies|secret|mechanics|notes|personality|traits|appearance|background)\b/i.test(label[1])) {
      const name = label[1].replace(/\s*\(Born\b[^)]*\)/i, '').trim();
      const first = name.match(/^[\p{Lu}][\p{L}’'-]+/u)?.[0];
      const alias = name.match(/\(([\p{Lu}][\p{L}’'-]+)(?:\s*\)|\s*\/)/u)?.[1];
      heading = { name, aliases: [...new Set([name, first, alias].filter(Boolean))], quote: (label[2] ?? '').slice(0, 800), source: fromRecord(record, index) };
      profiles.push(heading);
    } else if (heading && /^(?:[-*]\s+)?(?:personality|appearance|background|traits|motivation|role|relationships?)\s*:/i.test(line)) {
      heading.quote = [heading.quote, line].filter(Boolean).join('\n').slice(0, 800);
    }
  }
  return profiles.filter(profile => profile.quote).slice(0, 100);
}

const traitPairs = [
  { trait: 'warmth and care', usual: /\b(?:warm|caring|compassionate|motherly|kind-hearted)\b/i, contrary: /\b(?:cold[- ]hearted|uncaring|callous|unfeeling)\b/i },
  { trait: 'loyalty', usual: /\b(?:loyal|devoted|faithful)\b/i, contrary: /\b(?:disloyal|treacherous|unfaithful)\b/i },
  { trait: 'reticence', usual: /\b(?:reticent|reserved|stoic|soft-spoken)\b/i, contrary: /\b(?:boisterous|gregarious|loud[- ]mouthed)\b/i },
];
const escapePattern = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const personName = String.raw`[\p{Lu}][\p{Ll}’'-]{1,30}(?: [\p{Lu}][\p{Ll}’'-]{1,30}){0,2}`;
const dialogueTag = new RegExp(`(?<![\\p{L}])(${personName}) (?:said|asked|replied|muttered|answered|whispered|shouted)\\b`, 'gu');
const descriptions = new RegExp(`(?<![\\p{L}])(${personName}) (?:is|was|seemed|appeared|looked|had) ([^.!?\\n“”"]{2,120})`, 'gu');
const descriptiveWords = /\b(?:loyal|devoted|faithful|disloyal|treacherous|unfaithful|warm|caring|compassionate|kind-hearted|cold-hearted|uncaring|callous|unfeeling|reticent|reserved|stoic|soft-spoken|boisterous|gregarious|reckless|cautious|patient|impatient|brave|timid|protective|curious|stubborn|tall|short|(?:blue|green|brown|gray|grey|hazel) eyes|(?:black|brown|red|blond|white|gray|grey) hair|scar)\b/i;
const genericSubject = /^(?:Then|Now|But|And|The|She|He|They|You|We|It|Someone|Nobody|Everyone|Chapter)\b/i;

function manuscriptCast(chapters, profiles) {
  const known = new Map(profiles.flatMap(profile => profile.aliases.map(alias => [alias.toLowerCase(), profile.name])));
  const entries = new Map();
  function evidence(name, chapter, passage) {
    if (genericSubject.test(name)) return null;
    const display = known.get(name.toLowerCase()) ?? name;
    const key = display.toLowerCase();
    if (!entries.has(key)) entries.set(key, { name: display, count: 0, source: fromChapter(chapter, passage), observations: [] });
    return entries.get(key);
  }
  for (const chapter of chapters) for (const passage of chapter.passages) {
    for (const [quote, name] of passage.text.matchAll(dialogueTag)) {
      const entry = evidence(name, chapter, passage);
      if (entry) { entry.count++; entry.quote ??= quote; }
    }
    for (const [quote, name, description] of passage.text.matchAll(descriptions)) {
      if (!descriptiveWords.test(description) || /\b(?:not|never|neither|anything but)\b/i.test(description)) continue;
      const entry = evidence(name, chapter, passage);
      if (entry && entry.observations.length < 8 && !entry.observations.some(item => item.quote === quote)) {
        entry.observations.push({ quote, source: fromChapter(chapter, passage) });
      }
    }
  }
  return [...entries.values()].filter(item => item.count >= 2 || item.observations.length)
    .sort((a, b) => b.observations.length - a.observations.length || b.count - a.count || a.name.localeCompare(b.name)).slice(0, 60);
}

function characterFindings(profiles, chapters) {
  const observations = [];
  const counts = new Map();
  for (const profile of profiles) {
    const rules = traitPairs.filter(rule => rule.usual.test(profile.quote));
    if (!rules.length || !profile.aliases.length) continue;
    const statement = new RegExp(`(?<![\\p{L}])(?:${profile.aliases.map(escapePattern).join('|')})\\s+(?:is|was|seemed|became|grew|appeared)\\s+([^.!?\\n]{1,100})`, 'giu');
    for (const chapter of chapters) {
      let count = counts.get(chapter.id) ?? 0;
      for (const passage of chapter.passages) {
        if (count === 30) break;
        const match = [...passage.text.matchAll(statement)].find(item => !/\b(?:not|never|neither|anything but)\b/i.test(item[1]) && rules.some(rule => rule.contrary.test(item[1])));
        if (!match) continue;
        const rule = rules.find(item => item.contrary.test(match[1]));
        observations.push({ kind: 'character', title: `Check ${profile.name}’s ${rule.trait}`, detail: profile.inferred ?
          'Two manuscript descriptions differ. Check whether the context explains the change.' : 'An explicit description differs from the saved character profile.',
          quote: match[0], source: fromChapter(chapter, passage), compared: profile.source, comparedQuote: profile.quote });
        count++;
      }
      counts.set(chapter.id, count);
    }
  }
  return observations;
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
  for (const chapter of chapters) {
    const start = findings.length;
    passages: for (const passage of chapter.passages) for (const rule of rules) {
      const match = passage.text.match(rule.pattern);
      if (!match) continue;
      findings.push({ kind: rule.kind ?? 'canon', title: rule.title, detail: 'Review the wording against its source and any intentional divergence.', quote: match[0],
        source: fromChapter(chapter, passage), compared: rule.source ?? { type: 'official', url: rule.url, title: 'Official reference' }, comparedQuote: rule.evidence });
      if (findings.length - start === 50) break passages;
    }
  }
  return findings;
}

function learnLore(records, chapters) {
  const items = [];
  function add(label, value, source) {
    if (!label.trim() || !value.trim()) return;
    items.push({ label: label.trim(), value: value.trim(), source });
  }
  for (const record of records) {
    let inLore = false;
    for (const [index, raw] of record.body.split(/\r?\n/).entries()) {
      const line = raw.trim();
      if (/^(?:#+\s*|\d+\.\s*)?(?:Lore|World rules|Worldbuilding rules|Setting rules|Magic rules|Canon facts|Style rules)\s*:?$/i.test(line)) {
        inLore = true;
        continue;
      }
      if (/^(?:#+\s|\d+\.\s)/.test(line)) inLore = false;
      const explicit = line.match(/^(?:[-*]\s+)?(?:Lore|Rule|Canon)\s*:\s*([^:=]{2,100})\s*[:=]\s*(.{2,450})$/i);
      const item = explicit ?? (inLore && line.match(/^(?:[-*]\s+)?([^:=]{2,100})\s*[:=]\s*(.{2,450})$/));
      if (item) add(item[1], item[2], fromRecord(record, index));
    }
  }
  for (const chapter of chapters) for (const passage of chapter.passages) {
    const explicit = passage.text.match(/^(?:Lore|Rule|Canon)\s*:\s*([^:=\n]{2,100})\s*[:=]\s*([^\n]{2,450})$/i);
    const ability = passage.text.match(/^(?:The )?([\p{Lu}][\p{Ll}]+(?: [\p{Lu}][\p{Ll}]+){0,3}) (can(?:not)?|can't) ([^.?!“”"]{3,90})\.?$/u);
    if (explicit) add(explicit[1], explicit[2], fromChapter(chapter, passage));
    else if (ability && !genericSubject.test(ability[1])) {
      add(`${ability[1]} · ${ability[3]}`, ability[2] === 'can' ? 'Can' : 'Cannot', fromChapter(chapter, passage));
    }
  }
  const findings = [];
  const counts = new Map();
  for (const entries of Map.groupBy(items, item => item.label.toLowerCase()).values()) {
    const [first, ...rest] = entries;
    for (const item of rest) {
      if (first.value.replace(/[.!?]+$/, '').toLowerCase() === item.value.replace(/[.!?]+$/, '').toLowerCase()) continue;
      const count = counts.get(item.source.id) ?? 0;
      if (count === 40) continue;
      counts.set(item.source.id, count + 1);
      findings.push({ kind: 'lore', title: `Compare sources for ${item.label}`,
        detail: 'Different wording was found for the same lore entry. Check whether it reflects a change of context.',
        quote: item.value, source: item.source, compared: first.source, comparedQuote: first.value });
    }
  }
  return { items: items.slice(0, 200), findings };
}

function appearanceChanges(chapters) {
  const colors = 'blue|green|brown|hazel|gray|grey|amber|black|white|red|blonde?|silver|violet|golden';
  const pattern = new RegExp("(?<![\\p{L}])(" + personName + ")(?: had (" + colors +
    ") (eyes|hair)|[’']s (eyes were|hair was|eyes are|hair is) (" + colors + "))\\b(?![- ](?:and|or|with|in the light)\\b)", 'gu');
  const previous = new Map();
  const findings = [];
  for (const chapter of [...chapters].sort((a, b) => Number(a.number) - Number(b.number))) {
    const reported = new Set();
    for (const passage of chapter.passages) {
      for (const match of passage.text.matchAll(pattern)) {
        const [quote, name, color, feature, possessive, adjective] = match;
        if (genericSubject.test(name)) continue;
        const trait = feature ?? possessive.split(' ')[0];
        const value = (color ?? adjective).replace('grey', 'gray').replace('blonde', 'blond');
        const key = JSON.stringify([chapter.story, name, trait]);
        const prior = previous.get(key);
        const source = fromChapter(chapter, passage);
        if (prior && prior.source.id !== chapter.id && prior.value !== value && !reported.has(key)) {
          findings.push({ kind: 'character', title: 'Check ' + name + '’s ' + trait,
            detail: 'The color changes from ' + prior.value + ' to ' + value + '. Check for an intentional change or a shift in viewpoint.',
            source, quote, compared: prior.source, comparedQuote: prior.quote });
          reported.add(key);
        }
        previous.set(key, { source, quote, value });
      }
    }
  }
  return findings;
}

export function auditFiction(records, chapters) {
  const active = records.filter(record => !record.archived);
  const lore = active.filter(record => ['knowledge', 'learning'].includes(record.kind));
  const explicit = active.filter(record => record.kind === 'timeline');
  const events = [...lore.flatMap(referenceEvents), ...chapters.map(chapterEvent).filter(Boolean)]
    .sort((left, right) => Number(left.number) - Number(right.number));
  const profiles = [...lore.flatMap(referenceProfiles), ...active.filter(record => record.kind === 'characters').map(record => {
    const aliases = [record.title, record.fields.identity].filter(Boolean);
    return { name: record.title, aliases, quote: record.body.slice(0, 800), source: { ...fromRecord(record), recordKind: 'characters' } };
  })];
  const manual = timelineFindings(explicit).map(item => ({ kind: 'timeline', title: item.event.title, detail: item.issue,
    source: { ...fromRecord(item.event), recordKind: 'timeline' }, compared: item.required && { ...fromRecord(item.required), recordKind: 'timeline' } }));
  const candidates = manuscriptCast(chapters, profiles);
  const inferred = candidates.filter(item => !profiles.some(profile => profile.name === item.name)).flatMap(item => {
    const evidence = item.observations.find(mention => traitPairs.some(rule => rule.usual.test(mention.quote)));
    return evidence ? [{ name: item.name, aliases: [item.name], ...evidence, inferred: true }] : [];
  });
  const learned = learnLore([...lore, ...active.filter(item => item.kind === 'canon')], chapters);
  const findings = [...manual, ...dateFindings(events), ...appearanceChanges(chapters),
    ...characterFindings([...profiles, ...inferred], chapters), ...learned.findings, ...sourceFindings(active, chapters)];
  const grammar = chapters.flatMap(chapter => proofFindings(chapter.passages).map(item => ({ ...item, kind: 'grammar', detail: item.advice, source: fromChapter(chapter, item) })));
  const chapterChecks = chapters.map(chapter => ({ id: chapter.id, number: chapter.number, title: chapter.title,
    passages: chapter.passages.length, findings: { grammar: 0, timeline: 0, character: 0, lore: 0, canon: 0 } }));
  const checksById = new Map(chapterChecks.map(check => [check.id, check]));
  for (const item of [...findings, ...grammar]) {
    const sourceIds = new Set([item.source, item.compared].filter(source => source?.type === 'chapter').map(source => source.id));
    for (const id of sourceIds) {
      const check = checksById.get(id);
      if (check) check.findings[item.kind]++;
    }
  }
  return { events, profiles, candidates, learnedLore: learned.items, findings, grammar: grammar.length, grammarFindings: grammar, chapterChecks,
    suggestions: reviewSuggestions([...findings, ...grammar]),
    checked: { chapters: chapters.length, profiles: profiles.length, references: lore.length } };
}
