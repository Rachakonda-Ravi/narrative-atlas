import { createHash, randomBytes } from 'node:crypto';
import { DriveError } from './drive-errors.mjs';
import { describeGoogleConnection, googleRequest } from './google-http.mjs';

const readScope = 'https://www.googleapis.com/auth/drive.readonly';
const pickerScope = 'https://www.googleapis.com/auth/drive.file';
const tokenEndpoint = 'https://oauth2.googleapis.com/token';

export function readDesktopClient(input) {
  const client = input?.installed;
  if (typeof client?.client_id !== 'string' || !/^[\w-]{1,180}\.apps\.googleusercontent\.com$/.test(client.client_id) ||
      typeof client?.client_secret !== 'string' || !/^[\w-]{1,256}$/.test(client.client_secret)) {
    throw new DriveError('Choose the JSON downloaded for a Google OAuth client of type Desktop app.');
  }
  return { client_id: client.client_id, client_secret: client.client_secret };
}

export function createDriveAuth({ redirectUri, vault, appClient, picker = false, request = fetch }) {
  let pending;
  let cached;
  let refresh;
  let changingConnection = false;
  const scope = picker ? pickerScope : readScope;
  const grantKey = picker ? 'pickerGrant' : 'grant';
  const loadClient = () => appClient ?? vault.load('client');

  async function loadGrant(client) {
    const grant = await vault.load(grantKey);
    if (!grant || !client) return null;
    if (grant.client_id) return grant.client_id === client.client_id ? grant : null;
    // The original desktop grant did not store its client ID. It belongs to the local client.
    if (appClient && client.client_id !== (await vault.load('client'))?.client_id) return null;
    return grant;
  }

  async function checkTokenConnection() {
    try {
      // Google returns an HTTP error for GET here. Receiving it verifies connectivity without sending account data.
      const response = await googleRequest(request, tokenEndpoint, { method: 'GET' }, { timeout: 8000, safeToRepeat: true });
      await response.arrayBuffer();
      if (response.status === 429 || response.status >= 500) throw new DriveError('Google sign-in is temporarily unavailable. Try again shortly.', 502);
    } catch (error) {
      if (error instanceof DriveError) throw error;
      throw new DriveError(`${describeGoogleConnection(error, new URL(tokenEndpoint).hostname)} Google sign-in has not started. Try Connect Google Drive again shortly.`, 502);
    }
  }

  async function exchange(client, fields) {
    let result;
    try {
      result = await googleRequest(request, tokenEndpoint, {
        method: 'POST', body: new URLSearchParams({ ...client, ...fields }),
      }, { timeout: 20000 });
    } catch (error) {
      throw new DriveError(`${describeGoogleConnection(error, new URL(tokenEndpoint).hostname)} Start a fresh connection from the reader.`, 502);
    }
    const reply = await result.json().catch(() => ({}));
    if (!result.ok || !reply.access_token) {
      if (reply.error === 'invalid_grant') throw new DriveError('Google authorization expired or was revoked. Connect Google Drive again.', 401);
      throw new DriveError('Google did not accept this sign-in. Check the Desktop app client and its Google Auth setup.', 502);
    }
    const granted = reply.scope?.split(/\s+/).filter(Boolean);
    if ((granted && !granted.includes(scope)) || (picker && granted?.some(item => item !== pickerScope))) {
      throw new DriveError(picker ? 'Google did not return a file-only grant. Choose files again using the folder connection.' : 'Google Drive read access was not granted. Connect again and allow it.', 403);
    }
    const { access_token, refresh_token, expires_in } = reply;
    return { accessToken: access_token, refreshToken: refresh_token, expiresAt: Date.now() + (Number(expires_in) || 0) * 1000 };
  }

  async function changeConnection(action) {
    if (changingConnection) throw new DriveError('Another Google Drive connection action is in progress.', 409);
    changingConnection = true;
    try { return await action(); }
    finally { changingConnection = false; }
  }

  return {
    async status() {
      const client = await loadClient();
      const grant = await loadGrant(client);
      return { configured: Boolean(client), connected: Boolean(grant), managed: Boolean(appClient) };
    },
    ownsState(state) { return Boolean(pending && pending.state === state); },
    async pickedIds() { return (await loadGrant(await loadClient()))?.picked_ids ?? []; },
    async configure(json) {
      const client = readDesktopClient(json);
      return changeConnection(async () => {
        if (appClient || picker) throw new DriveError('This build manages its Google sign-in client.');
        if (await vault.has('grant') || await vault.has('pickerGrant')) throw new DriveError('Disconnect the existing Drive connections before replacing the local client.', 409);
        pending = undefined;
        await vault.save('client', client);
      });
    },
    async begin({ folders = true, story, keepFolder } = {}) {
      if (changingConnection) throw new DriveError('Wait for the current Google Drive connection action to finish.', 409);
      const client = await loadClient();
      if (!client) throw new DriveError('Google sign-in is awaiting the app publisher’s Drive client configuration.', 503);
      await checkTokenConnection();
      if (changingConnection) throw new DriveError('Wait for the current Google Drive connection action to finish.', 409);
      const state = randomBytes(32).toString('base64url');
      const verifier = randomBytes(48).toString('base64url');
      pending = { client, state, verifier, story, keepFolder, expires: Date.now() + 10 * 60 * 1000 };
      const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
      url.search = new URLSearchParams({ client_id: client.client_id, redirect_uri: redirectUri, response_type: 'code',
        scope, access_type: 'offline', prompt: 'consent select_account', state,
        code_challenge_method: 'S256', code_challenge: createHash('sha256').update(verifier).digest('base64url') }).toString();
      if (picker) {
        url.searchParams.set('prompt', 'consent');
        url.searchParams.set('include_granted_scopes', 'false');
        url.searchParams.set('trigger_onepick', 'true');
        url.searchParams.set('allow_multiple', 'true');
        if (folders) url.searchParams.set('allow_folder_selection', 'true');
        url.searchParams.set('mimetypes', `${folders ? 'application/vnd.google-apps.folder,' : ''}application/vnd.google-apps.document,application/vnd.openxmlformats-officedocument.wordprocessingml.document`);
      }
      return url.href;
    },
    async complete({ state, code, denied, pickedFileIds }) {
      return changeConnection(async () => {
        if (!pending || pending.state !== state || pending.expires < Date.now()) throw new DriveError('This sign-in link expired. Start from the reader again.');
        const { client, verifier, story, keepFolder } = pending;
        pending = undefined;
        if (denied || typeof code !== 'string' || !code) throw new DriveError('Google Drive permission was not granted.');
        const ids = picker && typeof pickedFileIds === 'string' ? [...new Set(pickedFileIds.split(','))] : [];
        if (picker && (!ids.length || ids.length > 100 || ids.some(id => !/^[\w-]{1,200}$/.test(id)))) throw new DriveError('Choose a folder or chapters in Google Picker.');
        if (refresh) await refresh.catch(() => {});
        const grant = await exchange(client, { code, code_verifier: verifier, redirect_uri: redirectUri, grant_type: 'authorization_code' });
        if (!grant.refreshToken) throw new DriveError('Google did not return offline access. Start the consent flow again.', 502);
        const selection = keepFolder ? [...new Set([keepFolder, ...ids])] : ids;
        await vault.save(grantKey, { refresh_token: grant.refreshToken, client_id: client.client_id, ...(picker ? { picked_ids: selection } : {}) });
        cached = grant;
        return { story };
      });
    },
    async token() {
      if (changingConnection) throw new DriveError('Wait for the current Google Drive connection action to finish.', 409);
      if (cached?.expiresAt > Date.now() + 60000) return cached.accessToken;
      refresh ??= (async () => {
        const client = await loadClient();
        const grant = await loadGrant(client);
        if (!client || !grant) throw new DriveError('Connect Google Drive to browse your files.', 401);
        try {
          cached = await exchange(client, { refresh_token: grant.refresh_token, grant_type: 'refresh_token' });
          if (cached.refreshToken) await vault.save(grantKey, { ...grant, refresh_token: cached.refreshToken, client_id: client.client_id });
          return cached.accessToken;
        } catch (error) {
          if (error.status === 401) { cached = undefined; await vault.remove(grantKey); }
          throw error;
        }
      })().finally(() => { refresh = undefined; });
      return refresh;
    },
    async disconnect() {
      return changeConnection(async () => {
        if (refresh) await refresh.catch(() => {});
        pending = cached = undefined;
        await vault.remove(grantKey);
      });
    },
  };
}
