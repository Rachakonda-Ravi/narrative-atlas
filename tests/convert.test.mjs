import assert from 'node:assert/strict';
import { test } from 'node:test';
import JSZip from 'jszip';
import { convert, ImportError, normalizeHtml } from '../backend/convert.mjs';
import { chapterPassages } from '../backend/workspace-routes.mjs';

test('decorated scene breaks keep visible text, styling and evidence positions', async () => {
  const { html } = normalizeHtml('<p>Before.</p><p align="center"><strong>****</strong></p><p>Middle.</p>' +
    '<p>╰(*°▽°*)╯</p><p>Later.</p><p><span>☆*: .｡. </span><span>o(≧▽≦)o</span> .｡.:*☆</p><p>After **** midnight.</p>');
  assert.equal(html.match(/class="scene-break"/g).length, 3);
  assert.ok(html.includes('<strong>****</strong>'));
  assert.ok(html.includes('☆*: .｡. o(≧▽≦)o .｡.:*☆'));
  assert.deepEqual(chapterPassages(html).map(item => [item.scene, item.paragraph]), [[1,1],[2,2],[3,3],[4,4]]);
  const plain = await convert('Chapter 4.txt', Buffer.from('Before.\n* * *\nAfter.'));
  assert.match(plain.html, /role="separator">\* \* \*<\/p>/);
});

test('normalizes Google Docs formatting while retaining text and scene breaks', () => {
  const output = normalizeHtml(`<!doctype html><html><head><style>.emphasis{font-style:italic}</style></head><body>
    <p class="title">A chapter</p><p><span class="emphasis">Half <span style="font-style:normal">plain</span></span> &amp; whole.</p>
    <p>&nbsp;</p><hr><p style="text-align:center"><span style="font-weight:700">Next</span><br>line</p>
  </body></html>`);
  assert.match(output.html, /<h1>A chapter<\/h1>/);
  assert.match(output.html, /<p><em>Half <\/em>plain &amp; whole\.<\/p>/);
  assert.match(output.html, /<hr><p align="center"><strong>Next<\/strong><br>line<\/p>/);
  assert.doesNotMatch(output.html, /<style|style=|class=|&nbsp;/);
  assert.equal(output.wordCount, 7);
});

test('keeps simple links and omits unsupported images and active HTML', () => {
  const output = normalizeHtml(`<p onclick="noop()"><a href="https://example.org/a?x=1&amp;y=2">safe</a> <a href="javascript:void(0)">text</a></p>
    <script>ignored</script><img src="cover.png" alt="Cover">`);
  assert.match(output.html, /<a href="https:\/\/example.org\/a\?x=1&amp;y=2">safe<\/a> text/);
  assert.match(output.html, /\[Image: Cover\]/);
  assert.doesNotMatch(output.html, /onclick|javascript|ignored|<img/);
  assert.equal(output.omittedImages, 1);
});

test('imports exactly one HTML document from a Google Docs web export ZIP', async () => {
  const archive = new JSZip();
  archive.file('folder/chapter.html', '<p>First scene.</p><hr><p>Second scene.</p>');
  const output = await convert('Chapter 37.5 - Interlude.zip', await archive.generateAsync({ type: 'nodebuffer' }));
  assert.equal(output.number, '37.5');
  assert.equal(output.title, 'Interlude');
  assert.equal(output.sourceKind, 'Google Docs HTML ZIP');
  assert.equal(output.wordCount, 4);
  assert.match(output.html, /<hr>/);
  archive.file('other.html', '<p>Unrelated page.</p>');
  await assert.rejects(convert('Ambiguous.zip', await archive.generateAsync({ type: 'nodebuffer' })), ImportError);
});

test('converts an explicit legacy Word rule without converting an empty paragraph or a decorative shape', async () => {
  const archive = new JSZip();
  archive.file('word/document.xml', `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
      xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office"><w:body>
    <w:p><w:r><w:t>Before the scene.</w:t></w:r></w:p>
    <w:p><w:r><w:pict><v:rect o:hr="t" o:hrstd="t"/></w:pict></w:r></w:p>
    <w:p><w:r><w:t>After the scene.</w:t></w:r></w:p>
    <w:p><w:r><w:pict><v:rect/></w:pict></w:r></w:p>
    <w:p/>
    <w:p><w:r><w:t>Still in this scene.</w:t></w:r></w:p>
  </w:body></w:document>`);
  const output = await convert('Chapter 13 - Example.docx', await archive.generateAsync({ type: 'nodebuffer' }));
  assert.equal(output.html, '<p>Before the scene.</p>\n<hr>\n<p>After the scene.</p>\n<p>Still in this scene.</p>');
  assert.equal(output.wordCount, 10);
});
