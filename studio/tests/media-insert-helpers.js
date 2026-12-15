import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';

const seed = new URL('../../examples/game/spark.taasbundle', import.meta.url);
const WAV_SAMPLES = 8400;
const CLICK = 'taas_sprite_click';
const output = p => p.locator('#output-view .output-line');
const tab = p => p.locator('#sidebar-assets');
const modal = p => p.locator('.media-insert-popup');
const apply = p => p.locator('#media-insert-apply');
const owner = p => p.locator('#media-insert-owner');
const event = p => p.locator('#media-insert-event');
const stack = p => p.locator('#media-insert-script');
const use = (p, id) => p.locator('[data-media-use="' + id + '"]');

function clickHat(id, n, word, y) {
  return {
    id, type: CLICK, fields: { OWNER: String(n) }, x: 48 + (n - 1) * 285, y,
    inputs: { BODY: { block: {
      id: id + '_print', type: 'taas_print',
      inputs: { VAL: { shadow: { id: id + '_text', type: 'taas_text', fields: { TEXT: word } } } },
    } } },
  };
}

async function fixture() {
  const bundle = JSON.parse(await readFile(seed, 'utf8'));
  const [star] = bundle.workspace.scene.nodes;
  bundle.workspace.scene.nodes = [
    { ...star, name: undefined, id: 1, x: 110 },
    { ...star, name: undefined, id: 2, x: 310 },
  ];
  bundle.workspace.blocks.blocks = [
    clickHat('left_click', 1, 'левая', 40), clickHat('right_click', 2, 'правая', 40),
  ];
  return bundle;
}

async function load(p, name, bundle) {
  const buffer = Buffer.isBuffer(bundle) ? bundle : Buffer.from(JSON.stringify(bundle));
  await p.locator('#project-file').setInputFiles({
    name: name + '.taasbundle', mimeType: 'application/json', buffer,
  });
  await p.waitForFunction(title => document.getElementById('project-name').textContent.trim() === title, name);
}

async function save(p) {
  await p.locator('#btn-file').click();
  const [file] = await Promise.all([p.waitForEvent('download'), p.locator('#btn-save-project').click()]);
  return readFile(await file.path());
}

async function ready(p, text) {
  await p.waitForFunction(text =>
    document.querySelector('#code-view').textContent.includes(text) &&
    document.querySelector('#diagnostics').getAttribute('aria-busy') === 'false', text);
}

const snapshot = page => page.evaluate(() => {
  const w = Blockly.getMainWorkspace();
  return {
    state: Blockly.serialization.workspaces.save(w),
    draft: localStorage.getItem('taas.studio.draft.v1'),
    undo: w.getUndoStack().map(e => e.toJson()),
    redo: w.getRedoStack().map(e => e.toJson()),
  };
});

const sounds = p => p.evaluate(() => window.starts.filter(n => n === 8400).length);
const links = p => p.evaluate(() => {
  const w = Blockly.getMainWorkspace();
  return w.getBlocksByType('taas_game_sound', false).map(b =>
    [b.getFieldValue('SOUND'), b.getRootBlock().id, b.getRootBlock().getFieldValue('OWNER')]);
});

async function playTwoStars(page, { touch = false } = {}) {
  const before = await sounds(page);
  await page.locator('#btn-run').click();
  await page.waitForFunction(() => document.activeElement?.id === 'stage-canvas' &&
    taasStage().objects.some(o => o.id === 1) && taasStage().objects.some(o => o.id === 2));
  assert.equal(await sounds(page), before, 'Run starts no WAV');
  // Sites that have touch may scroll the inspector into view while opening.
  const canvas = page.locator('#stage-canvas');
  for (const [x, words] of [[110, ['левая']], [310, ['левая', 'правая']]]) {
    await canvas.scrollIntoViewIfNeeded();
    const box = await canvas.boundingBox();
    const px = box.x + box.width * (x / 420), py = box.y + box.height * .5;
    if (touch) await page.touchscreen.tap(px, py);
    else await page.mouse.click(px, py);
    await output(page).getByText(words.at(-1), { exact: true }).waitFor({ state: 'attached' });
    assert.deepEqual(await output(page).allTextContents(), words);
    assert.equal(await sounds(page), before + words.length - 1, 'only right star starts the actual AudioBuffer');
  }
  await page.locator('#btn-stop').click();
}

async function undo(page) {
  await page.keyboard.press('Control+z');
}
async function redo(page) {
  await page.locator('#btn-edit').click();
  await page.locator('#edit-list [data-edit=redo]').click();
}

