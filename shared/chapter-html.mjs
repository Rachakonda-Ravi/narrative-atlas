import { parse } from 'parse5';

const allowed = new Set('a blockquote br caption center code dd del div dl dt em h1 h2 h3 h4 h5 h6 hr ins li ol p pre q s strong sub sup table tbody td tfoot th thead tr u ul'.split(' '));
const blocked = new Set('script style iframe object embed template svg math noscript form textarea button input audio video'.split(' '));
const block = new Set('blockquote caption center dd div dl dt h1 h2 h3 h4 h5 h6 li ol p pre table tbody td tfoot th thead tr ul'.split(' '));
const aliases = { b: 'strong', i: 'em', strike: 's' };

export class ImportError extends Error {}

// Match complete standalone lines, including expressions split across styled runs.
function isDivider(text, centered) {
  const line = text.replace(/[\s\u200b\ufeff]/gu, '');
  if (line.length < 3 || line.length > 100) return false;
  if (/^(?:[*＊]{3,}|[✦✧★☆❦❧◆◇•⁂✶✻✽]{3,}|[─━—_-]{3,})$/u.test(line)) return true;
  if (/^╰\([*＊]*°▽°[*＊]*\)╯$/u.test(line)) return true;
  if (/^☆[*＊]*[:：][.｡。]*o\(≧▽≦\)o[.｡。]*[:：][*＊]*☆$/u.test(line)) return true;
  return centered && /^(?:╰\(.+\)╯|☆.+☆|✦.+✦)$/u.test(line) && !/[\p{L}\p{N}]/u.test(line);
}

const dividerStart = '<p class="scene-break" align="center" role="separator">';

// Earlier library entries contain sanitized HTML without the scene-break class.
export function withSceneBreaks(html) {
  return html.replace(/<p( align="(?:center|right|justify)")?>([^]*?)<\/p>/g, (original, align, content) => {
    if (content.length > 1200 || /<a\b/i.test(content)) return original;
    const text = content.replace(/<\/?(?:strong|em|u|s|sup|sub)>/g, '').replace(/^<br>|<br>$/g, '');
    return isDivider(text, align === ' align="center"') ? dividerStart + content + '</p>' : original;
  });
}

export function escapeHtml(value) {
  return value.replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
}

function readDeclarations(style = '') {
  const values = new Map();
  for (const declaration of style.split(';')) {
    const colon = declaration.indexOf(':');
    if (colon === -1) continue;
    const property = declaration.slice(0, colon).trim().toLowerCase();
    const value = declaration.slice(colon + 1).trim();
    if (/^[\w-]+$/.test(property) && !/[\r\n\u2028\u2029]/u.test(value)) values.set(property, value.toLowerCase());
  }
  return values;
}

