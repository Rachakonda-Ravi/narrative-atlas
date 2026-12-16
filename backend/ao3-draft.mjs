import { parse } from 'parse5';

const host = 'archiveofourown.org';
const origin = `https://${host}`;
export const signInUrl = `${origin}/users/login`;

export class Ao3Error extends Error {
  constructor(message, status = 409) {
    super(message);
    this.status = status;
  }
}

export function ao3Work(value) {
  let url;
  try { url = new URL(value); } catch { throw new Ao3Error('Enter the AO3 link for the existing work.', 400); }
  const match = url.pathname.match(/^\/works\/([1-9]\d{0,19})(?:\/chapters\/[1-9]\d{0,19})?\/?$/);
  if (url.origin !== origin || url.username || url.password || !match) {
    throw new Ao3Error('Use an https://archiveofourown.org/works/… link for the existing work.', 400);
  }
  const id = match[1];
  const base = `${origin}/works/${id}`;
  return { id, base, manage: `${base}/chapters/manage`, form: `${base}/chapters/new`, submit: `${base}/chapters` };
}

function attrs(node) {
  return Object.fromEntries((node.attrs ?? []).map(({ name, value }) => [name, value]));
}

function findAll(node, predicate) {
  const found = predicate(node) ? [node] : [];
  for (const child of node.childNodes ?? []) found.push(...findAll(child, predicate));
  return found;
}

function text(node) {
  return node.nodeName === '#text' ? node.value : (node.childNodes ?? []).map(text).join('');
}

export function titleKey(value) {
  return value.normalize('NFKC').replace(/\s+/gu, ' ').trim().toLowerCase();
}

export function chapterRows(html) {
  const root = parse(html);
  const [list, ...extra] = findAll(root, node => attrs(node).id === 'sortable_chapter_list');
  if (!list || extra.length) throw new Ao3Error('AO3 did not show Manage Chapters. Sign in as a creator or check that AO3 is available.');
  const rows = (list.childNodes ?? []).filter(node => node.tagName === 'li');
  const seen = new Set();
  return rows.map((row, index) => {
    const id = attrs(row).id?.match(/^chapter_([1-9]\d{0,19})$/)?.[1];
    const [positionElement] = findAll(row, node => attrs(node).id === `position-for-${id}`);
    const position = positionElement ? Number(text(positionElement).trim()) : NaN;
    if (!id || seen.has(id) || position !== index + 1) throw new Ao3Error('The chapter order could not be verified. Review the work in AO3 before drafting.');
    seen.add(id);
    const label = row.childNodes.filter(node => node !== positionElement && node.tagName !== 'ul' && node.tagName !== 'input')
      .map(text).join('').trim().replace(/^\.\s*/, '');
    const draft = /\s*\(Draft\)\s*$/i.test(label);
    return { id, position, draft, title: draft ? label.replace(/\s*\(Draft\)\s*$/i, '') : label };
  });
}

export function draftPosition(chapter, rows, allowEarlierSlot = false) {
  const intended = Number(chapter.number);
  if (!chapter.story || !/^\d+$/.test(chapter.number ?? '') || !Number.isSafeInteger(intended) || intended < 2 || !chapter.title || !chapter.html) {
    throw new Ao3Error('AO3 draft upload needs a named story and a whole-number chapter greater than 1.', 400);
  }
  if (rows.some(row => titleKey(row.title) === titleKey(chapter.title))) throw new Ao3Error('AO3 already lists a chapter or draft with this title. No new draft was created.');
  const slot = rows.length + 1;
  if (slot > intended) throw new Ao3Error(`AO3 already has a chapter at position ${intended}. The reader will not insert or reorder it.`);
  if (slot < intended && !allowEarlierSlot) {
    throw new Ao3Error(`AO3’s next slot is ${slot}. To draft chapter ${intended} now, explicitly allow that earlier slot, or add the preceding chapter first.`);
  }
  return slot;
}

export function isOnlyDraftSubmission(request, work, expected) {
  if (request.url !== work.submit || request.method !== 'POST' || !/^application\/x-www-form-urlencoded(?:\s*;|$)/i.test(request.contentType ?? '')) return false;
  const form = new URLSearchParams(request.body ?? '');
  const lineEndings = value => value.replace(/\r\n?/g, '\n');
  return form.getAll('save_button').length === 1 && !!form.get('authenticity_token') &&
    ![...form.keys()].some(key => /^(post(?:_without_preview)?_button|preview_button|update_button|edit_button|_method|override_post)$/i.test(key)) &&
    form.getAll('chapter[title]').length === 1 && form.get('chapter[title]') === expected.title &&
    form.getAll('chapter[position]').length === 1 && form.get('chapter[position]') === String(expected.position) &&
    form.getAll('chapter[content]').length === 1 && lineEndings(form.get('chapter[content]')) === lineEndings(expected.html);
}

export function verifiedDraft(work, expected, preview, rows) {
  const url = new URL(preview);
  const match = url.pathname.match(new RegExp(`^/works/${work.id}/chapters/([1-9]\\d{0,19})/preview/?$`));
  if (url.origin !== origin || !match) throw new Ao3Error('AO3 did not return the expected draft preview. Check Manage Chapters before any retry.');
  const remote = rows.find(row => row.id === match[1]);
  if (!remote?.draft || remote.position !== expected.position || titleKey(remote.title) !== titleKey(expected.title)) {
    throw new Ao3Error('The new chapter could not be confirmed as a draft. Check Manage Chapters before any retry.');
  }
  return { id: remote.id, position: remote.position, url: `${work.base}/chapters/${remote.id}/preview` };
}
