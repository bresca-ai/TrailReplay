/** Offline production-build smoke test. Run after building app/dist, with Playwright installed. */
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const dist = new URL('../app/dist/', import.meta.url);
const origin = 'https://trailreplay.invalid';
const browser = await chromium.launch();
try {
  const page = await browser.newPage({
    locale: 'en-US', viewport: { width: 390, height: 844 }, serviceWorkers: 'block',
  });
  page.setDefaultTimeout(7500);
  // No map provider, telemetry, user file or network required.
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (kind, ...args) {
      return kind.includes('webgl') ? null : original.call(this, kind, ...args);
    };
  });
  const requests = [];
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin || route.request().method() !== 'GET') return route.abort();
    if (/^\/assets\/PicturesPanel-[\w-]+\.js$/.test(url.pathname)) {
      requests.push(url);
      if (requests.length <= 2) return route.abort('connectionreset');
    }
    const asset = new URL(url.pathname === '/' ? 'index.html' : url.pathname.slice(1), dist);
    if (!asset.href.startsWith(dist.href)) return route.abort();
    return route.fulfill({ path: asset.pathname }).catch(() => route.abort());
  });
  await page.goto(origin + '/?probe=1', { waitUntil: 'domcontentloaded' });
  const gpx = '<gpx version="1.1" creator="Test"><trk><trkseg><trkpt lat="0" lon="0"/><trkpt lat="0" lon="0.01"/></trkseg></trk></gpx>';
  await page.locator('input[type=file][accept*=".gpx"]').last().setInputFiles({
    name: 'Test.gpx', mimeType: 'application/gpx+xml', buffer: Buffer.from(gpx),
  });
  await page.waitForFunction(() => window.__trailreplay?.getState().tracks.length === 1);
  // Map initialization intentionally cannot complete in this offline fixture.
  await page.evaluate(() => window.__trailreplay.getState().setFileImportStatus(null));
  const tab = name => page.locator('nav, [role=group]').getByRole('button', { name, exact: true }).filter({ visible: true }).first();
  const panelError = page.getByRole('alert').filter({ hasText: 'This panel could not be loaded' });
  const retry = panelError.getByRole('button', { name: 'Try again', exact: true });
  assert.equal(requests.length, 0, 'Media must stay lazy');
  await tab('Media').dispatchEvent('click');
  for (const expected of [1, 2]) {
    await retry.waitFor();
    assert.equal(requests.length, expected, 'Each explicit retry must make a new request');
    const previous = await retry.elementHandle();
    if (expected === 1) await retry.focus();
    assert.ok(await retry.evaluate(element => element === document.activeElement), 'Retry should keep keyboard focus after another failed request');
    await page.keyboard.press('Enter');
    await previous.waitForElementState('hidden');
  }
  await page.getByText('Videos', { exact: true }).first().waitFor();
  assert.equal(requests.length, 3);
  assert.equal(new Set(requests.map(url => url.pathname)).size, 1, 'Keep the original build fingerprint');
  assert.equal(new Set(requests.map(url => url.href)).size, 3);
  await tab('Timeline').dispatchEvent('click');
  await page.waitForFunction(() => window.__trailreplay.getState().activePanel === 'journey');
  await tab('Media').dispatchEvent('click');
  await page.getByText('Videos', { exact: true }).first().waitFor();
  assert.equal(requests.length, 3, 'Reopening must reuse the recovered panel');
  // Exercise the real media picker and decoding path after recovery. No location
  // or capture time is attached, so the image must enter manual placement.
  const png = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 4;
    return canvas.toDataURL('image/png').split(',')[1];
  });
  await page.locator('.tr-dropzone input[type=file]').setInputFiles({
    name: 'Test.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64'),
  });
  await page.waitForFunction(() => window.__trailreplay.getState().pendingPicturePlacements.length === 1);
  assert.equal(requests.length, 3, 'Adding an image must not reopen the panel');
  assert.equal(await page.evaluate(() => window.__trailreplay.getState().tracks.length), 1);
  console.log('Media recovered after two dropped requests, kept the route, reopened without refetching and accepted one PNG.');
} finally {
  await browser.close();
}