export function normalizeHtml(source, sceneBreakMarker) {
  const tree = parse(source);
  const document = tree.childNodes.find(node => node.tagName === 'html');
  const head = document.childNodes.find(node => node.tagName === 'head');
  const body = document.childNodes.find(node => node.tagName === 'body');
  const classes = new Map();
  for (const node of head.childNodes.filter(node => node.tagName === 'style')) {
    const css = node.childNodes.map(child => child.value ?? '').join('');
    for (const [, name, rules] of css.matchAll(/(?:^|[}\s])\.([\w-]+)\s*\{([^{}]*)\}/g)) {
      classes.set(name, readDeclarations(rules));
    }
  }

  let omittedImages = 0;
  const words = [];
  function render(node, inherited = new Set(), emitted = new Set(), depth = 0) {
    if (depth > 100) throw new ImportError('This document contains deeply nested formatting.');
    if (node.nodeName === '#text') {
      words.push(node.value);
      let result = escapeHtml(node.value);
      for (const mark of [...inherited].reverse()) {
        if (!emitted.has(mark) && /\S/u.test(node.value)) result = `<${mark}>${result}</${mark}>`;
      }
      return result;
    }
    if (!node.tagName || blocked.has(node.tagName)) return '';
    if (sceneBreakMarker && node.tagName === 'p' && node.childNodes.length === 1 && node.childNodes[0].value === sceneBreakMarker) {
      words.push(' ');
      return '<hr>\n';
    }
    const attrs = Object.fromEntries(node.attrs.map(attribute => [attribute.name, attribute.value]));
    if (node.tagName === 'img') {
      omittedImages++;
      const alt = attrs.alt?.trim();
      return alt ? render({ nodeName: '#text', value: `[Image: ${alt}]` }, inherited, emitted, depth + 1) : '';
    }

    const styles = new Map();
    for (const className of (attrs.class ?? '').split(/\s+/)) {
      for (const [name, value] of classes.get(className) ?? []) styles.set(name, value);
    }
    for (const [name, value] of readDeclarations(attrs.style)) styles.set(name, value);

    let tag = aliases[node.tagName] ?? node.tagName;
    if (tag === 'p' && (attrs.class ?? '').split(/\s+/).includes('title')) tag = 'h1';
    const marks = new Set(inherited);
    // Lower CSS formatting to semantic tags on text, including any explicit reset in a child span.
    if (styles.has('font-weight')) {
      if (/^(bold|bolder|[6-9]00)$/.test(styles.get('font-weight'))) marks.add('strong');
      else marks.delete('strong');
    }
    if (styles.has('font-style')) {
      if (/^(italic|oblique)/.test(styles.get('font-style'))) marks.add('em');
      else marks.delete('em');
    }
    if (/\bunderline\b/.test(styles.get('text-decoration') ?? '')) marks.add('u');
    if (/\bline-through\b/.test(styles.get('text-decoration') ?? '')) marks.add('s');
    if (styles.get('vertical-align') === 'super') marks.add('sup');
    if (styles.get('vertical-align') === 'sub') marks.add('sub');

    if (tag === 'br' || tag === 'hr') {
      words.push(' ');
      return `<${tag}>`;
    }
    const childEmitted = new Set(emitted);
    if (['strong', 'em', 'u', 's', 'sup', 'sub'].includes(tag)) childEmitted.add(tag);
    if (block.has(tag)) words.push(' ');
    const wordStart = words.length;
    const content = (node.childNodes ?? []).map(child => render(child, marks, childEmitted, depth + 1)).join('');
    if (block.has(tag)) words.push(' ');
    if (!allowed.has(tag)) return content;
    if (tag === 'p' && /^(?:\s|&nbsp;|<br>)*$/u.test(content)) return '';

    const outputAttrs = [];
    const alignment = attrs.align ?? styles.get('text-align');
    if (tag === 'p' && content.length <= 1200 && !content.includes('<a ') &&
        isDivider(words.slice(wordStart).join(''), alignment?.toLowerCase() === 'center')) {
      words.length = wordStart;
      return dividerStart + content + '</p>\n';
    }
    if (block.has(tag) && /^(center|right|justify)$/i.test(alignment ?? '')) outputAttrs.push(`align="${alignment.toLowerCase()}"`);
    if (tag === 'a') {
      if (/^(https?:\/\/|mailto:|#[\w.-]+)/i.test(attrs.href ?? '')) outputAttrs.push(`href="${escapeHtml(attrs.href)}"`);
      if (/^[\w.-]+$/.test(attrs.name ?? '')) outputAttrs.push(`name="${attrs.name}"`);
      if (!outputAttrs.length) return content;
    }
    for (const name of tag === 'ol' ? ['start'] : ['td', 'th'].includes(tag) ? ['colspan', 'rowspan'] : []) {
      if (/^\d{1,4}$/.test(attrs[name] ?? '')) outputAttrs.push(`${name}="${attrs[name]}"`);
    }
    const attributes = outputAttrs.length ? ` ${outputAttrs.join(' ')}` : '';
    return `<${tag}${attributes}>${content}</${tag}>${block.has(tag) ? '\n' : ''}`;
  }

  const html = body.childNodes.map(node => render(node)).join('').trim();
  return { html, omittedImages, wordCount: (words.join('').match(/[\p{L}\p{N}]+(?:[’'-][\p{L}\p{N}]+)*/gu) ?? []).length };
}

export const alignmentStyles = ['center', 'right', 'both'];
export const wordStyles = [
  "p[style-name='Title'] => h1:fresh",
  'u => u',
  ...alignmentStyles.map(alignment => `p[style-name='NA ${alignment}'] => p[align='${alignment === 'both' ? 'justify' : alignment}']:fresh`),
];

export function describeChapter(fileName) {
  const label = fileName.split(/[\\/]/).at(-1).replace(/\.[^.]+$/, '').replaceAll('_', ' ');
  const chapter = label.match(/^chapter\s+(\d+(?:\.\d+)?)[\s:–—-]+(.+)/i);
  return { number: chapter?.[1] ?? null, title: (chapter?.[2] ?? label).trim() };
}
