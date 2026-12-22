import { escapeHtml } from '../shared/chapter-html.mjs';

export function downloadChapterHtml(chapter, destination = 'ao3') {
  const title = [chapter.number && `Chapter ${chapter.number}`, chapter.title].filter(Boolean).join(' - ');
  const body = destination === 'ffn'
    ? `<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title></head><body>\n${chapter.html}\n</body></html>\n`
    : `${chapter.html}\n`;
  const url = URL.createObjectURL(new Blob([body], { type: 'text/html;charset=utf-8' }));
  const download = document.createElement('a');
  download.href = url;
  download.download = `${title.replace(/[<>:"/\\|?*]/g, '').trim() || 'Chapter'}.html`;
  download.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
