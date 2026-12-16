import { describeChapter, uploadLimit } from './convert.mjs';
import { DriveError } from './drive-errors.mjs';
import { describeGoogleConnection, googleRequest } from './google-http.mjs';
import { actLabel } from '../shared/fiction.mjs';
import { chapterFile } from '../shared/folder-import.mjs';

const mime = {
  folder: 'application/vnd.google-apps.folder',
  doc: 'application/vnd.google-apps.document',
  sheet: 'application/vnd.google-apps.spreadsheet',
  word: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pdf: 'application/pdf',
};
const fields = 'id,name,mimeType,version,modifiedTime,size,parents,driveId,resourceKey,trashed,capabilities(canDownload)';
const validId = /^[A-Za-z0-9_-]{1,200}$/;

function identifier(value) {
  if (typeof value !== 'string' || !validId.test(value)) throw new DriveError('That Google Drive folder or file ID is invalid.');
  return value;
}

function queryLiteral(value) {
  return `'${value.replaceAll('\\', '\\\\').replaceAll("'", "\\'")}'`;
}

function folderLink(input) {
  if (!input.includes('://')) return null;
  let link;
  try { link = new URL(input); } catch { throw new DriveError('Paste a valid Google Drive folder link.'); }
  const match = link.pathname.match(/^\/drive\/(?:u\/\d+\/)?folders\/([\w-]+)\/?$/);
  if (link.origin !== 'https://drive.google.com' || !match) throw new DriveError('Paste a Google Drive folder link.');
  const key = link.searchParams.get('resourcekey');
  return { id: identifier(match[1]), key: key ? identifier(key) : undefined };
}

function referenceLink(value) {
  let link;
  try { link = new URL(value); } catch { throw new DriveError('Paste a Google Docs or Google Drive file link.'); }
  const id = link.origin === 'https://docs.google.com' ? link.pathname.match(/^\/(?:document|spreadsheets)\/(?:u\/\d+\/)?d\/([\w-]+)(?:\/|$)/)?.[1] :
    link.origin === 'https://drive.google.com' ? link.pathname.match(/^\/file\/d\/([\w-]+)(?:\/|$)/)?.[1] || (link.pathname === '/open' && link.searchParams.get('id')) : null;
  if (!id || link.username || link.password) throw new DriveError('Paste a Google Docs or Google Drive file link.');
  const key = link.searchParams.get('resourcekey');
  return { id: identifier(id), key: key ? identifier(key) : undefined };
}

