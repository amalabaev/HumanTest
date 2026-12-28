'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');

const [gallery, channel, ...extra] = process.argv.slice(2);
const site = 'https://amalabaev.github.io/HumanTest/';
if (!gallery || extra.length || ![undefined, 'chrome', 'msedge'].includes(channel)) {
  throw Error('node tools/showcase/verify-clips.cjs <gallery-directory|public-url> [chrome|msedge]');
}
const live = gallery === site;
const url = live ? site + 'videos/' : pathToFileURL(path.resolve(gallery, 'videos/index.html')).href;
const widths = [320, 375, 390, 414, 640, 768, 780, 781, 810, 1024, 1280];
const slugs = ['reduced', 'http500', 'enter'];

async function check(browser, lang) {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(url + '?lang=' + lang + '#http500');
  assert.equal(await page.locator('html').getAttribute('lang'), lang);
  assert.equal(await page.locator('video').count(), 3);
  assert.equal(
    await page.locator('meta[property="og:image"]').getAttribute('content'),
    site + 'videos/share.jpg',
  );
  const canPlay = await page
    .locator('video')
    .first()
    .evaluate((v) => v.canPlayType('video/mp4;codecs="avc1.42E01E"'));
  if (channel) assert(canPlay, 'Select a browser with H.264 support.');
  for (const width of widths) {
    await page.setViewportSize({ width, height: 835 });
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), lang + ' ' + width);
  }
  const reports = 'https://humantest-reports.amalabaev.chatgpt.site/?lang=' + lang + '&example=';
  const destinations = [reports + 'reduced', reports + 'error', '../?lang=' + lang + '#bibliotheque'];
  for (const [index, slug] of slugs.entries()) {
    const card = page.locator('#' + slug);
    const name = 'HumanTest-0' + (index + 1) + '-' + slug + '-' + lang;
    const media = new URL(name, url).href;
    const video = card.locator('video');
    assert.equal(await video.evaluate((v) => v.src), media + '.mp4');
    assert.equal(await video.evaluate((v) => v.poster), media + '.jpg');
    assert.equal(await card.locator('a[download]').evaluate((a) => a.href), media + '.mp4');
    assert.equal(
      await card
        .locator('.actions a')
        .first()
        .evaluate((a) => a.href),
      new URL(destinations[index], url).href,
    );
    await video.evaluate(async (v) => {
      const poster = new Image();
      poster.src = v.poster;
      await poster.decode();
      if (poster.width !== 720 || poster.height !== 1280) throw Error(v.poster);
    });
    if (canPlay) {
      await card.locator('button').click();
      await page.waitForFunction(
        (slug) => document.querySelector('#' + slug + ' video').currentTime > 0.08,
        slug,
      );
      assert.deepEqual(
        await video.evaluate((v) => [
          v.videoWidth,
          v.videoHeight,
          v.duration,
          [...document.querySelectorAll('video')].filter((u) => !u.paused).length,
        ]),
        [1080, 1920, 24, 1],
      );
    } else {
      // Chromium builds without proprietary codecs still check for missing media.
      if (live) {
        const response = await page.request.head(media + '.mp4');
        assert.equal(response.status(), 200);
        assert.match(response.headers()['content-type'], /^video\/mp4/);
      } else {
        assert(require('node:fs').statSync(new URL(media + '.mp4')).size > 0);
      }
    }
    await card.locator('summary').click();
    assert(await card.locator('details p').isVisible());
  }
  await page.locator('#language').click();
  assert.equal(await page.locator('html').getAttribute('lang'), lang === 'fr' ? 'en' : 'fr');
  assert.equal(new URL(page.url()).hash, '#http500');
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ lang, live, widths, clips: 3, playback: Boolean(canPlay) }));
  await page.close();
}

async function verify() {
  const browser = await chromium.launch({ channel });
  try {
    for (const lang of ['fr', 'en']) await check(browser, lang);
  } finally {
    await browser.close();
  }
}
verify().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
