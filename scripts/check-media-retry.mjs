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
  const panels = new Map([
    ['Routes', 'TracksPanel'],
    ['Timeline', 'JourneyPanel'],
    ['Style', 'AnnotationsPanel'],
    ['Map', 'SettingsPanel'],
    ['Media', 'PicturesPanel'],
    ['Generate', 'ExportPanel'],
  ]);
  const downloads = new Map([...panels.values()].map(entry => [entry, []]));
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin || route.request().method() !== 'GET') return route.abort();
    const entry = url.pathname.match(/^\/assets\/(\w+Panel)-[\w-]+\.js$/)?.[1];
    const requests = downloads.get(entry);
    if (requests) {
      requests.push(url);
      if (requests.length <= 2) return route.abort('connectionreset');
    }
    const asset = new URL(url.pathname === '/' ? 'index.html' : url.pathname.slice(1), dist);
    if (!asset.href.startsWith(dist.href)) return route.abort();
    return route.fulfill({ path: asset.pathname }).catch(() => route.abort());
  });
  await page.goto(origin + '/?probe=1', { waitUntil: 'domcontentloaded' });
  const tab = name => page.locator('nav, [role=group]').getByRole('button', { name, exact: true }).filter({ visible: true }).first();
  const panelError = page.getByRole('alert').filter({ hasText: 'This panel could not be loaded' });
  const retry = panelError.getByRole('button', { name: 'Try again', exact: true });
  async function recover(name) {
    const requests = downloads.get(panels.get(name));
    for (const expected of [1, 2]) {
      await retry.waitFor();
      assert.equal(requests.length, expected, name + ' needs one new request per explicit retry');
      const previous = await retry.elementHandle();
      if (expected === 1) await retry.focus();
      assert.ok(await retry.evaluate(element => element === document.activeElement), name + ' lost Retry focus');
      await page.keyboard.press('Enter');
      await previous.waitForElementState('hidden');
    }
    await page.waitForFunction(() => {
      const area = document.querySelector('[aria-current=step]')?.closest('section')?.parentElement;
      return area && area.childElementCount > 1 && !area.querySelector('[role=status], [role=alert]');
    });
    assert.equal(requests.length, 3, name);
    assert.equal(new Set(requests.map(url => url.pathname)).size, 1, 'Keep the original build fingerprint');
    assert.equal(new Set(requests.map(url => url.href)).size, 3, name);
    const recovered = page.getByRole('group', { name, exact: true }).and(page.locator('[tabindex="-1"]'));
    assert.ok(await recovered.evaluate(element => element === document.activeElement), name + ' lost focus after recovery');
    await page.keyboard.press('Tab');
    assert.ok(await recovered.evaluate(element => element.contains(document.activeElement) && document.activeElement !== element),
      name + ' should lead to its controls on Tab');
  }

  // Routes mounts at startup, even when the mobile drawer starts closed.
  await page.waitForFunction(() => window.__trailreplay?.getState());
  await page.waitForFunction(() => document.querySelector('[data-sidebar-scroll] [role=alert]'));
  assert.equal(downloads.get('TracksPanel').length, 1, 'No automatic retry while the drawer is closed');
  if (!await page.evaluate(() => window.__trailreplay.getState().isSidebarOpen)) {
    await tab('Routes').dispatchEvent('click');
  }
  await recover('Routes');
  // WebGL is off in this fixture. Model the canvas layer and a marker at
  // z-index 100 over the real drawer. Make the marker hittable for this check
  // so we can inspect paint order, even under a map-unavailable overlay.
  const layout = await page.evaluate(() => {
    const main = document.querySelector('.app-container > main');
    const picker = document.querySelector('[data-sidebar-scroll] .tr-dropzone');
    const canvas = document.createElement('div');
    canvas.className = 'maplibregl-canvas-container';
    const marker = document.createElement('div');
    marker.style.cssText = 'position:absolute;inset:0;z-index:100';
    canvas.append(marker);
    document.querySelector('#map-capture-container').append(canvas);
    const overhang = document.createElement('div');
    overhang.style.cssText = 'position:absolute;left:100%;top:0;width:18px;height:1px';
    main.append(overhang);
    try {
      const box = picker.getBoundingClientRect();
      const layers = document.elementsFromPoint(box.x + box.width / 2, box.y + box.height / 2);
      main.scrollLeft = 18;
      return { picker: layers.indexOf(picker), marker: layers.indexOf(marker), shift: main.scrollLeft };
    } finally {
      main.scrollLeft = 0;
      overhang.remove();
      canvas.remove();
    }
  });
  assert.ok(layout.picker >= 0 && layout.marker > layout.picker, 'Marker must paint below the drawer ' + JSON.stringify(layout));
  assert.equal(layout.shift, 0, 'Mobile editor must stay aligned when an overlay extends past the edge');
  const gpx = '<gpx version="1.1" creator="Test"><trk><trkseg><trkpt lat="0" lon="0"/><trkpt lat="0" lon="0.01"/></trkseg></trk></gpx>';
  await page.locator('input[type=file][accept*=".gpx"]').last().setInputFiles({
    name: 'Test.gpx', mimeType: 'application/gpx+xml', buffer: Buffer.from(gpx),
  });
  await page.waitForFunction(() => window.__trailreplay?.getState().tracks.length === 1);
  // Map initialization intentionally cannot complete in this offline fixture.
  await page.evaluate(() => window.__trailreplay.getState().setFileImportStatus(null));
  await recover('Timeline');
  for (const name of ['Style', 'Map', 'Generate', 'Media']) {
    assert.equal(downloads.get(panels.get(name)).length, 0, name + ' must stay lazy');
    await tab(name).dispatchEvent('click');
    await recover(name);
  }
  const requests = downloads.get('PicturesPanel');
  await page.getByText('Videos', { exact: true }).first().waitFor();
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
  const warning = page.locator('[data-sonner-toast][data-type="warning"]').first();
  await warning.waitFor();
  await warning.evaluate(async element => {
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    await Promise.allSettled(element.getAnimations().map(animation => animation.finished));
  });
  const overlaps = await warning.evaluate(element => {
    const nav = document.querySelector('[role=group] > button[aria-label="Media"]').parentElement;
    return element.getBoundingClientRect().bottom > nav.getBoundingClientRect().top;
  });
  assert.equal(overlaps, false, 'The photo notice must clear mobile navigation');
  // Model the short exit phase. Sonner keeps a dismissed toast in the DOM
  // while sliding it down across the tabs, even with reduced motion.
  const dismissible = await warning.evaluate(element => {
    const leaving = element.cloneNode(true);
    leaving.dataset.removed = 'true';
    element.after(leaving);
    try {
      return getComputedStyle(element).pointerEvents !== 'none'
        && getComputedStyle(leaving).pointerEvents === 'none';
    } finally {
      leaving.remove();
    }
  });
  assert.ok(dismissible, 'Only active notices may intercept taps');
  const photo = page.getByRole('checkbox', { name: 'Select Test.png' });
  if (!await photo.isChecked()) {
    await photo.focus();
    await page.keyboard.press('Space');
  }
  await page.getByRole('button', { name: 'Place on map', exact: true }).focus();
  await page.keyboard.press('Enter');
  const cancel = page.getByRole('button', { name: 'Cancel map placement' });
  await cancel.waitFor();
  await page.waitForFunction(() => !window.__trailreplay.getState().isSidebarOpen);
  const placement = await cancel.evaluate(element => ({
    focused: document.activeElement === element,
    // The map's zoom buttons occupy 40 px with a 10 px outer inset.
    clearsZoom: element.closest('section').getBoundingClientRect().right <= innerWidth - 50,
  }));
  assert.ok(placement.focused && placement.clearsZoom, 'Map placement must keep focus and clear zoom buttons');
  const stats = await page.locator('[data-stats-scale-wrapper]').evaluate(element => ({
    card: getComputedStyle(element).pointerEvents,
    margin: getComputedStyle(element.parentElement).pointerEvents,
  }));
  assert.deepEqual(stats, { card: 'auto', margin: 'none' }, 'Only the visible stats card may intercept the map');
  await page.keyboard.press('Enter');
  assert.ok(await photo.isChecked(), 'Cancel must preserve the selection');
  assert.equal(requests.length, 3, 'Adding an image must not reopen the panel');
  assert.equal(await page.evaluate(() => window.__trailreplay.getState().tracks.length), 1);
  for (const [entry, urls] of downloads) assert.equal(urls.length, 3, entry);
  console.log('All six panel modules recovered after two dropped requests each. Media kept the route, reopened without refetching and accepted one PNG.');
} finally {
  await browser.close();
}
