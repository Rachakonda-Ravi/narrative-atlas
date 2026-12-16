import React, { useState } from 'react';
import { proofFindings } from '../shared/manuscript-review.mjs';
import { AiAssistant } from './workspace-ai.jsx';
import { workspacePath } from './workspace-records.jsx';

const positionLabel = item => `Scene ${item.scene} · Paragraph ${item.paragraph}`;

function ChapterSelect({ label, chapters, value, onChange }) {
  return <label>{label}<select value={value} onChange={event => onChange(event.target.value)}>
    <option value="">Choose a chapter</option>{chapters.map(item => <option key={item.id} value={item.id}>
      {item.number ? `${item.number} · ` : ''}{item.title}{item.driveSource?.version ? ` (Drive version ${item.driveSource.version})` : ''}</option>)}
  </select></label>;
}

export function EditorialReview({ api, chapters, story, records, universal, initialChapter, link }) {
  const [selected, setSelected] = useState(initialChapter ?? '');
  const [baseline, setBaseline] = useState('');
  const [source, setSource] = useState(null);
  const [copy, setCopy] = useState('');
  const [changes, setChanges] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const passageList = id => api(`${workspacePath}/passages/${id}`).then(result => result.passages);
  const selectedChapter = chapters.find(item => item.id === selected);

  async function review(compare = false) {
    setError('');
    setBusy(true);
    setChanges(null);
    try {
      const current = await passageList(selected);
      const findings = proofFindings(current);
      setSource({ id: selected, title: selectedChapter?.title, current, findings });
      setCopy(current.map(item => item.text).join('\n\n'));
      if (compare && baseline && baseline !== selected) {
        const earlier = await passageList(baseline);
        const oldText = new Set(earlier.map(item => item.text));
        const newText = new Set(current.map(item => item.text));
        setChanges({ added: current.filter(item => !oldText.has(item.text)), removed: earlier.filter(item => !newText.has(item.text)) });
      }
    } catch (problem) { setError(problem.message); }
    finally { setBusy(false); }
  }

  function proofCopy() {
    const passages = copy.split(/\n\s*\n/).map((text, index) => ({ text, scene: 1, paragraph: index + 1 }));
    setSource(current => ({ ...current, findings: proofFindings(passages), workingCopy: true }));
  }

  return <section className="surface worktool-editor">
    <div className="section-heading"><h2>Proof a chapter</h2></div>
    <form className="worktool-inline" onSubmit={event => { event.preventDefault(); review(); }}>
      <ChapterSelect label="Chapter to review" chapters={chapters} value={selected} onChange={setSelected} />
      <button type="submit" className="primary-button" disabled={!selected || busy}>Run local checks</button>
    </form>
    {chapters.length > 1 && <details className="worktool-guide"><summary>Compare with another saved chapter revision</summary>
      <div className="worktool-inline"><ChapterSelect label="Earlier copy" chapters={chapters.filter(item => item.id !== selected && (!selectedChapter?.number || item.number === selectedChapter.number))} value={baseline} onChange={setBaseline} />
        <button type="button" className="secondary" disabled={!selected || !baseline || busy || selected === baseline} onClick={() => review(true)}>Compare text</button></div></details>}
    {error && <p className="message error" role="alert">{error}</p>}
    {source && <>
      <div className="section-heading"><h3>{source.title} · {source.workingCopy ? 'Working copy' : 'Local checks'}</h3>
        <a className="text-link" href={link({ page: 'preview', story, chapter: source.id })}>Open source chapter ↗</a></div>
      {source.findings.length ? <ul className="review-findings">{source.findings.map((finding, index) => <li key={index}>
        <small>{source.workingCopy ? `Paragraph ${finding.paragraph}` : <a href={link({ page: 'preview', story, chapter: source.id, paragraph: finding.paragraph })}>{positionLabel(finding)}</a>}</small><strong>{finding.title}</strong>
        <blockquote>{finding.quote}</blockquote><p>{finding.advice}</p>
      </li>)}</ul> : <p className="drive-help">The local grammar and punctuation checks found no issues.</p>}
      {changes && <div className="ai-results">{Object.entries(changes).map(([key, items]) => <details key={key} className="surface worktool-list">
        <summary>{items.length} {key === 'added' ? 'new or changed passages' : 'earlier passages missing from the selected copy'}</summary>
        {items.slice(0, 100).map(item => <blockquote key={item.paragraph}>{item.text}</blockquote>)}</details>)}</div>}
      <details className="worktool-guide"><summary>Proof an editable copy with browser spellcheck</summary>
        <label>Working copy<textarea rows={10} spellCheck value={copy} onChange={event => setCopy(event.target.value)} /></label>
        <button type="button" className="secondary" onClick={proofCopy}>Check working copy</button>
        <p className="drive-help">Apply corrections in the source document to include them in the next sync.</p>
      </details>
      <AiAssistant key={source.id} kind="editorial" record={{ story, title: source.title, body: copy }} {...{ api, records, universal }} />
    </>}
    {!chapters.length && <p className="drive-help">Import a chapter into this fiction to run local checks.</p>}
  </section>;
}
