import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import JSZip from 'jszip';
import { createDriveAuth, readDesktopClient } from '../backend/drive-auth.mjs';
import { createDriveFiles } from '../backend/drive-files.mjs';
import { googleRequest } from '../backend/google-http.mjs';
import { convert } from '../backend/convert.mjs';

const desktop = { installed: { client_id: '123-test.apps.googleusercontent.com', client_secret: 'test-secret' } };
const origin = 'http://127.0.0.1:4173';

test('desktop OAuth uses read-only consent, PKCE, one-time state and a refresh grant', async () => {
  const values = new Map();
  const vault = { has: key => values.has(key), load: key => values.get(key), save: (key, value) => values.set(key, value), remove: key => values.delete(key) };
  let challenge;
  let codeRequests = 0;
  const request = async (url, { method, body }) => {
    assert.equal(url, 'https://oauth2.googleapis.com/token');
    if (method === 'GET') {
      assert.equal(body, undefined);
      return new Response(null, { status: 404 });
    }
    const type = body.get('grant_type');
    if (type === 'authorization_code') {
      codeRequests++;
      assert.equal(body.get('redirect_uri'), origin);
      assert.equal(createHash('sha256').update(body.get('code_verifier')).digest('base64url'), challenge);
      return Response.json({ access_token: 'access', refresh_token: 'saved-grant', expires_in: 3600 });
    }
    assert.equal(type, 'refresh_token');
    assert.equal(body.get('refresh_token'), 'saved-grant');
    return Response.json({ access_token: 'refreshed', expires_in: 3600 });
  };
  const auth = createDriveAuth({ redirectUri: origin, vault, request });
  assert.throws(() => readDesktopClient({ web: desktop.installed }));
  await auth.configure(desktop);
  const url = new URL(await auth.begin());
  challenge = url.searchParams.get('code_challenge');
  const state = url.searchParams.get('state');
  assert.equal(url.searchParams.get('scope'), 'https://www.googleapis.com/auth/drive.readonly');
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  await assert.rejects(auth.complete({ state: 'wrong', code: 'code' }));
  assert.equal(codeRequests, 0);
  await auth.complete({ state, code: 'code' });
  await assert.rejects(auth.complete({ state, code: 'code' }));
  assert.equal(codeRequests, 1);
  assert.equal(await auth.token(), 'access');
  const restarted = createDriveAuth({ redirectUri: origin, vault, request });
  assert.equal(await restarted.token(), 'refreshed');
  await restarted.disconnect();
  await assert.rejects(restarted.token(), { status: 401 });
});

test('read-only checks retry a timeout while a single-use code exchange does not', async () => {
  const endpoint = 'https://oauth2.googleapis.com/token';
  const timeout = new DOMException('Timed out', 'TimeoutError');
  let calls = 0;
  const request = async () => { calls++; if (calls === 1) throw timeout; return new Response(null, { status: 404 }); };
  assert.equal((await googleRequest(request, endpoint, { method: 'GET' }, { timeout: 500, safeToRepeat: true })).status, 404);
  assert.equal(calls, 2);
  calls = 0;
  await assert.rejects(googleRequest(request, endpoint, { method: 'POST' }, { timeout: 500 }), { name: 'TimeoutError' });
  assert.equal(calls, 1);
  calls = 0;
  const unavailableDns = async () => {
    calls++;
    throw new TypeError('fetch failed', { cause: { code: 'ENOTFOUND' } });
  };
  const vault = { load: () => readDesktopClient(desktop) };
  const auth = createDriveAuth({ redirectUri: origin, vault, request: unavailableDns });
  await assert.rejects(auth.begin(), /Windows DNS.*Google sign-in has not started/);
  assert.equal(calls, 2);
});

test('publisher-managed Picker signs in with a separate file grant and rejects broadened scopes', async () => {
  const client = readDesktopClient(desktop);
  const values = new Map([['grant', { refresh_token: 'browse-token', client_id: client.client_id }]]);
  const vault = { load: key => values.get(key), save: (key, value) => values.set(key, value), remove: key => values.delete(key) };
  const scope = 'https://www.googleapis.com/auth/drive.file';
  let granted = `${scope} https://www.googleapis.com/auth/drive.readonly`;
  const auth = createDriveAuth({ redirectUri: origin, vault, appClient: client, picker: true, request: async (_url, { method }) =>
    method === 'GET' ? new Response(null, { status: 404 }) : Response.json({ access_token: 'file-access', refresh_token: 'file-refresh', scope: granted, expires_in: 3600 }) });
  assert.deepEqual(await auth.status(), { configured: true, connected: false, managed: true });
  const first = new URL(await auth.begin({ story: 'Story' }));
  assert.equal(first.searchParams.get('scope'), scope);
  assert.equal(first.searchParams.get('trigger_onepick'), 'true');
  assert.equal(first.searchParams.get('include_granted_scopes'), 'false');
  assert.equal(first.searchParams.get('allow_folder_selection'), 'true');
  await assert.rejects(auth.complete({ state: first.searchParams.get('state'), code: 'code', pickedFileIds: 'folder-1' }), { status: 403 });
  assert.equal(values.get('pickerGrant'), undefined);
  granted = scope;
  const next = new URL(await auth.begin({ folders: false, story: 'Story' }));
  assert.equal(next.searchParams.has('allow_folder_selection'), false);
  const state = next.searchParams.get('state');
  assert.equal(auth.ownsState(state), true);
  assert.deepEqual(await auth.complete({ state, code: 'code', pickedFileIds: 'chapter-1,chapter-2,chapter-1' }), { story: 'Story' });
  assert.deepEqual(await auth.pickedIds(), ['chapter-1', 'chapter-2']);
  assert.equal(await auth.token(), 'file-access');
  await auth.disconnect();
  assert.equal(values.get('grant').refresh_token, 'browse-token');
});

