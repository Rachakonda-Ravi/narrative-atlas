import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import { WorkspaceError } from './workspace-store.mjs';

const require = createRequire(import.meta.url);
const root = dirname(require.resolve('pdfjs-dist/package.json')).replaceAll('\\', '/');

export async function extractPdfReference(bytes, pageStart = '1', pageEnd) {
  const first = Number(pageStart);
  const last = pageEnd === undefined || pageEnd === '' ? null : Number(pageEnd);
  if (!Number.isSafeInteger(first) || first < 1 || (last !== null && (!Number.isSafeInteger(last) || last < first))) {
    throw new WorkspaceError('Enter a valid first and last PDF page.');
  }
  if (!bytes?.length || !bytes.subarray(0, 1024).includes(Buffer.from('%PDF-'))) throw new WorkspaceError('Choose a PDF with selectable text.');
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = getDocument({ data: Uint8Array.from(bytes), isEvalSupported: false, useWasm: false, disableFontFace: true,
    cMapUrl: `${root}/cmaps/`, cMapPacked: true, standardFontDataUrl: `${root}/standard_fonts/`, verbosity: 0 });
  try {
    const pdf = await task.promise;
    if (first > pdf.numPages || (last !== null && last > pdf.numPages)) throw new WorkspaceError(`This PDF has ${pdf.numPages} pages.`);
    const end = Math.min(last ?? pdf.numPages, first + 199);
    const pages = [];
    let size = 0;
    let covered = first - 1;
    for (let number = first; number <= end; number++) {
      const page = await pdf.getPage(number);
      const { items } = await page.getTextContent();
      const text = items.filter(item => typeof item.str === 'string').map(item => `${item.str}${item.hasEOL ? '\n' : ' '}`).join('').trim();
      page.cleanup();
      if (text) {
        const section = `[Page ${number}]\n${text}`;
        if (size + section.length + 2 > 150000) break;
        pages.push(section);
        size += section.length + 2;
      }
      covered = number;
    }
    if (!pages.length) throw new WorkspaceError('No usable selectable text fit in the chosen pages. Try a smaller page range or a text export.');
    return { text: pages.join('\n\n'), first, last: covered, pageCount: pdf.numPages, truncated: covered < (last ?? pdf.numPages) };
  } catch (error) {
    if (error instanceof WorkspaceError) throw error;
    throw new WorkspaceError(error.name === 'PasswordException' ? 'Choose an unlocked copy of this PDF.' : 'The selected PDF could not be read.');
  } finally { await task.destroy(); }
}
