import assert from 'node:assert/strict';
import { chooseExample } from './menu-helpers.js';
import { fileURLToPath } from 'node:url';
import { DRAFT_KEY } from '../src/project/session.js';

const accept = '[data-popup-action="accept"]';
const cancel = '[data-popup-action="cancel"]';
const close = '[data-popup-action="close"]';
const dialog = '[role="dialog"][aria-modal="true"]';

async function focus(page, selector) {
  await page.waitForFunction(s => document.activeElement?.matches(s), selector);
}

async function opened(page) {
  await focus(page, cancel);
  assert.equal(await page.locator(dialog).count(), 1);
  assert.equal(await page.locator('dialog').count(), 0);
  assert.ok(await page.locator('main').evaluate(el => el.inert));
  assert.ok(await page.locator(dialog).evaluate(el =>
    ['aria-labelledby', 'aria-describedby'].every(attr =>
      document.getElementById(el.getAttribute(attr))?.textContent.trim())));
}

async function showroom(page, url) {
  await page.goto(url + '/ui-kit.html');
  const box = () => page.locator('#start').boundingBox();
  assert.ok(await page.locator('#stop').isDisabled());
  const before = await box();
  await page.locator('#start').hover();
  await page.mouse.down();
  assert.deepEqual(await box(), before);
  await page.mouse.up();
  assert.ok(await page.locator('#start').isDisabled());
  await page.locator('#stop').click();
  assert.deepEqual(await box(), before);
  await page.locator('[data-group] button').nth(1).click();
  assert.equal(await page.locator('[data-group]').first().locator('[aria-pressed=true]').count(), 1);
  await page.locator('#case').press('Space');
  assert.equal(await page.locator('[data-letter]').first().textContent(), 'Ҕ');
  const toast = page.locator('[data-note]').first();
  await toast.press('Enter');
  assert.equal(await page.locator('#note').textContent(), await toast.getAttribute('data-note'));
  assert.ok(await toast.evaluate(el => el === document.activeElement));
  await page.locator('#show').click();
  await opened(page);
  assert.ok(await page.locator(dialog).evaluate(el => getComputedStyle(el).animationName !== 'none'));
  for (const [key, next] of [['Tab', accept], ['Tab', close], ['Shift+Tab', accept]]) {
    await page.keyboard.press(key);
    await focus(page, next);
  }
  await page.keyboard.press('Escape');
  await focus(page, '#show');
  assert.equal(await page.locator('#answer').textContent(), 'Отменено');
  assert.equal(await page.locator('main').evaluate(el => el.inert), false);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
  await page.locator('#show').press('Enter');
  await opened(page);
  assert.ok(await page.evaluate(() =>
    [...document.querySelectorAll('.ui-overlay,.ui-popup,.ui-pill,.ui-btn')].every(el => {
      const css = getComputedStyle(el);
      return css.animationName === 'none' && css.transitionDuration === '0s';
    })));
  const panel = await page.locator(dialog).boundingBox();
  assert.ok(panel.x > 0 && panel.x + panel.width < 390 && panel.y > 0 && panel.y + panel.height < 844);
  assert.ok((await page.locator(accept).boundingBox()).height >= 44);
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await focus(page, '#show');
  assert.equal(await page.locator('#answer').textContent(), 'Подтверждено');
  assert.equal(await page.evaluate(key => localStorage.getItem(key), DRAFT_KEY), null);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.setViewportSize({ width: 1440, height: 940 });
}

