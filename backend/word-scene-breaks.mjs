import { DOMParser, XMLSerializer } from '@xmldom/xmldom';
import JSZip from 'jszip';

const word = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const vml = 'urn:schemas-microsoft-com:vml';
const office = 'urn:schemas-microsoft-com:office:office';
const part = 'word/document.xml';

export async function markWordSceneBreaks(bytes, output = 'nodebuffer') {
  const archive = await JSZip.loadAsync(bytes);
  const xml = await archive.file(part).async('string');
  if (!xml.includes(vml) || !xml.includes(office)) return { bytes };

  const document = new DOMParser().parseFromString(xml, 'application/xml');
  let marker;
  for (const paragraph of Array.from(document.getElementsByTagNameNS(word, 'p'))) {
    const pictures = paragraph.getElementsByTagNameNS(word, 'pict');
    if (pictures.length !== 1 || paragraph.getElementsByTagNameNS(word, 'drawing').length ||
        paragraph.getElementsByTagNameNS(word, 'object').length || paragraph.getElementsByTagNameNS(word, 'fldChar').length ||
        Array.from(paragraph.getElementsByTagNameNS(word, 't')).some(text => text.textContent.trim())) continue;

    const picture = pictures.item(0);
    const shapes = Array.from(picture.getElementsByTagNameNS(vml, '*'));
    if (!shapes.some(shape => /^(?:t|true|1)$/i.test(shape.getAttributeNS(office, 'hr') ?? ''))) continue;

    // Mammoth drops legacy VML rules. Round-trip only explicit, standalone rules through a temporary Word paragraph.
    marker ??= `narrative-atlas-scene-break-${globalThis.crypto.randomUUID()}`;
    const replacement = document.createElementNS(word, 'w:p');
    const run = document.createElementNS(word, 'w:r');
    const text = document.createElementNS(word, 'w:t');
    text.appendChild(document.createTextNode(marker));
    run.appendChild(text);
    replacement.appendChild(run);
    paragraph.parentNode.replaceChild(replacement, paragraph);
  }
  if (!marker) return { bytes };

  archive.file(part, new XMLSerializer().serializeToString(document));
  return { bytes: await archive.generateAsync({ type: output }), marker };
}
