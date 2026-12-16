import { extname } from 'node:path';
import { TextDecoder } from 'node:util';
import mammoth from 'mammoth';
import { ImportError, normalizeHtml, describeChapter, escapeHtml, alignmentStyles, wordStyles } from '../shared/chapter-html.mjs';
export { ImportError, normalizeHtml, describeChapter };
import yauzl from 'yauzl';
import { markWordSceneBreaks } from './word-scene-breaks.mjs';

export const uploadLimit = 12 * 1024 * 1024;
export const conversionVersion = 2;
const archiveLimit = 48 * 1024 * 1024;


function openArchive(buffer) {
  return new Promise((resolve, reject) => {
    yauzl.fromBuffer(buffer, { lazyEntries: true }, (error, archive) => error ? reject(error) : resolve(archive));
  });
}

async function inspectArchive(buffer, extractHtml) {
  const archive = await openArchive(buffer);
  try {
    if (archive.entryCount > 1024) throw new ImportError('This archive contains too many files.');
    let totalSize = 0;
    let documentFound = false;
    const pages = [];
    for await (const entry of archive.eachEntry()) {
      totalSize += entry.uncompressedSize;
      if (totalSize > archiveLimit) throw new ImportError('This archive is too large when unpacked.');
      if (entry.isEncrypted()) throw new ImportError('Encrypted documents are unsupported.');
      if (entry.fileName === 'word/document.xml') documentFound = true;
      if (/\.html?$/i.test(entry.fileName) && !entry.fileName.startsWith('__MACOSX/')) pages.push(entry);
    }
    if (!extractHtml) {
      if (!documentFound) throw new ImportError('This file does not contain a Word document.');
      let expanded = 0;
      for await (const entry of openArchiveEntries(buffer)) {
        if (entry.fileName.endsWith('/')) continue;
        for await (const chunk of entry.stream) {
          expanded += chunk.length;
          if (expanded > archiveLimit) throw new ImportError('This archive is too large when unpacked.');
        }
      }
      return;
    }
    if (pages.length !== 1) throw new ImportError('Choose an HTML ZIP containing exactly one document.');
    const stream = await new Promise((resolve, reject) => {
      archive.openReadStream(pages[0], (error, result) => error ? reject(error) : resolve(result));
    });
    return new TextDecoder('utf-8', { fatal: true }).decode(await stream.toArray().then(chunks => Buffer.concat(chunks)));
  } finally {
    archive.close();
  }
}

async function* openArchiveEntries(buffer) {
  const archive = await openArchive(buffer);
  try {
    for await (const entry of archive.eachEntry()) {
      if (entry.fileName.endsWith('/')) continue;
      const stream = await new Promise((resolve, reject) => {
        archive.openReadStream(entry, (error, result) => error ? reject(error) : resolve(result));
      });
      yield { fileName: entry.fileName, stream };
    }
  } finally { archive.close(); }
}


export async function convert(fileName, bytes) {
  const extension = extname(fileName).toLowerCase();
  if (!['.docx', '.html', '.htm', '.zip', '.txt'].includes(extension)) throw new ImportError('Choose a DOCX, HTML, TXT, or Google Docs HTML ZIP file.');
  if (!bytes.length || bytes.length > uploadLimit) throw new ImportError('Choose a file smaller than 12 MB.');
  let source;
  let sceneBreakMarker;
  let wordImages = 0;
  try {
    if (extension === '.docx') {
      await inspectArchive(bytes, false);
      const prepared = await markWordSceneBreaks(bytes);
      sceneBreakMarker = prepared.marker;
      const result = await mammoth.convertToHtml({ buffer: prepared.bytes }, {
        styleMap: wordStyles,
        includeEmbeddedStyleMap: false,
        externalFileAccess: false,
        transformDocument: mammoth.transforms.paragraph(paragraph => {
          if (!alignmentStyles.includes(paragraph.alignment) || paragraph.numbering || /^heading|^title$/i.test(paragraph.styleName ?? '')) return paragraph;
          return { ...paragraph, styleName: `NA ${paragraph.alignment}` };
        }),
        convertImage: mammoth.images.imgElement(() => {
          wordImages++;
          return Promise.resolve({});
        }),
      });
      source = result.value;
    } else if (extension === '.zip') {
      source = await inspectArchive(bytes, true);
    } else {
      source = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      if (extension === '.txt') source = source.split(/\r?\n/).map(line => /^\*{3,}$/.test(line.trim()) ? '<hr>' : `<p>${escapeHtml(line)}</p>`).join('\n');
    }
  } catch (error) {
    if (error instanceof ImportError) throw error;
    throw new ImportError(extension === '.docx' ? 'This DOCX could not be read.' : 'This HTML export could not be read.', { cause: error });
  }
  const normalized = normalizeHtml(source, sceneBreakMarker);
  if (!normalized.wordCount) throw new ImportError('No readable chapter text was found.');
  return {
    ...normalized,
    omittedImages: Math.max(wordImages, normalized.omittedImages),
    ...describeChapter(fileName),
    sourceKind: extension === '.docx' ? 'Word DOCX' : extension === '.zip' ? 'Google Docs HTML ZIP' : extension === '.txt' ? 'Plain text' : 'HTML file',
  };
}
