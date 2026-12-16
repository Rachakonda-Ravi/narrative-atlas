const rules = [
  { title: 'Repeated word', pattern: /\b([A-Za-z]{2,})[ \t]+\1\b/gi, advice: 'Check whether the repetition is deliberate.' },
  { title: 'Space before punctuation', pattern: /[ \t]+[,!?;:]/g, advice: 'Remove the preceding space if it is unintended.' },
  { title: 'Multiple spaces', pattern: /\S[ \t]{2,}\S/g, advice: 'Check whether the spacing is intentional.' },
  { title: 'Possible subject–verb disagreement', pattern: /\b(?:I\s+(?:is|has)|(?:he|she|it)\s+(?:are|have)|(?:we|they)\s+(?:is|has)|you\s+is)\b/gi,
    advice: 'Check the verb against its subject. Dialogue may use intentional dialect.' },
  { title: 'Article before a vowel sound', pattern: /\ba\s+(?:apple|apology|event|example|idea|incident|object|offer|opportunity|order|umbrella|update)\b/gi,
    advice: 'Check whether “an” fits this vowel sound.' },
  { title: 'Missing space after punctuation', pattern: /(?<=[a-z]{2})[,;:](?=[a-z]{2})/g, advice: 'Check the spacing around this punctuation.' },
  { title: 'Verb after an auxiliary', pattern: /\b(?:did\s+(?:went|saw|took|came|made|thought)|will\s+(?:went|saw|took|came|made))\b/gi,
    advice: 'Check whether the verb after the auxiliary should use its base form.' },
];

export function proofFindings(passages) {
  return passages.flatMap(passage => rules.flatMap(rule => Array.from(passage.text.matchAll(rule.pattern), match => ({
    scene: passage.scene, paragraph: passage.paragraph, title: rule.title, advice: rule.advice,
    quote: passage.text.slice(Math.max(0, match.index - 38), match.index + match[0].length + 38),
  })))).slice(0, 150);
}

export function reviewSuggestions(findings) {
  const seen = new Set();
  const result = [];
  const ideas = {
    timeline: 'Check whether a date, flashback label, or scene transition would explain the ordering.',
    character: 'Review what changed for the character and whether earlier scenes establish that change.',
    lore: 'Check whether this is a deliberate world rule change and record the evidence that supports it.',
    canon: 'Record the divergence as an author override if it is intentional.',
  };
  for (const item of findings) {
    const label = item.kind ?? item.title;
    if (seen.has(label)) continue;
    seen.add(label);
    result.push({ title: item.title, detail: ideas[item.kind] ?? item.advice, quote: item.quote, source: item.source });
    if (result.length === 6) break;
  }
  return result;
}

export function locateEvidence(passages, query, limit = 80) {
  const term = query.trim().toLocaleLowerCase();
  if (!term) return [];
  const matches = [];
  for (const passage of passages) {
    const index = passage.text.toLocaleLowerCase().indexOf(term);
    if (index === -1) continue;
    matches.push({ ...passage, text: passage.text.slice(Math.max(0, index - 55), index + term.length + 75) });
    if (matches.length === limit) break;
  }
  return matches;
}

export function timelineFindings(events) {
  return events.flatMap(event => {
    if (!event.fields.prerequisite) return [];
    const required = events.find(item => item.id === event.fields.prerequisite);
    if (!required) return [{ event, issue: 'The required event is archived or unavailable.' }];
    const findings = [];
    if (event.fields.status === 'Occurred' && required.fields.status !== 'Occurred') findings.push({ event, required, issue: 'An event is marked as occurred before its prerequisite.' });
    if (event.fields.chapterNumber && required.fields.chapterNumber && Number(event.fields.chapterNumber) < Number(required.fields.chapterNumber)) {
      findings.push({ event, required, issue: 'The chapter order places this event before its prerequisite.' });
    }
    return findings;
  });
}
