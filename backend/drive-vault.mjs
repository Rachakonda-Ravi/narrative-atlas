import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { access, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { DriveError } from './drive-errors.mjs';

const vaultDirectory = new URL('../.local/drive/', import.meta.url);
const vaultPaths = {
  client: new URL('client.dpapi', vaultDirectory),
  grant: new URL('grant.dpapi', vaultDirectory),
  pickerGrant: new URL('picker.dpapi', vaultDirectory),
};

// CurrentUser DPAPI keeps the OAuth credentials tied to this Windows account. Secrets travel through stdin.
function protect(mode, input) {
  const operation = mode === 'seal' ? 'Protect' : 'Unprotect';
  const script = `$ErrorActionPreference = 'Stop'; Add-Type -AssemblyName System.Security
    $bytes = [Convert]::FromBase64String([Console]::In.ReadToEnd())
    $result = [System.Security.Cryptography.ProtectedData]::${operation}($bytes, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser)
    [Console]::Write([Convert]::ToBase64String($result))`;
  return new Promise((resolve, reject) => {
    const error = new DriveError('Windows could not open the local Drive credentials. Use the Windows account that set up the reader.', 503);
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true });
    const output = [];
    child.stdout.on('data', chunk => output.push(chunk));
    child.stderr.resume();
    child.once('error', () => reject(error));
    child.stdin.on('error', () => reject(error));
    const timer = setTimeout(() => { child.kill(); reject(error); }, 10000);
    child.once('close', code => {
      clearTimeout(timer);
      if (code !== 0) return reject(error);
      const result = Buffer.concat(output).toString().trim();
      if (!result || !/^[A-Za-z0-9+/=]+$/.test(result)) return reject(error);
      resolve(Buffer.from(result, 'base64'));
    });
    child.stdin.end(input.toString('base64'));
  });
}

export const windowsDriveVault = {
  async has(name) {
    try { await access(vaultPaths[name]); return true; }
    catch (error) { if (error.code === 'ENOENT') return false; throw error; }
  },
  async load(name) {
    try { return JSON.parse((await protect('open', await readFile(vaultPaths[name]))).toString('utf8')); }
    catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  },
  async save(name, value) {
    const sealed = await protect('seal', Buffer.from(JSON.stringify(value)));
    await mkdir(vaultDirectory, { recursive: true });
    const temporary = new URL(`${randomUUID()}.tmp`, vaultDirectory);
    try {
      await writeFile(temporary, sealed, { flag: 'wx' });
      await rename(temporary, vaultPaths[name]);
    } finally {
      await rm(temporary, { force: true });
    }
  },
  async remove(name) { await rm(vaultPaths[name], { force: true }); },
};
