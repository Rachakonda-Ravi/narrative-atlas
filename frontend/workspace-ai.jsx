import React, { useState } from 'react';
import { fictionName } from '../shared/fiction.mjs';

const providerNames = { openai: 'OpenAI GPT', gemini: 'Google Gemini' };
const instructions = {
  editorial: 'Review the supplied manuscript. Quote exact passages and give a suggested correction or a question for each finding. Respect deliberate style and separate mechanical suggestions from contextual concerns.',
  continuity: 'Check the chapter against the supplied character profiles, timeline, and lore. Review how each character speaks, makes decisions, and reacts under pressure. Flag a personality change only when it conflicts with the supplied baseline and the chapter lacks a plausible explanation. Distinguish intentional growth, unreliable narration, and gaps in evidence. For each finding, quote the chapter, include its scene and paragraph when available, name the source, and propose a question for author review.',
};

function targetPrompt(kind, record) {
  return [instructions[kind], record.story && `Fiction: ${fictionName(record.story)}`, record.title && `Title: ${record.title}`,
    record.fields?.outline && `Scene guide:\n${record.fields.outline}`, record.body && `Author’s material:\n${record.body}`].filter(Boolean).join('\n\n');
}

export function AiAssistant({ api, kind, record, records = [], universal = [], onUse }) {
  const [provider, setProvider] = useState('openai');
  const [models, setModels] = useState({ openai: '', gemini: '' });
  const [keys, setKeys] = useState({ openai: '', gemini: '' });
  const [checked, setChecked] = useState([]);
  const [query, setQuery] = useState('');
  const initialPrompt = targetPrompt(kind, record).slice(0, 100000);
  const [editedPrompt, setEditedPrompt] = useState(null);
  const prompt = editedPrompt ?? initialPrompt;
  const [results, setResults] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const references = [...records, ...universal].filter(item => item.id !== record.id && !item.archived &&
    ['knowledge', 'ideas', 'characters', 'timeline', 'canon', 'learning'].includes(item.kind));
  const selected = references.filter(item => checked.includes(item.id));
  const prepared = [prompt, ...selected.map(item => `Reference · ${item.title} · ${item.story ? fictionName(item.story) : 'Universal'}${item.fields.status ? ` · ${item.fields.status}` : ''}\n${item.body.slice(0, 6000)}`)].join('\n\n');

  async function run(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const result = await api('/api/workspace/generate', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider, model: models[provider].trim(), apiKey: keys[provider].trim(), prompt: prepared }) });
      setResults(previous => ({ ...previous, [provider]: result }));
    } catch (problem) { setError(problem.message); }
    finally { setBusy(false); }
  }

  return <details className="surface worktool-editor ai-assistant">
    <summary>{kind === 'editorial' || kind === 'continuity' ? 'Request an AI review' : 'Work with GPT or Gemini'}</summary>
    <p className="drive-help">Generating sends the prompt and selected references to the chosen provider. API keys stay in this form for the session. Provider charges and limits can apply.</p>
    <form onSubmit={run}>
      <fieldset className="worktool-fields" disabled={busy}>
        <label>Provider<select value={provider} onChange={event => setProvider(event.target.value)}>{Object.entries(providerNames).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>
        <label>Model ID<input required value={models[provider]} onChange={event => setModels(previous => ({ ...previous, [provider]: event.target.value }))} /></label>
        <label className="wide-field">API key<input type="password" autoComplete="off" required value={keys[provider]} onChange={event => setKeys(previous => ({ ...previous, [provider]: event.target.value }))} /></label>
        <label className="wide-field">Prompt<textarea rows={7} maxLength={100000} value={prompt} onChange={event => setEditedPrompt(event.target.value)} /></label>
        {editedPrompt !== null && <button type="button" className="secondary" onClick={() => setEditedPrompt(null)}>Load current text</button>}
        {references.length > 0 && <details className="wide-field worktool-guide"><summary>Choose references ({selected.length} selected)</summary>
          <label>Find references<input type="search" value={query} onChange={event => setQuery(event.target.value)} /></label>
          <ul className="ai-reference-list">{references.filter(item => `${item.title} ${item.body}`.toLowerCase().includes(query.trim().toLowerCase())).slice(0, 50).map(item => <li key={item.id}>
            <label className="worktool-check"><input type="checkbox" checked={checked.includes(item.id)} onChange={event => setChecked(previous =>
              event.target.checked ? [...previous, item.id] : previous.filter(id => id !== item.id))} />{item.title}</label>
          </li>)}</ul>
        </details>}
        {selected.length > 0 && <details className="wide-field worktool-guide"><summary>Preview complete request · {prepared.length.toLocaleString()} characters</summary>
          <pre className="record-body ai-request">{prepared}</pre></details>}
      </fieldset>
      {error && <p className="message error" role="alert">{error}</p>}
      {prepared.length > 100000 && <p className="drive-help">Shorten the prompt or deselect references to fit the request limit.</p>}
      <button className="primary-button" type="submit" disabled={busy || !prompt.trim() || prepared.length > 100000}>{busy ? 'Waiting for provider…' : `Send to ${providerNames[provider]}`}</button>
    </form>
    {!!Object.keys(results).length && <div className="ai-results">{Object.values(results).map(result => <article className="surface worktool-list" key={result.provider}>
      <h3>{providerNames[result.provider]} · {result.model}</h3>
      {result.incomplete && <p className="drive-help">The provider marked this response incomplete.</p>}
      <p className="record-body">{result.text}</p>
      {onUse && <button type="button" className="secondary" onClick={() => onUse(result.text, result.model)}>Use in editor</button>}
    </article>)}</div>}
  </details>;
}
