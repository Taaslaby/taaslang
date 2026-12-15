import assert from 'node:assert/strict';
import { chooseExample } from './menu-helpers.js';
import { readFile } from 'node:fs/promises';

// Purple and turquoise RGB cells. The invalid payload has a good container
// CRC but genuinely undecodable image data, not just the wrong extension.
const data = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAD0lEQVR4nGPo5N6S/uEeAAo3A35TG3N4AAAAAElFTkSuQmCC';
const broken = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAFElEQVRub3QgYSBjb21wcmVzc2VkIFBOR7rpBu8AAAAASUVORK5CYII=';
const picture = { name: 'Үтүө күн.png', mimeType: 'image/png', buffer: Buffer.from(data, 'base64') };
const project = buffer => ({ name: 'scene.taasbundle', mimeType: 'application/json', buffer });
const fields = page => page.locator('#asset-select');
const code = page => page.locator('#code-view').textContent();
const run = page => page.locator('#btn-run').click();
const click = (page, id) => page.locator('#btn-' + id).click();
const snapshot = page => page.evaluate(() => ({
  blocks: Blockly.serialization.workspaces.save(Blockly.getMainWorkspace()),
  draft: localStorage.getItem('taas.studio.draft.v1'),
  asset: document.querySelector('#asset-select').value,
  text: document.querySelector('#code-view').textContent,
}));
const ready = (page, text) => page.waitForFunction(text =>
  document.querySelector('#code-view').textContent.includes(text) &&
  document.querySelector('#diagnostics').getAttribute('aria-busy') === 'false', text);

async function pixels(page) {
  const values = await page.locator('#stage-canvas').evaluate(canvas => {
    const ctx = canvas.getContext('2d');
    // Off the HUD and away from the antialiased edge of the fifth coin (390, 95).
    return [0.1, 0.8].map(x => Array.from(ctx.getImageData(x * canvas.width, canvas.height * 0.25, 1, 1).data));
  });
  assert.deepEqual(values, [[137, 11, 180, 255], [103, 240, 222, 255]]);
}

async function save(page) {
  const download = page.waitForEvent('download');
  await page.locator('#btn-file').click();
  await click(page, 'save-project');
  return readFile(await (await download).path());
}

export async function verifyAssets(browser, url, native = false) {
  const errors = [], sent = [];
  async function fresh() {
    // browser.newPage makes a new context: neither old image cache nor draft.
    const page = await browser.newPage({ viewport: { width: 1440, height: 940 }, serviceWorkers: 'block' });
    page.setDefaultTimeout(7500);
    page.on('pageerror', e => errors.push(e.message));
    await page.route('http*/**', route => {
      const request = route.request();
      const target = new URL(request.url());
      if (target.origin !== url || (target.pathname.startsWith('/api') && !native)) {
        errors.push(request.url());
        return route.abort();
      }
      if (request.method() === 'POST') sent.push(request.postData() ?? '');
      return route.continue();
    });
    await page.goto(url);
    await ready(page, 'түргэн = 170');
    assert.equal((await snapshot(page)).draft, null);
    return page;
  }

  const page = await fresh();
  const input = page.locator('#asset-file');
  await input.setInputFiles(picture);
  await fields(page).waitFor();
  const id = await fields(page).inputValue();
  assert.match(id, /^png_[0-9a-f]{16}$/);
  assert.equal(await fields(page).locator('option').textContent(), 'Үтүө күн');
  await click(page, 'asset-apply');
  await ready(page, id);
  const gameSource = await code(page);
  assert.ok(gameSource.includes('о.фон("' + id + '")'));
  await pixels(page);
  await run(page);
  await page.waitForFunction(() => document.activeElement?.id === 'stage-canvas');
  assert.equal(await page.evaluate(() => taasStage().objects.filter(o => o.tags?.includes('монета')).length), 5);
  await pixels(page);
  await click(page, 'stop');
  const gameFile = await save(page);
  assert.equal(JSON.parse(gameFile).manifest.assets[0].data, data);
  await page.reload();
  await ready(page, 'түргэн = 170');
  await click(page, 'continue');
  await ready(page, id);
  assert.equal(await code(page), gameSource);
  assert.equal(await fields(page).inputValue(), id);
  await pixels(page);

  await chooseExample(page, 'story');
  await ready(page, 'к.талыы');
  assert.equal(await fields(page).inputValue(), id);
  await click(page, 'asset-apply');
  await ready(page, id);
  const storySource = await code(page);
  assert.ok(storySource.includes('к.сир("' + id + '")'));
  const storyFile = await save(page);
  const saved = JSON.parse(storyFile);
  assert.equal(saved.manifest.version, 2);
  assert.deepEqual(saved.manifest.assets, JSON.parse(gameFile).manifest.assets);
  await run(page);
  await page.locator('[data-story-action="1"]').waitFor();
  await pixels(page);
  const previous = await snapshot(page);
  let count = 0;
  async function reject(control, file) {
    await control.setInputFiles(file);
    await page.locator('#output-view .output-err').nth(count++).waitFor();
    assert.deepEqual(await snapshot(page), previous);
    assert.ok(await page.locator('[data-story-action="1"]').isEnabled());
    await pixels(page);
  }
  for (const buffer of [Buffer.from('not PNG'), Buffer.alloc(1024 * 1024 + 1), Buffer.from(broken, 'base64')]) {
    await reject(input, { ...picture, buffer });
  }
  for (const change of [
    f => { f.manifest.assets[0].data = broken; },
    f => { f.manifest.assets[0].data = 'http://example.invalid/x.png'; },
    f => { f.manifest.assets[0].name = '../x.png'; },
    f => { f.manifest.assets[0].id = 'png_0000000000000000'; },
    f => { f.manifest.version = 3; },
  ]) {
    const bad = structuredClone(saved);
    change(bad);
    await reject(page.locator('#project-file'), project(Buffer.from(JSON.stringify(bad))));
  }
  await page.locator('[data-story-action="1"]').click();
  await page.locator('#story-end').waitFor();
  await page.close();

  for (const [file, text, story] of [[gameFile, gameSource, false], [storyFile, storySource, true]]) {
    const reopened = await fresh();
    await reopened.locator('#project-file').setInputFiles(project(file));
    await ready(reopened, id);
    assert.equal(await code(reopened), text);
    assert.equal(await fields(reopened).inputValue(), id);
    assert.ok(await reopened.locator('#btn-stop').isDisabled());
    await pixels(reopened);
    assert.deepEqual(JSON.parse(await save(reopened)), JSON.parse(file));
    await run(reopened);
    if (story) await reopened.locator('[data-story-action="2"]').waitFor();
    else await reopened.waitForFunction(() => document.activeElement?.id === 'stage-canvas');
    await pixels(reopened);
    await click(reopened, 'stop');
    await chooseExample(reopened, 'empty');
    assert.ok(await fields(reopened).isHidden());
    assert.equal(JSON.parse(await save(reopened)).manifest.version, 1);
    await reopened.close();
  }
  assert.deepEqual(errors, []);
  assert.ok(!sent.some(body => body.includes(data) || body.includes('Үтүө күн')));
}
