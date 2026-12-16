import React, { useEffect, useState } from 'react';

function post(body = {}) {
  return { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
}

export function Ao3Panel({ chapter, api }) {
  const [workUrl, setWorkUrl] = useState('');
  const [allowEarlier, setAllowEarlier] = useState(false);
  const [operation, setOperation] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [checked, setChecked] = useState(null);
  const [record, setRecord] = useState(null);

  useEffect(() => {
    const controller = new AbortController();
    api(`/api/ao3/drafts/${chapter.id}`, { signal: controller.signal }).then(result => setRecord(result.draft)).catch(problem => {
      if (problem.name !== 'AbortError') setError(problem.message);
    });
    return () => controller.abort();
  }, [api, chapter.id]);

  async function run(label, action) {
    setOperation(label);
    setError('');
    setNotice('');
    try { await action(); }
    catch (problem) { setError(problem.message); }
    finally { setOperation(''); }
  }

  const doCheck = () => run('Checking the AO3 work…', async () => {
    setChecked(null);
    const target = { chapterId: chapter.id, workUrl: workUrl.trim(), allowEarlier };
    const result = await api('/api/ao3/check', post(target));
    setChecked({ ...target, position: result.position });
  });

  const doSave = () => run('Saving the draft and verifying it on AO3…', async () => {
    const approved = checked;
    setChecked(null);
    try {
      const result = await api('/api/ao3/draft', post({ ...approved, confirmDraft: true }));
      setRecord({ review_url: result.draft.url, draft_position: result.draft.position });
      setNotice('AO3 confirmed the chapter is saved as a draft.');
    } catch (problem) {
      const status = await api(`/api/ao3/drafts/${chapter.id}`).catch(() => null);
      if (status?.draft) setRecord(status.draft);
      throw problem;
    }
  });

  return <section className="drive-panel">
    {error && <p className="message error" role="alert">{error}</p>}
    {notice && <p className="message" role="status">{notice}</p>}
    <div className="drive-card">
      <h1>{chapter.title}</h1>
      <p>{chapter.story} · Source chapter {chapter.number}</p>
      {operation && <p className="drive-help" role="status">{operation}</p>}
      {record ? record.review_url ? <p><a href={record.review_url} target="_blank" rel="noreferrer">Review the verified AO3 draft at position {record.draft_position} ↗</a></p> :
        <p role="alert">The previous save is unverified. Check Manage Chapters on AO3 before trying again.</p> : <>
        <p>Open Narrative Atlas’s dedicated Chrome window and sign in to AO3 there. Then check the existing work before uploading.</p>
        <button type="button" className="secondary" disabled={Boolean(operation)} onClick={() => run('Opening the AO3 browser…', async () => {
          await api('/api/ao3/open', post());
          setNotice('The dedicated Chrome window opened. Sign in there, then return here to check the work.');
        })}>Open AO3 and sign in</button>
        <details className="ao3-help">
          <summary>Cloudflare verification keeps repeating</summary>
          <p>If the dedicated window is stuck, the app cannot reach the draft form. Cloudflare lists automated browsers as unsupported for its production checks. It also lists VPNs and some browser extensions as possible causes of repeated challenges.</p>
          <a href="https://developers.cloudflare.com/cloudflare-challenges/troubleshooting/challenge-solve-issues/" target="_blank" rel="noreferrer">Cloudflare troubleshooting ↗</a>
        </details>
        <div className="drive-search">
          <label htmlFor="ao3-work-url">Existing AO3 work link</label>
          <div><input type="url" id="ao3-work-url" value={workUrl} placeholder="https://archiveofourown.org/works/…" onChange={event => { setWorkUrl(event.target.value); setChecked(null); }} disabled={Boolean(operation)} />
            <button type="button" className="secondary" disabled={!workUrl.trim() || Boolean(operation)} onClick={doCheck}>Check work</button></div>
          <label><input type="checkbox" checked={allowEarlier} disabled={Boolean(operation)} onChange={event => { setAllowEarlier(event.target.checked); setChecked(null); }} /> Allow the next available draft position if preceding chapters are missing</label>
        </div>
        {checked && <div className="drive-results">
          <p>AO3 will save this at position <strong>{checked.position}</strong> as a draft.</p>
          <button type="button" className="drive-primary" disabled={Boolean(operation)} onClick={doSave}>Upload as AO3 draft</button>
        </div>}
      </>}
    </div>
  </section>;
}
