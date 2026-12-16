import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { Ao3Error, chapterRows, draftPosition, isOnlyDraftSubmission, signInUrl, titleKey, verifiedDraft } from './ao3-draft.mjs';

const dataDirectory = fileURLToPath(new URL('../.local/ao3-browser/', import.meta.url));
const timeout = 18000;

function challengeError() {
  return new Ao3Error('AO3 is showing a Cloudflare verification challenge in the dedicated Chrome window. The reader paused before continuing. No draft was submitted by this operation.');
}

async function hasChallenge(page, response) {
  if (response?.headers()['cf-mitigated'] === 'challenge') return true;
  return /^(just a moment|verify you are human|attention required)/i.test(await page.title()) ||
    await page.locator('#challenge-form, iframe[src*="challenges.cloudflare.com"]').count() > 0;
}

export function createAo3Browser() {
  let context;
  let page;

  async function navigate(url) {
    if (!context || !page || page.isClosed()) throw new Ao3Error('Open the dedicated AO3 browser and sign in before checking the work.');
    if (await hasChallenge(page)) throw challengeError();
    const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout });
    if (await hasChallenge(page, response)) throw challengeError();
    if (!response?.ok() || page.url() !== url) throw new Ao3Error('AO3 did not open the expected author page. Check sign-in, site availability, and the work link.');
    return page;
  }

  async function inspect(work, chapter, allowEarlierSlot) {
    const opened = await navigate(work.manage);
    const rows = chapterRows(await opened.content());
    const position = draftPosition(chapter, rows, allowEarlierSlot);
    await navigate(work.form);
    const heading = await opened.locator('#main h3.heading').allTextContents();
    if (!heading.some(value => titleKey(value) === titleKey(chapter.story))) throw new Ao3Error('The AO3 work title does not match this chapter’s story. Check the work link.');
    const form = opened.locator('#chapter-form form');
    if (await form.count() !== 1 || (await form.getAttribute('method'))?.toLowerCase() !== 'post' ||
        new URL(await form.getAttribute('action') ?? '', opened.url()).href !== work.submit) {
      throw new Ao3Error('The expected AO3 new-chapter form was not available. The reader made no submission.');
    }
    const save = form.locator('input[type="submit"][name="save_button"], button[type="submit"][name="save_button"]');
    const title = form.locator('input[name="chapter[title]"]');
    const positionInput = form.locator('input[name="chapter[position]"]');
    const content = form.locator('textarea[name="chapter[content]"]');
    if (await save.count() !== 1 || await title.count() !== 1 || await positionInput.count() !== 1 || await content.count() !== 1 ||
        !(await save.isVisible()) || !(await title.isVisible()) || !(await positionInput.isVisible()) || !(await content.isVisible())) {
      throw new Ao3Error('AO3 did not show the expected HTML editor and Save As Draft control. The reader made no submission.');
    }
    return { opened, save, title, positionInput, content, position };
  }

  return {
    async open() {
      if (!context) {
        context = await chromium.launchPersistentContext(dataDirectory, {
          channel: 'chrome', headless: false, chromiumSandbox: true, acceptDownloads: false, timeout,
        });
        context.on('close', () => { context = page = undefined; });
        page = context.pages()[0] ?? await context.newPage();
      } else if (!page || page.isClosed()) {
        page = await context.newPage();
      }
      await page.bringToFront();
      const response = page.url() === 'about:blank' ? await page.goto(signInUrl, { waitUntil: 'domcontentloaded', timeout }) : undefined;
      if (await hasChallenge(page, response)) throw challengeError();
    },
    close() { return context?.close(); },
    async check(work, chapter, allowEarlierSlot) {
      const { position } = await inspect(work, chapter, allowEarlierSlot);
      return { position };
    },
    async save(work, chapter, allowedEarlier, beforeSave) {
      const { opened, save, title, positionInput, content, position } = await inspect(work, chapter, allowedEarlier);
      const expected = { ...chapter, position };
      await title.fill(chapter.title, { timeout });
      await positionInput.fill(String(position), { timeout });
      await content.fill(chapter.html, { timeout });
      if (opened.url() !== work.form) throw new Ao3Error('The AO3 editor changed before submission. The reader made no submission.');

      let sent = false;
      const guard = async route => {
        const request = route.request();
        if (['GET', 'HEAD', 'OPTIONS'].includes(request.method())) return route.continue();
        if (sent || !isOnlyDraftSubmission({ url: request.url(), method: request.method(), contentType: request.headers()['content-type'],
          body: request.postData() }, work, expected)) return route.abort();
        sent = true;
        return route.continue();
      };
      await opened.route('**/*', guard);
      try {
        await beforeSave(position);
        await save.click({ timeout });
        await opened.waitForURL(url => url.origin === new URL(work.base).origin &&
          new RegExp(`^/works/${work.id}/chapters/[1-9]\\d*/preview/?$`).test(url.pathname), { timeout, waitUntil: 'domcontentloaded' });
        if (!sent) throw new Ao3Error('The draft submission could not be verified.');
        const preview = opened.url();
        await navigate(work.manage);
        return verifiedDraft(work, expected, preview, chapterRows(await opened.content()));
      } finally {
        await opened.unroute('**/*', guard);
      }
    },
  };
}
