import assert from 'node:assert/strict';
import { chooseExample } from './menu-helpers.js';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { holdNextReply } from './restart-helpers.js';

export async function verifyStory(page, url, native = false) {
  const calls = [], errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('request', request => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith('/api/')) calls.push(path);
  });
  page.setDefaultTimeout(8500);
  if (!native) await page.addInitScript(holdNextReply);
  const preset = name => chooseExample(page, name);
  const click = name => page.locator('#btn-' + name).click();
  const button = id => page.locator('[data-story-action="' + id + '"]');
  const line = () => page.locator('#story-line').textContent();
  const workspace = () => page.evaluate(() => Blockly.serialization.workspaces.save(Blockly.getMainWorkspace()));
  const code = () => page.locator('#code-view').textContent();
  const ending = () => page.locator('#story-end').waitFor();
  const ready = text => page.waitForFunction(text => {
    const node = document.querySelector('#code-view');
    return node.querySelector('.hl-keyword') && node.textContent.includes(text) &&
      document.querySelector('#diagnostics').getAttribute('aria-busy') === 'false';
  }, text);
  const idle = async () => {
    await ready('к.талыы');
    assert.equal(await page.locator('#story-actions button').count(), 0);
    assert.ok(await page.locator('#story-line').isVisible());
    assert.ok(await page.locator('#diagnostics').isHidden());
    assert.ok(await page.locator('#btn-stop').isDisabled());
  };

  // Use the independently checked-in project, not the DOM or the just-
  // generated download. Both transports must show the full authored line.
  const path = fileURLToPath(new URL('../../examples/story/alaas.taasbundle', import.meta.url));
  const fixture = JSON.parse(await readFile(path, 'utf8'));
  const branches = fixture.workspace.blocks.blocks[0].inputs.BODY.block.next.block.next.block.inputs;
  assert.equal(branches.A.block.fields.PLACE, 'ойуур');
  const forest = branches.A.block.next.block.fields.TEXT;
  assert.ok(forest.trim());
  assert.notEqual(forest, branches.B.block.next.block.fields.TEXT);

  await page.goto(url);
  await ready('түргэн = 170');
  await preset('story');
  await idle();
  const sample = await workspace();
  const source = await code();
  assert.ok(source.includes('киллэр "кэпсээн" к курдук'));
  assert.ok(!source.includes('киллэр "оонньуу"'));
  assert.equal(await page.evaluate(() => Blockly.getMainWorkspace().getAllBlocks(false).length), 8);

  const download = page.waitForEvent('download');
  await page.locator('#btn-file').click();
  await click('save-project');
  const saved = await readFile(await (await download).path());
  const file = JSON.parse(saved);
  assert.deepEqual(file.manifest.builtins, ['оонньуу@2', 'кэпсээн@1']);
  assert.deepEqual(file.workspace, sample);
  await preset('empty');
  await page.locator('.stage-card.is-story').waitFor({ state: 'detached' });
  const input = page.locator('#project-file');
  await input.setInputFiles({ name: 'story.taasbundle', mimeType: 'application/json', buffer: saved });
  await page.waitForFunction(id => !!Blockly.getMainWorkspace().getBlockById(id), sample.blocks.blocks[0].id);
  await idle();
  assert.deepEqual(await workspace(), sample);
  assert.equal(await code(), source);
  assert.equal(calls.filter(s => s.startsWith('/api/story')).length, 0, 'открытие не запускает код');

  await click('run');
  await button(1).waitFor();
  const intro = await line();
  assert.match(intro, /чуораана/);
  assert.ok(await page.locator('#btn-stop').isEnabled());
  assert.deepEqual(await page.locator('#story-actions button span').allTextContents(), ['Ойуур диэки', 'Дьиэ диэки']);
  await button(1).click();
  await ending();
  assert.equal(await line(), forest);
  assert.ok(await page.locator('#btn-stop').isDisabled());
  await button('again').click();
  await button(1).waitFor();
  assert.equal(await line(), intro);
  assert.ok(await button(1).evaluate(b => b === document.activeElement));
  await page.keyboard.press('2');
  await ending();
  assert.match(await line(), /Ийэбин/);
  await click('lang');
  assert.match(await line(), /маму/);
  assert.equal(await code(), source);
  await click('lang');

  // Load the checked-in project, not just the generated download. Hold a
  // real WASM reply until the replacement worker shows the next story.
  await input.setInputFiles(path);
  await page.waitForFunction(() => !!Blockly.getMainWorkspace().getBlockById('alaas-1'));
  await idle();
  assert.equal((await workspace()).blocks.blocks[0].id, 'alaas-1');
  assert.equal(await code(), source);
  await click('run');
  await button(1).waitFor();
  const old = await button(1).elementHandle();
  if (!native) {
    await page.evaluate(() => { window.holdOp = 'storyNext'; });
    await old.evaluate(node => { node.click(); node.click(); });
    await page.waitForFunction(() => !!window.held);
    assert.ok(await button(2).isDisabled());
  }
  await click('stop');
  await idle();
  await click('run');
  await button(1).waitFor();
  await old.evaluate(node => node.click());
  if (!native) await page.evaluate(() => { window.held(); window.held = null; });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await line(), intro);
  assert.ok(await button(1).isEnabled());
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await click('expand');
  await page.locator('.stage-card.is-expanded').waitFor();
  await page.keyboard.press('1');
  await ending();
  assert.equal(await line(), forest);
  await page.keyboard.press('Escape');
  await page.locator('.stage-card.is-expanded').waitFor({ state: 'detached' });
  await preset('coins');
  await ready('түргэн = 170');
  assert.ok(await page.locator('#story-line').isHidden());
  assert.equal(await page.evaluate(() => taasStage().objects.filter(o => o.tags?.includes('монета')).length), 5);
  assert.equal(await page.locator('#output-view .output-err').count(), 0);
  if (native) {
    assert.equal(calls.filter(path => path === '/api/story/start').length, 4);
    assert.equal(calls.filter(path => path === '/api/story/next').length, 3);
    assert.ok(calls.includes('/api/story/stop'));
    assert.ok(!calls.includes('/api/game/step'));
  } else {
    assert.deepEqual(calls, []);
  }
  assert.deepEqual(errors, []);
}