test('finds shared folders, pages through chapters, and imports Docs ZIP and Word DOCX once per revision', async () => {
  const folder = { id: 'folder1', name: 'Story', mimeType: 'application/vnd.google-apps.folder', driveId: 'shared1', resourceKey: 'folder_key' };
  const doc = { id: 'file1', name: 'Chapter 37.5 - A scene', mimeType: 'application/vnd.google-apps.document', parents: [folder.id], version: '40' };
  const zip = new JSZip();
  zip.file('chapter.html', '<p>First scene.</p><hr><p>Second scene.</p>');
  const htmlBytes = await zip.generateAsync({ type: 'nodebuffer' });
  const word = { ...doc, id: 'file2', name: 'Chapter_38_After.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' };
  const docx = new JSZip();
  docx.file('word/document.xml', `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Word scene.</w:t></w:r></w:p></w:body></w:document>`);
  const wordBytes = await docx.generateAsync({ type: 'nodebuffer' });
  const stored = new Map();
  const acquisitions = [];
  const request = async (url, { headers }) => {
    assert.equal(url.origin, 'https://www.googleapis.com');
    assert.equal(headers.Authorization, 'Bearer token');
    if (url.pathname.endsWith('/files')) {
      const query = url.searchParams.get('q');
      if (query.includes('name contains')) {
        assert.ok(query.includes("name contains 'Story\\'s'"));
        return Response.json({ files: [folder] });
      }
      assert.equal(url.searchParams.get('driveId'), 'shared1');
      assert.equal(url.searchParams.get('includeItemsFromAllDrives'), 'true');
      return url.searchParams.has('pageToken') ? Response.json({ files: [word] }) : Response.json({ files: [doc], nextPageToken: 'more' });
    }
    if (url.pathname.endsWith('/folder1')) return Response.json(folder);
    if (url.pathname.endsWith('/export')) {
      assert.equal(url.searchParams.get('mimeType'), 'application/zip');
      assert.match(headers['X-Goog-Drive-Resource-Keys'], /folder1\/folder_key/);
      acquisitions.push('export');
      return new Response(htmlBytes);
    }
    if (url.searchParams.get('alt') === 'media') {
      acquisitions.push('media');
      return new Response(wordBytes);
    }
    return Response.json(url.pathname.endsWith('/file1') ? doc : word);
  };
  const drive = createDriveFiles({ request, getToken: () => 'token', getDriveChapter: source => stored.get(`${source.fileId}:${source.version}`),
    async addChapter(bytes, name, metadata) {
      const chapter = { ...await convert(name, bytes), ...metadata };
      stored.set(`${metadata.driveSource.fileId}:${metadata.driveSource.version}`, chapter);
      return { chapter, duplicate: false };
    } });
  assert.equal((await drive.findFolders("Story's")).folders.length, 1);
  assert.equal((await drive.findFolders('https://drive.google.com/drive/folders/folder1?resourcekey=folder_key')).direct, true);
  assert.deepEqual((await drive.browse(folder.id)).chapters.map(chapter => chapter.number), ['37.5', '38']);
  const selection = { folderId: folder.id, fileId: doc.id, expectedVersion: doc.version };
  assert.match((await drive.importFile(selection)).chapter.html, /<hr>/);
  assert.equal((await drive.importFile(selection)).duplicate, true);
  assert.match((await drive.importFile({ ...selection, fileId: word.id })).chapter.html, /Word scene/);
  assert.deepEqual(acquisitions, ['export', 'media']);
  await assert.rejects(drive.importFile({ ...selection, expectedVersion: '39' }), { status: 409 });
});

test('browses My Drive without a search and reads the authorized Google Doc reference as text', async () => {
  const root = { id: 'account-root', name: 'My Drive', mimeType: 'application/vnd.google-apps.folder' };
  const doc = { id: 'reference123', name: 'Style guide', mimeType: 'application/vnd.google-apps.document', version: '7' };
  let exportCount = 0;
  const drive = createDriveFiles({ getToken: () => 'fixture-token', request: async url => {
    if (url.pathname.endsWith('/files/root')) return Response.json(root);
    if (url.pathname.endsWith('/files')) {
      assert.match(url.searchParams.get('q'), /'account-root' in parents/);
      return Response.json({ files: [doc] });
    }
    if (url.pathname.endsWith('/export')) {
      assert.equal(url.searchParams.get('mimeType'), 'text/plain');
      exportCount++;
      return new Response('A reference excerpt.');
    }
    assert.ok(url.pathname.endsWith(`/files/${doc.id}`));
    return Response.json(doc);
  } });
  assert.equal((await drive.browse('root')).chapters[0].id, doc.id);
  const reference = await drive.loadReference(`https://docs.google.com/document/d/${doc.id}/edit`);
  assert.equal(reference.bytes.toString(), 'A reference excerpt.');
  assert.equal(exportCount, 1);
  await assert.rejects(drive.loadReference('https://example.org/document/d/reference123/edit'), /Google Docs or Google Drive file link/);
});