async function protectedDraft(page, url) {
  const examples = '#btn-examples';
  const replace = '#btn-replace-draft';
  const ready = text => page.waitForFunction(value =>
    document.querySelector('#code-view').textContent.includes(value), text);
  const snapshot = () => page.evaluate(key => ({
    stored: localStorage.getItem(key),
    source: document.querySelector('#code-view').textContent,
    workspace: Blockly.serialization.workspaces.save(Blockly.getMainWorkspace()),
  }), DRAFT_KEY);
  const edit = async x => {
    await page.locator('#sprite-x').fill(String(x));
    await page.locator('#sprite-x').press('Enter');
    await page.locator(replace).waitFor();
  };
  await page.goto(url);
  await ready('түргэн = 170');
  await page.locator('#btn-case').press('Space');
  assert.equal(await page.locator('#btn-case').getAttribute('aria-pressed'), 'true');
  await page.locator('.blocklyBlockCanvas').getByText('170', { exact: true }).first().click();
  await page.locator('input.blocklyHtmlInput').fill('240');
  await page.locator('input.blocklyHtmlInput').press('Enter');
  await ready('түргэн = 240');
  await page.waitForFunction(key => localStorage.getItem(key)?.includes('240'), DRAFT_KEY);
  const saved = (await snapshot()).stored;
  await chooseExample(page, 'world');
  await ready('о.эйгэ(1280');
  await edit(345);
  await ready('о.эйгэ(1280, 480, 345, 240)');
  const original = await snapshot();
  assert.equal(original.stored, saved);

  // Both questions, two real ways of declining: neither the workspace nor
  // the existing protected slot may change. Undo must not reach Blockly.
  for (const trigger of [examples, replace]) {
    for (const keyboard of [true, false]) {
      if (trigger === examples) await chooseExample(page, 'jump');
      else await page.locator(trigger).click();
      await opened(page);
      await page.keyboard.press('Control+z');
      if (keyboard) await page.keyboard.press('Escape');
      else await page.locator(cancel).click();
      await focus(page, trigger);
      assert.deepEqual(await snapshot(), original);
    }
  }

  // The held button must be released when the popup opens. New arrows
  // do not reach the running game. No second Run or accidental Stop.
  await page.locator('#btn-run').click();
  await focus(page, '#stage-canvas');
  await page.keyboard.down('ArrowRight');
  await page.waitForFunction(() => parseInt(document.querySelector('#hero-position').textContent) > 350);
  await chooseExample(page, 'jump');
  await opened(page);
  await page.keyboard.up('ArrowRight');
  await page.keyboard.down('ArrowLeft');
  await page.waitForTimeout(120);
  const position = () => page.locator('#hero-position').textContent();
  const x = await position();
  await page.waitForTimeout(200);
  assert.equal(await position(), x);
  assert.equal(await page.locator('.pad-btn.is-pressed').count(), 0);
  await page.keyboard.up('ArrowLeft');
  await page.locator(close).click();
  await focus(page, examples);
  assert.ok(await page.locator('#btn-stop').isEnabled());
  await page.locator('#btn-stop').click();
  assert.deepEqual(await snapshot(), original);

  // A file must survive validation until the decision. Cancel via Escape,
  // then prove a different tab can invalidate an old replacement question.
  const path = fileURLToPath(new URL('../../examples/game/lantern.taasbundle', import.meta.url));
  await page.locator('#project-file').setInputFiles(path);
  await opened(page);
  await page.keyboard.press('Escape');
  await focus(page, '#btn-file');
  assert.deepEqual(await snapshot(), original);

  const other = await page.context().newPage();
  await other.goto(url + '/ui-kit.html');
  await page.locator(replace).click();
  await opened(page);
  await page.locator(accept).evaluate(el => { window.oldButton = el; });
  const external = JSON.parse(saved);
  external.workspace.blocks.blocks[0].x += 42;
  const newer = JSON.stringify(external);
  await other.evaluate(([k, value]) => localStorage.setItem(k, value), [DRAFT_KEY, newer]);
  await page.locator(dialog).waitFor({ state: 'detached' });
  await page.evaluate(() => window.oldButton.click());
  assert.deepEqual(await snapshot(), { ...original, stored: newer });
  await other.close();

  // An answer to the previous workspace is stale even when the code is
  // unchanged. A layout-only change has no effect on the generated text.
  await chooseExample(page, 'jump');
  await opened(page);
  await page.evaluate(() => Blockly.getMainWorkspace().getTopBlocks(true)[0].moveBy(20, 0));
  await page.locator(accept).click();
  await focus(page, examples);
  const moved = await snapshot();
  assert.notDeepEqual(moved.workspace, original.workspace);
  assert.equal(moved.source, original.source);
  assert.equal(moved.stored, newer);

  // Count actual transitions, not just whether the final picture looks right.
  await page.evaluate(key => {
    window.loads = window.writes = 0;
    Blockly.getMainWorkspace().addChangeListener(e => {
      if (e.type === Blockly.Events.FINISHED_LOADING) window.loads++;
    });
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function(k, value) {
      if (k === key) window.writes++;
      return set.call(this, k, value);
    };
  }, DRAFT_KEY);
  const twice = () => page.locator(accept).evaluate(button => { button.click(); button.click(); });
  await chooseExample(page, 'jump');
  await opened(page);
  await twice();
  await ready('о.ыстан(640)');
  assert.equal(await page.evaluate(() => window.loads), 1);
  assert.equal((await snapshot()).stored, newer);
  await edit(135);
  await ready('о.сцена(135,');
  await page.locator(replace).click();
  await opened(page);
  await twice();
  await page.locator(replace).waitFor({ state: 'hidden' });
  const replaced = await snapshot();
  assert.deepEqual(JSON.parse(replaced.stored).workspace, replaced.workspace);
  assert.equal(await page.evaluate(() => window.writes), 1);
  await chooseExample(page, 'world');
  await ready('о.эйгэ(1280');
  await edit(321);
  await ready('о.эйгэ(1280, 480, 321, 240)');
  await page.locator('#project-file').setInputFiles(path);
  await opened(page);
  await page.locator(accept).click();
  await ready('о.баттаа(2,');
  assert.ok(await page.locator('#asset-select').isVisible());
  assert.equal((await snapshot()).stored, replaced.stored);
}

export async function verifyKit(browser, url, native = false) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 940 }, serviceWorkers: 'block' });
  const errors = [];
  context.on('page', page => {
    page.setDefaultTimeout(7500);
    page.on('pageerror', e => errors.push(e.message));
    page.on('dialog', d => { errors.push(d.type()); d.dismiss(); });
  });
  await context.route('http*/**', route => {
    const target = new URL(route.request().url());
    if (target.origin === url && (native || !target.pathname.startsWith('/api'))) return route.continue();
    errors.push(target.href);
    return route.abort();
  });
  try {
    const page = await context.newPage();
    await showroom(page, url);
    await protectedDraft(page, url);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
}
