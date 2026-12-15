import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { PNG_GREEN, PNG_AMBER, wavFixture } from './media-fixture.js';

const media = p => p.locator('#asset-media-list li');
const assets = p => p.locator('#sidebar-assets');
const canvas = p => p.locator('#media-animation-preview');
const dialog = p => p.locator('.media-animation-popup');
const ready = (p, needle) => p.waitForFunction(text =>
  document.querySelector('#code-view').textContent.includes(text) &&
  document.querySelector('#diagnostics').getAttribute('aria-busy') === 'false', needle);

const file = (name, buffer, mimeType = 'application/json') => ({name, buffer, mimeType});
const sound = (data = wavFixture({ count: 16000 })) => file('Сигнал.wav', data, 'audio/wav');
const png = (name, data) => file(name + '.png', Buffer.from(data, 'base64'), 'image/png');
const save = async p => {
  const download = p.waitForEvent('download');
  await p.locator('#btn-file').click();
  await p.locator('#btn-save-project').click();
  return readFile(await (await download).path());
};

export async function verifyMedia(browser, url, { game = true } = {}) {
  const errors = [];
  async function fresh(width = 1280) {
    const page = await browser.newPage({ viewport: { width, height: 900 }, serviceWorkers: 'block' });
    page.setDefaultTimeout(7500);
    page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(() => {
      // Observe actual browser AudioBufferSourceNodes without replacing Web Audio.
      const source = globalThis.AudioBufferSourceNode?.prototype;
      window.taasMediaAudioTrace = [];
      for (const action of ['start', 'stop']) {
        const original = source[action];
        source[action] = function (...args) {
          window.taasMediaAudioTrace.push({ action, samples: this.buffer?.length });
          return original.apply(this, args);
        };
      }
    });
    await page.goto(url);
    await ready(page, 'түргэн = 170');
    return page;
  }
  const page = await fresh();
  await page.locator('#btn-lang').click();
  await assets(page).click();
  assert.ok(await page.locator('#media-add-animation').isDisabled());
  await page.locator('#media-wav-file').setInputFiles(sound());
  const wavRow = media(page).filter({ hasText: 'Сигнал' });
  await wavRow.waitFor();
  const wav = await wavRow.getAttribute('data-media-id');
  assert.match(wav, /^wav_[0-9a-f]{16}$/);
  await page.locator('#media-wav-file').setInputFiles(sound());
  await page.locator('#media-import-wav:enabled').waitFor();
  assert.equal(await media(page).count(), 1);
  const audition = wavRow.locator('[data-media-preview]');
  await audition.click();
  await page.waitForFunction(() => taasMediaAudioTrace.some(x => x.action === 'start' && x.samples === 16000));
  await audition.click();
  await page.waitForFunction(() => taasMediaAudioTrace.some(x => x.action === 'stop' && x.samples === 16000));

  await page.locator('#media-wav-file').setInputFiles(sound(wavFixture({ encoding: 3 })));
  await page.locator('#output-view .output-err').first().waitFor();
  assert.equal(await media(page).count(), 1);
  if (await page.locator('#dock-close').isVisible()) await page.locator('#dock-close').click();

  const image = page.locator('#asset-file');
  await image.setInputFiles(png('Зелёный', PNG_GREEN));
  await page.locator('#asset-shelf-list li').filter({ hasText: 'Зелёный' }).waitFor();
  await image.setInputFiles(png('Янтарный', PNG_AMBER));
  await page.locator('#asset-shelf-list li').filter({ hasText: 'Янтарный' }).waitFor();
  const [green, amber] = await page.locator('#asset-select option').evaluateAll(nodes => nodes.map(n => n.value));
  assert.ok(green && amber && green !== amber);
  await page.locator('#media-add-animation').click();
  await dialog(page).waitFor();
  await dialog(page).locator('input[type="text"]').fill('Мигание');
  await page.locator('#media-animation-add-frame').click();
  const rows = dialog(page).locator('[data-media-frame-index]');
  await rows.nth(1).locator('select').selectOption(amber);
  await rows.nth(0).locator('input').fill('120');
  await rows.nth(1).locator('input').fill('320');
  await rows.nth(1).locator('[data-media-frame-up]').click();
  assert.equal(await rows.nth(0).locator('select').inputValue(), amber);
  await dialog(page).locator('input[type="checkbox"]').uncheck();
  await page.locator('#media-animation-play').click();
  await page.waitForFunction(() => document.getElementById('media-animation-preview').dataset.animationFrame === '1');
  assert.equal(await canvas(page).evaluate(node => node.getContext('2d').getImageData(48, 48, 1, 1).data[3]), 255);
  if (process.env.TAAS_MEDIA_SHOTS) {
    await page.screenshot({path: process.env.TAAS_MEDIA_SHOTS + '/animation-editor.png'});
  }
  await page.locator('#media-animation-save').click();
  const animationRow = media(page).filter({ hasText: 'Мигание' });
  await animationRow.waitFor();
  const animation = await animationRow.getAttribute('data-media-id');
  assert.match(await page.locator('#asset-shelf-list li').first().textContent(), /Анимация: Мигание/);
  assert.match(animation, /^anim_[0-9a-f]{16}$/);
  if (game) {
    async function insertOnStart(row) {
      await row.locator('[data-media-use]').click();
      await page.locator('#media-insert-event').selectOption('start');
      assert.equal(await page.locator('#media-insert-owner').inputValue(), '1');
      await page.locator('#media-insert-apply').click();
    }
    await insertOnStart(wavRow);
    await ready(page, 'о.тыас("' + wav + '")');
    await assets(page).click();
    await insertOnStart(animationRow);
    await ready(page, 'о.анимация("' + animation + '")');
    await ready(page, 'о.тыас("' + wav + '")');
    // Editing an already wired clip must refresh both code and the visible
    // field. No synthetic Blockly change: Undo should still remove insertion.
    await assets(page).click();
    await animationRow.locator('[data-media-edit]').click();
    await dialog(page).locator('input[type="text"]').fill('Мигание 2');
    await dialog(page).locator('input[type=number]').first().fill('321');
    await page.locator('#media-animation-save').click();
    await ready(page, '321, 0)');
    assert.equal(await page.evaluate(() => Blockly.getMainWorkspace()
      .getBlocksByType('taas_sprite_animation', false)[0].getField('ANIMATION').getText()), 'Мигание 2');
    await animationRow.locator('[data-media-edit]').click();
    await dialog(page).locator('input[type="text"]').fill('Мигание');
    await dialog(page).locator('input[type=number]').first().fill('320');
    await page.locator('#media-animation-save').click();
    await ready(page, '320, 0)');
    await page.evaluate(() => Blockly.getMainWorkspace().undo(false));
    await page.waitForFunction(() => !document.querySelector('#code-view').textContent.includes('о.анимация('));
    await ready(page, 'о.тыас("' + wav + '")');
    await page.evaluate(() => Blockly.getMainWorkspace().undo(true));
    await ready(page, 'о.анимация("' + animation + '")');
    const plays = await page.evaluate(() => taasMediaAudioTrace.filter(x => x.action === 'start').length);
    await page.locator('#btn-run').click();
    await page.waitForFunction(asset => taasStage().objects.find(o => o.id === 1)?.costume === asset, amber);
    await page.waitForFunction(asset => taasStage().objects.find(o => o.id === 1)?.costume === asset, green);
    await page.waitForFunction(before => taasMediaAudioTrace.filter(x =>
      x.action === 'start' && x.samples === 16000).length > before, plays);
    await page.locator('#btn-stop').click();
  }
  const body = await save(page);
  const project = JSON.parse(body);
  if (game && process.env.TAAS_MEDIA_SHOTS) {
    const dir = process.env.TAAS_MEDIA_SHOTS;
    await writeFile(dir + '/Signal-animation.taasbundle', body);
    await writeFile(dir + '/Signal-animation.taas', await page.locator('#code-view').textContent());
    await assets(page).click();
    await animationRow.scrollIntoViewIfNeeded();
    await page.mouse.move(1, 1);
    await page.screenshot({path: dir + '/Media-library.png', animations: 'disabled'});
  }
  assert.equal(project.manifest.version, 3);
  assert.deepEqual(project.manifest.media.find(x => x.id === animation), {
    id: animation, name: 'Мигание', frames: [{ asset: amber, ms: 320 }, { asset: green, ms: 120 }], loop: false,
  });
  assert.equal(project.manifest.media.find(x => x.id === wav).data, wavFixture({ count: 16000 }).toString('base64'));

  const reopened = await fresh(390);
  await reopened.locator('#project-file').setInputFiles(file('Мигание.taasbundle', body));
  await reopened.waitForFunction(() => document.getElementById('project-name').textContent.includes('Мигание'));
  if (game) await ready(reopened, 'о.анимация("' + animation + '")');
  if (game) {
    await reopened.locator('#btn-debug').click();
    const at = index => reopened.waitForFunction(i => {
      const d = document.getElementById('debug-panel').dataset;
      return d.frame === String(i) && d.paused === 'true' && d.pending === 'false';
    }, index);
    await at(0);
    const costume = () => reopened.evaluate(() => taasStage().objects.find(o => o.id === 1).costume);
    assert.equal(await costume(), amber);
    assert.equal(await reopened.evaluate(() => taasMediaAudioTrace.some(x =>
      x.action === 'start' && x.samples === 16000)), true);
    for (let n = 1; n <= 8; n++) {
      await reopened.locator('#debug-step').click();
      await at(n);
      assert.equal(await costume(), n === 8 ? green : amber);
    }
    await reopened.locator('#btn-stop').click();
    assert.notEqual(await costume(), green);
    const stops = await reopened.evaluate(() => taasMediaAudioTrace.filter(x => x.action === 'stop').length);
    await reopened.locator('#btn-run').click();
    await reopened.waitForFunction(asset => taasStage().objects.find(o => o.id === 1)?.costume === asset, amber);
    await reopened.locator('#btn-stop').click();
    await reopened.waitForFunction(before =>
      taasMediaAudioTrace.filter(x => x.action === 'stop').length > before, stops);
  }
  await assets(reopened).click();
  const reopenedRow = media(reopened).filter({ hasText: 'Мигание' });
  await reopenedRow.waitFor();
  assert.equal(await media(reopened).count(), 2);
  assert.equal(await reopenedRow.getAttribute('data-media-id'), animation);
  assert.ok(await reopened.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await reopenedRow.locator('[data-media-edit]').click();
  await dialog(reopened).waitFor();
  assert.equal(await dialog(reopened).locator('select').first().inputValue(), amber);
  assert.equal(await dialog(reopened).locator('input[type=number]').nth(1).inputValue(), '120');
  await reopened.keyboard.press('Escape');
  await dialog(reopened).waitFor({ state: 'hidden' });
  const clean = JSON.parse((await save(reopened)).toString());
  assert.deepEqual(clean.manifest.media, project.manifest.media);

  const corrupt = structuredClone(project);
  corrupt.manifest.assets = corrupt.manifest.assets.filter(record => record.id !== amber);
  await reopened.locator('#project-file').setInputFiles(file('Битая.taasbundle', Buffer.from(JSON.stringify(corrupt))));
  await reopened.locator('#output-view .output-err').first().waitFor();
  assert.equal(await media(reopened).count(), 2);
  assert.deepEqual(JSON.parse((await save(reopened)).toString()).manifest.media, project.manifest.media);

  if (game) {
    const missing = structuredClone(project);
    missing.manifest.media = missing.manifest.media.filter(entry => entry.id !== wav);
    if (await reopened.locator('#dock-close').isVisible()) await reopened.locator('#dock-close').click();
    await reopened.locator('#project-file').setInputFiles(file('Нет звука.taasbundle', Buffer.from(JSON.stringify(missing))));
    await reopened.locator('#output-view .output-err').filter({ hasText: 'тыаһа эбэтэр анимацията' }).first().waitFor();
    assert.equal(await media(reopened).count(), 2);
    assert.deepEqual(JSON.parse((await save(reopened)).toString()).manifest.media, project.manifest.media);
  }
  await page.close();
  await reopened.close();
  assert.deepEqual(errors, []);
}
