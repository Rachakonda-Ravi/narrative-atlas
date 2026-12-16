import JSZip from 'jszip';
import { normalizeHtml, describeChapter, escapeHtml, alignmentStyles, wordStyles } from '../shared/chapter-html.mjs';
import { markWordSceneBreaks } from '../backend/word-scene-breaks.mjs';

const archiveLimit = 48 * 1024 * 1024;

function readEntry(entry, consume) {
  return new Promise((resolve, reject) => {
    const stream = entry.internalStream('uint8array');
    stream.on('data', bytes => {
      try { consume(bytes); }
      catch (error) { stream.pause(); reject(error); }
    }).on('error', reject).on('end', resolve);
    stream.resume();
  });
}

export async function convertBrowser(name, file) {
  if (!file?.size || file.size > 12 * 1024 * 1024) throw new Error('Choose a chapter smaller than 12 MB.');
  const extension = name.split('.').at(-1).toLowerCase();
  let source, marker, images = 0;
  if (extension === 'docx' || extension === 'zip') {
    const data = await file.arrayBuffer();
    const zip = await JSZip.loadAsync(data);
    const entries = Object.values(zip.files);
    if (entries.length > 1024 || entries.reduce((total, item) => total + (item.dir ? 0 : item._data?.uncompressedSize ?? 0), 0) > archiveLimit) {
      throw new Error('This archive is too large when unpacked.');
    }
    let expanded = 0;
    function count(bytes) {
      expanded += bytes.length;
      if (expanded > archiveLimit) throw new Error('This archive is too large when unpacked.');
    }
    if (extension === 'zip') {
      const pages = entries.filter(item => !item.dir && /\.html?$/i.test(item.name) && !item.name.startsWith('__MACOSX/'));
      if (pages.length !== 1) throw new Error('Choose an HTML ZIP containing exactly one document.');
      const decoder = new TextDecoder('utf-8', { fatal: true });
      const chunks = [];
      await readEntry(pages[0], bytes => { count(bytes); chunks.push(decoder.decode(bytes, { stream: true })); });
      chunks.push(decoder.decode());
      source = chunks.join('');
    } else {
      if (!zip.file('word/document.xml')) throw new Error('This file does not contain a Word document.');
      for (const entry of entries) if (!entry.dir) await readEntry(entry, count);
      const mammoth = (await import('mammoth/mammoth.browser.js')).default;
      const prepared = await markWordSceneBreaks(data, 'arraybuffer');
      marker = prepared.marker;
      const converted = await mammoth.convertToHtml({ arrayBuffer: prepared.bytes }, {
        styleMap: wordStyles, includeEmbeddedStyleMap: false, externalFileAccess: false,
        transformDocument: mammoth.transforms.paragraph(paragraph => {
          if (!alignmentStyles.includes(paragraph.alignment) || paragraph.numbering || /^heading|^title$/i.test(paragraph.styleName ?? '')) return paragraph;
          return { ...paragraph, styleName: `NA ${paragraph.alignment}` };
        }),
        convertImage: mammoth.images.imgElement(() => { images++; return Promise.resolve({}); }),
      });
      source = converted.value;
    }
  } else if (['html', 'htm', 'txt'].includes(extension)) {
    source = await file.text();
    if (extension === 'txt') source = source.split(/\r?\n/).map(line => /^\*{3,}$/.test(line.trim()) ? '<hr>' : `<p>${escapeHtml(line)}</p>`).join('\n');
  } else throw new Error('Choose a DOCX, HTML, TXT, or Google Docs HTML ZIP file.');
  const chapter = normalizeHtml(source, marker);
  if (!chapter.wordCount) throw new Error('No readable chapter text was found.');
  return { ...chapter, ...describeChapter(name), fileName: name, omittedImages: Math.max(images, chapter.omittedImages),
    sourceKind: { docx: 'Word DOCX', zip: 'Google Docs HTML ZIP', txt: 'Plain text' }[extension] ?? 'HTML file' };
}