async function readBounded(body, maxBytes, errorMessage) {
  const chunks = [];
  let size = 0;
  if (body) for await (const chunk of body) {
    size += chunk.length;
    if (size > maxBytes) throw new DriveError(errorMessage, 413);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function isChapter(file) {
  return file.mimeType === mime.doc || file.mimeType === mime.word;
}

function sourceName(file) {
  const name = file.name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '-').trim();
  if (file.mimeType === mime.doc) return `${name}.zip`;
  return /\.docx$/i.test(name) ? name : `${name}.docx`;
}

export function createDriveFiles({ getToken, request = fetch, addChapter, getDriveChapter }) {
  async function call(path, query, resourceKeys = []) {
    const url = new URL(`https://www.googleapis.com/drive/v3/${path}`);
    url.search = new URLSearchParams(query).toString();
    const headers = { Authorization: `Bearer ${await getToken()}` };
    const keys = resourceKeys.filter(({ key }) => key).map(({ id, key }) => `${identifier(id)}/${identifier(key)}`);
    if (keys.length) headers['X-Goog-Drive-Resource-Keys'] = keys.join(',');
    let response;
    try {
      response = await googleRequest(request, url, { headers }, { timeout: 20000, safeToRepeat: true });
    } catch (error) {
      throw new DriveError(`${describeGoogleConnection(error, url.hostname)} Try the Drive operation again shortly.`, 502);
    }
    if (response.ok) return response;
    const reply = await response.json().catch(() => ({}));
    const reason = reply.error?.errors?.[0]?.reason;
    if (reason === 'accessNotConfigured' || reply.error?.details?.some(detail => detail.reason === 'SERVICE_DISABLED')) {
      throw new DriveError('Enable the Google Drive API in the Cloud project for this OAuth client.', 403);
    }
    if (reason === 'exportSizeLimitExceeded') throw new DriveError('This Google Docs export is larger than the Drive export limit.', 413);
    if (response.status === 404) throw new DriveError('Google Drive could not find this item for the connected account.', 404);
    if (response.status === 401) throw new DriveError('Google rejected the current session. Disconnect and connect again.', 401);
    if (response.status === 429 || reason === 'rateLimitExceeded' || reason === 'userRateLimitExceeded') throw new DriveError('Google Drive is rate-limiting requests. Wait a moment and try again.', 429);
    if (response.status === 403) throw new DriveError('This account does not have permission to read or download the selected Drive item.', 403);
    throw new DriveError('Google Drive returned an unexpected error. Try again.', 502);
  }

  async function getFile(id, keys) {
    return (await call(`files/${identifier(id)}`, { fields, supportsAllDrives: 'true' }, keys)).json();
  }

  async function getFolder(id, key) {
    const folder = await getFile(id, [{ id, key }]);
    if (folder.mimeType !== mime.folder || folder.trashed) throw new DriveError('Select a Google Drive folder.');
    return { ...folder, resourceKey: folder.resourceKey || key };
  }

  async function list(query, keys) {
    const items = [];
    let nextPageToken;
    // Bound a single browser request. Report large result sets so the user can open a narrower folder.
    for (let page = 0; page < 10; page++) {
      const result = await call('files', { pageSize: '100', fields: `nextPageToken,files(${fields})`,
        supportsAllDrives: 'true', includeItemsFromAllDrives: 'true', spaces: 'drive', ...query,
        ...(nextPageToken ? { pageToken: nextPageToken } : {}) }, keys).then(response => response.json());
      items.push(...result.files ?? []);
      nextPageToken = result.nextPageToken;
      if (!nextPageToken) break;
    }
    return { items, truncated: Boolean(nextPageToken) };
  }

  return {
    async scanChapters(id, key) {
      const root = await getFolder(id, key);
      const pending = [{ folder: root, trail: [root] }];
      const visited = new Set();
      const files = [];
      while (pending.length) {
        const { folder, trail } = pending.shift();
        if (visited.has(folder.id)) continue;
        if (visited.size >= 2500) throw new DriveError('This folder tree exceeds the scan limit. Choose a smaller folder.', 413);
        visited.add(folder.id);
        const branch = await list({ q: `trashed = false and '${identifier(folder.id)}' in parents and (mimeType = '${mime.folder}' or mimeType = '${mime.doc}' or mimeType = '${mime.word}')`,
          ...(folder.driveId ? { corpora: 'drive', driveId: folder.driveId } : {}) }, [{ id: folder.id, key: folder.resourceKey }]);
        if (branch.truncated) throw new DriveError(`A folder has more than 1,000 matching items. Choose smaller folders.`, 413);
        for (const item of branch.items) {
          if (item.mimeType === mime.folder) pending.push({ folder: item, trail: [...trail, item] });
          else if (chapterFile.test(item.name)) files.push({ file: item, trail });
        }
      }
      return { root, files };
    },
    async pickedItems(ids) {
      const results = [];
      for (let index = 0; index < ids.length; index += 6) {
        const batch = await Promise.allSettled(ids.slice(index, index + 6).map(id => getFile(id)));
        for (const item of batch) {
          if (item.status === 'fulfilled') results.push(item.value);
          else if (![403, 404].includes(item.reason?.status)) throw item.reason;
        }
      }
      return { folders: results.filter(item => !item.trashed && item.mimeType === mime.folder),
        chapters: results.filter(item => !item.trashed && isChapter(item)).map(item => ({ ...item, ...describeChapter(sourceName(item)) })),
        unavailable: ids.length - results.length };
    },
    async loadReference(url) {
      if (typeof url !== 'string' || url.length > 2048) throw new DriveError('Paste a Google Docs or Google Drive file link.');
      const { id, key } = referenceLink(url);
      const file = await getFile(id, [{ id, key }]);
      if (![mime.doc, mime.sheet, mime.word, mime.pdf, 'text/plain', 'text/markdown'].includes(file.mimeType) || file.trashed) {
        throw new DriveError('Choose a Google Doc, Google Sheet, DOCX, PDF, or plain-text reference.');
      }
      if (file.capabilities?.canDownload === false) throw new DriveError('This reference is not available to download.', 403);
      const limit = file.mimeType === mime.pdf ? 32 * 1024 * 1024 : uploadLimit;
      const sizeError = file.mimeType === mime.pdf ? 'Choose a PDF reference smaller than 32 MB.' : 'Choose a reference smaller than 12 MB.';
      if (Number(file.size) > limit) throw new DriveError(sizeError, 413);
      const keys = [{ id, key: file.resourceKey || key }];
      const exportMime = file.mimeType === mime.doc ? 'text/plain' : file.mimeType === mime.sheet ? 'text/csv' : null;
      const reply = exportMime ? await call(`files/${id}/export`, { mimeType: exportMime }, keys) :
        await call(`files/${id}`, { alt: 'media', supportsAllDrives: 'true' }, keys);
      const bytes = await readBounded(reply.body, limit, sizeError);
      const current = await getFile(id, keys);
      if (current.version !== file.version || current.trashed) throw new DriveError('The reference changed during import. Try again.', 409);
      return { file, bytes };
    },
    async findFolders(search) {
      if (typeof search !== 'string' || !search.trim() || search.length > 500) throw new DriveError('Enter the start of a folder name or a Drive folder link.');
      const target = folderLink(search.trim());
      if (target) return { folders: [await getFolder(target.id, target.key)], direct: true };
      const result = await list({ q: `trashed = false and mimeType = '${mime.folder}' and name contains ${queryLiteral(search.trim())}`, orderBy: 'name_natural' });
      return { folders: result.items, truncated: result.truncated };
    },
    async browse(id, key) {
      const folder = await getFolder(id, key);
      const folderId = identifier(folder.id);
      const result = await list({ q: `trashed = false and '${folderId}' in parents and (mimeType = '${mime.folder}' or mimeType = '${mime.doc}' or mimeType = '${mime.word}')`,
        orderBy: 'name_natural', ...(folder.driveId ? { corpora: 'drive', driveId: folder.driveId } : {}) }, [{ id: folderId, key: folder.resourceKey }]);
      const chapters = result.items.filter(isChapter).map(file => ({ ...file, ...describeChapter(sourceName(file)),
        format: file.mimeType === mime.doc ? 'Google Docs' : 'Word DOCX' }));
      return { folder, folders: result.items.filter(item => item.mimeType === mime.folder), chapters, truncated: result.truncated };
    },
    async importFile({ folderId, folderKey, fileId, fileKey, expectedVersion, folderParents }, picked, automatic) {
      if (picked && !picked.ids.includes(folderId || fileId)) throw new DriveError('Choose this folder or file in Google Picker before importing it.', 403);
      const folder = folderId || !picked ? await getFolder(folderId, folderKey) : null;
      const folderKeys = folder ? [{ id: folder.id, key: folder.resourceKey }] : [];
      const keys = [...folderKeys, { id: fileId, key: fileKey }];
      const file = await getFile(fileId, keys);
      if ((folder && !file.parents?.includes(folder.id)) || file.trashed || !isChapter(file)) throw new DriveError('Choose a Google Docs or DOCX file from the open folder or Picker selection.');
      if (file.capabilities?.canDownload === false) throw new DriveError('This file is not available to download.', 403);
      if (!/^\d+$/.test(file.version ?? '')) throw new DriveError('Drive did not return a version for this file. Refresh the folder and try again.', 409);
      if (expectedVersion && expectedVersion !== file.version) throw new DriveError('This chapter changed on Drive. Refresh the folder and review the new version before importing.', 409);
      const driveSource = { fileId: file.id, version: file.version, modifiedTime: file.modifiedTime, folderId: folder?.id ?? file.parents?.[0] };
      const existing = !automatic && getDriveChapter(driveSource);
      if (existing) return { chapter: existing, duplicate: true };
      if (Number(file.size) > uploadLimit) throw new DriveError('This chapter file is larger than the reader’s 12 MB limit.', 413);

      const isDoc = file.mimeType === mime.doc;
      const downloadKeys = [...folderKeys, { id: file.id, key: file.resourceKey || fileKey }];
      const response = isDoc ? await call(`files/${file.id}/export`, { mimeType: 'application/zip' }, downloadKeys) :
        await call(`files/${file.id}`, { alt: 'media', supportsAllDrives: 'true' }, downloadKeys);
      const bytes = await readBounded(response.body, uploadLimit, 'This chapter file is larger than the reader’s 12 MB limit.');
      const current = await getFile(file.id, downloadKeys);
      if (current.version !== file.version || current.trashed) throw new DriveError('This chapter changed during import. Refresh the folder and try again.', 409);
      const path = folder ? [folder] : [];
      if (!picked && Array.isArray(folderParents) && folderParents.length <= 10) {
        for (const ancestor of [...folderParents].reverse()) {
          if (!ancestor?.id || !path[0].parents?.includes(ancestor.id) || path.some(item => item.id === ancestor.id)) break;
          path.unshift(await getFolder(ancestor.id, ancestor.key));
        }
      }
      const actIndex = path.findIndex(item => actLabel(item.name, true));
      const story = picked?.story ?? (actIndex > 0 ? path[actIndex - 1].name : folder?.name);
      const act = (actIndex >= 0 ? actLabel(path[actIndex].name, true) : actLabel(file.name))?.name;
      return addChapter(bytes, sourceName(file), {
        sourceKind: isDoc ? 'Google Docs · Drive' : 'Word DOCX · Drive', ...(story ? { story } : {}), ...(act ? { act } : {}), driveSource,
        ...(automatic ? { tracking: automatic.tracking, placement: automatic.placement } : {}),
      });
    },
  };
}