export async function verifyMediaInsertion(browser, url) {
  const errors = [];
  async function fresh(mobile = false, ru = true) {
    const p = await browser.newPage({
      viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 880 },
      hasTouch: mobile, isMobile: mobile, reducedMotion: mobile ? 'reduce' : 'no-preference', serviceWorkers: 'block',
    });
    p.setDefaultTimeout(7500);
    p.on('pageerror', error => errors.push(error.message));
    await p.addInitScript(() => {
      const proto = AudioBufferSourceNode.prototype, start = proto.start;
      window.starts = [];
      proto.start = function (...args) {
        const result = start.apply(this, args);
        window.starts.push(this.buffer?.length);
        return result;
      };
    });
    await p.goto(url);
    await ready(p, 'түргэн = 170');
    if (ru && (await p.locator('html').getAttribute('lang')) !== 'ru') await p.locator('#btn-lang').click();
    return p;
  }
  const input = await fixture();
  const wav = input.manifest.media.find(x => x.id.startsWith('wav_')).id;
  const anim = input.manifest.media.find(x => x.id.startsWith('anim_')).id;
  const marks = 'о.тыас("' + wav + '")';
  const page = await fresh();
  await load(page, 'Две Искорки', input);
  await ready(page, 'правая');
  await page.locator('[data-tree-owner="1"]').click();
  await tab(page).click();
  await use(page, wav).waitFor();
  assert.equal(await use(page, wav).textContent(), 'Вставить в скрипт…');
  const before = await snapshot(page);

  await use(page, wav).click();
  assert.equal(await modal(page).getAttribute('aria-modal'), 'true');
  assert.deepEqual(await owner(page).locator('option').allTextContents(), ['№ 1 · Искорка', '№ 2 · Искорка']);
  assert.ok(await modal(page).locator('.media-insert-portrait canvas').isVisible());
  assert.equal(await owner(page).inputValue(), '1', 'current tree selection is the default');
  assert.equal(await owner(page).evaluate(n => document.activeElement === n), true);
  await page.keyboard.press('ArrowDown');
  assert.equal(await owner(page).inputValue(), '2');
  await page.keyboard.press('Tab');
  assert.equal(await event(page).inputValue(), 'click');
  assert.equal(await event(page).evaluate(n => document.activeElement === n), true);
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  assert.equal(await apply(page).evaluate(n => document.activeElement === n), true);
  await page.keyboard.press('Tab');
  assert.equal(await owner(page).evaluate(n => document.activeElement === n), true, 'Tab wraps inside the dialog');
  await page.keyboard.press('Escape');
  await modal(page).waitFor({state: 'hidden'});
  await page.waitForFunction(() => document.activeElement?.hasAttribute('data-media-use'));
  assert.deepEqual(await snapshot(page), before, 'Escape leaves Blockly, draft, Undo and Redo unchanged');
  assert.equal(await sounds(page), 0);
  // Preview is a separate action and does not create even a loose block.
  await page.locator('[data-media-preview="' + wav + '"]').click();
  await page.waitForFunction(n => window.starts.includes(n), WAV_SAMPLES);
  assert.deepEqual(await snapshot(page), before);

  await use(page, wav).click();
  await owner(page).selectOption('2');
  assert.equal(await stack(page).isHidden(), true, 'one exact match needs no extra selector');
  assert.match(await modal(page).locator('[role=status]').textContent(), /правая/);
  if (process.env.TAAS_MEDIA_INSERT_SHOTS) {
    await page.screenshot({path: process.env.TAAS_MEDIA_INSERT_SHOTS + '/media-route.png', animations: 'disabled'});
  }
  await apply(page).focus();
  await page.keyboard.press('Enter');
  await ready(page, marks);
  assert.deepEqual(await links(page), [[wav, 'right_click', '2']]);
  assert.match(await page.locator('#code-view').textContent(), /о\.баттаа\(2,/);
  await page.waitForFunction(() => Blockly.common.getSelected()?.type === 'taas_game_sound' &&
    document.querySelector('[data-tree-owner="2"]')?.getAttribute('aria-pressed') === 'true');
  assert.equal(await page.locator('[data-tree-block=right_click]').getAttribute('aria-current'), 'true');
  if (process.env.TAAS_MEDIA_INSERT_SHOTS) {
    await page.screenshot({path: process.env.TAAS_MEDIA_INSERT_SHOTS + '/media-route-inserted.png', animations: 'disabled'});
  }
  await undo(page);
  await page.waitForFunction(() => !document.getElementById('code-view').textContent.includes('о.тыас('));
  assert.deepEqual((await snapshot(page)).state, before.state, 'one Ctrl+Z only removes the statement');
  await redo(page);
  await ready(page, marks);
  assert.deepEqual(await links(page), [[wav, 'right_click', '2']]);
  const downloaded = await save(page);
  assert.deepEqual(JSON.parse(downloaded).manifest, input.manifest);
  await playTwoStars(page);
  await page.close();

  const mobile = await fresh(true, false);
  await load(mobile, 'Две Искорки', downloaded);
  await ready(mobile, marks);
  assert.deepEqual(await links(mobile), [[wav, 'right_click', '2']]);
  await playTwoStars(mobile, { touch: true });
  await tab(mobile).tap();
  const preAnimation = (await snapshot(mobile)).state;
  await use(mobile, anim).tap();
  assert.equal(await event(mobile).locator('option').first().textContent(), 'Баттаатахха');
  assert.equal(await event(mobile).locator('option').last().textContent(), 'Саҕаланнаҕына');
  assert.equal(await apply(mobile).textContent(), 'Ук');
  await event(mobile).selectOption('start');
  assert.equal(await modal(mobile).locator('[role=status]').textContent(), 'Новый скрипт');
  assert.ok(await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  if (process.env.TAAS_MEDIA_INSERT_SHOTS) {
    await mobile.screenshot({path: process.env.TAAS_MEDIA_INSERT_SHOTS + '/media-route-390.png', animations: 'disabled'});
  }
  await modal(mobile).locator('[data-popup-action=cancel]').tap();
  await modal(mobile).waitFor({state: 'hidden'});
  assert.deepEqual((await snapshot(mobile)).state, preAnimation);

  await use(mobile, anim).tap();
  await owner(mobile).selectOption('1');
  await event(mobile).selectOption('start');
  await apply(mobile).tap();
  await ready(mobile, 'о.анимация("' + anim + '")');
  const animSnapshot = () => mobile.evaluate(() => {
    const w = Blockly.getMainWorkspace(), hats = w.getBlocksByType('taas_sprite_start', false);
    return hats.map(h => [h.id, h.getFieldValue('OWNER'), h.getInputTargetBlock('BODY').getFieldValue('ANIMATION')]);
  });
  const newHat = await animSnapshot();
  assert.equal(newHat.length, 1);
  assert.deepEqual(newHat[0].slice(1), ['1', anim]);
  await undo(mobile);
  await mobile.waitForFunction(() => !document.getElementById('code-view').textContent.includes('о.анимация('));
  assert.deepEqual((await snapshot(mobile)).state, preAnimation, 'one Ctrl+Z also removes the new hat');
  await redo(mobile);
  await ready(mobile, 'о.анимация("' + anim + '")');
  assert.deepEqual(await animSnapshot(), newHat);
  await mobile.close();

  const ambiguous = await fresh();
  input.workspace.blocks.blocks.push(clickHat('alternate', 2, 'запасная', 271));
  await load(ambiguous, 'Два скрипта', input);
  await ready(ambiguous, 'запасная');
  await tab(ambiguous).click();
  await use(ambiguous, wav).click();
  await owner(ambiguous).selectOption('2');
  assert.equal(await stack(ambiguous).isVisible(), true);
  assert.equal(await apply(ambiguous).isDisabled(), true);
  assert.equal(await stack(ambiguous).inputValue(), '');
  assert.deepEqual(await stack(ambiguous).locator('option').evaluateAll(nodes => nodes.map(n => n.value)),
    ['', 'hat:right_click', 'hat:alternate']);
  assert.match(await stack(ambiguous).locator('option').nth(1).textContent(), /правая/);
  assert.match(await stack(ambiguous).locator('option').nth(2).textContent(), /запасная/);
  await stack(ambiguous).selectOption('hat:alternate');
  await apply(ambiguous).click();
  await ready(ambiguous, marks);
  assert.deepEqual(await links(ambiguous), [[wav, 'alternate', '2']]);

  await tab(ambiguous).click();
  await use(ambiguous, anim).click();
  await owner(ambiguous).selectOption('2');
  await event(ambiguous).selectOption('start');
  // A queued scene edit/reload may land behind an open, inert dialog.
  await ambiguous.evaluate(async () => {
    const { sceneOf, setScene } = await import('./src/game/scene-store.js');
    const { removeNode } = await import('./src/game/scene.js');
    const ws = Blockly.getMainWorkspace();
    setScene(Blockly, ws, removeNode(sceneOf(ws), 2));
  });
  await ambiguous.waitForFunction(() => !document.getElementById('code-view').textContent.includes('запасная') &&
    Blockly.getMainWorkspace().getUndoStack().at(-1)?.type === 'taas_scene');
  const afterRemoval = await snapshot(ambiguous);
  await apply(ambiguous).click();
  assert.match(await modal(ambiguous).locator('[role=alert]').textContent(), /изменились/);
  assert.deepEqual(await snapshot(ambiguous), afterRemoval, 'outdated destination cannot attach to another actor');
  await ambiguous.keyboard.press('Escape');
  await ambiguous.close();
  assert.deepEqual(errors, []);

  if (process.env.TAAS_MEDIA_INSERT_SHOTS) {
    await writeFile(process.env.TAAS_MEDIA_INSERT_SHOTS + '/Two-sparks.taasbundle', downloaded);
  }
}
