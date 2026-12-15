import assert from 'node:assert/strict';
import { chooseExample } from './menu-helpers.js';
import { fileURLToPath } from 'node:url';

// Delay delivery of a real Worker reply, not the VM work. A late reply can
// then arrive deterministically after Stop, a new Run or a different edit.
// The hook exists only in this fresh Playwright page, never in Studio.
export function holdNextReply() {
  const Base = window.Worker;
  window.Worker = class extends Base {
    constructor(...args) {
      super(...args);
      // Worker is a standalone EventTarget. Register before the client binds
      // onmessage; capture alone does not guarantee delivery order here.
      this.addEventListener('message', event => {
        if (event.data.id !== this.holdId) return;
        event.stopImmediatePropagation();
        this.holdId = null;
        const receive = this.onmessage;
        window.held = () => receive.call(this, event);
      });
    }
    postMessage(data, ...args) {
      if (data.op === window.holdOp) {
        window.holdOp = null;
        this.holdId = data.id;
      }
      super.postMessage(data, ...args);
    }
  };
}

export async function verifyRestart(page, url) {
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.setDefaultTimeout(8500);
  await page.addInitScript(holdNextReply);
  const hold = op => page.evaluate(op => { window.holdOp = op; }, op);
  const pending = () => page.waitForFunction(() => !!window.held);
  const deliver = () => page.evaluate(async () => {
    const receive = window.held;
    window.held = null;
    receive();
    await new Promise(requestAnimationFrame);
  });
  const click = id => page.locator('#btn-' + id).click();
  const ready = text => page.waitForFunction(text => {
    const view = document.querySelector('#code-view');
    return view.querySelector('.hl-keyword') && view.textContent.includes(text) &&
      document.querySelector('#diagnostics').getAttribute('aria-busy') === 'false';
  }, text);

  await page.goto(url);
  await ready('түргэн = 170');
  const speed = n => page.evaluate(n => {
    const decl = Blockly.getMainWorkspace().getBlocksByType('taas_var_decl')[0];
    const value = decl.getChildren(false).find(b => b.type === 'taas_number');
    value.setFieldValue(n, 'NUM');
  }, n);
  await hold('highlight');
  await speed(240);
  await pending();
  await speed(260);
  await ready('түргэн = 260');
  await deliver();
  assert.match(await page.locator('#code-view').textContent(), /түргэн = 260/);

  const variable = text => page.evaluate(text => Blockly.getMainWorkspace()
    .getBlocksByType('taas_var_decl')[0].setFieldValue(text, 'NAME'), text);
  await hold('check');
  await variable('арай');
  await pending();
  await variable('түргэн');
  await ready('түргэн = 260');
  await deliver();
  assert.ok(await page.locator('#diagnostics').isHidden());

  await hold('start');
  await click('run');
  await pending();
  assert.notEqual(await page.evaluate(() => document.activeElement?.id), 'stage-canvas');
  await click('stop');
  await chooseExample(page, 'world');
  await click('run');
  await page.waitForFunction(() => document.activeElement?.id === 'stage-canvas');
  await deliver();
  assert.equal(await page.evaluate(() => taasStage().objects.filter(o => o.tags?.includes('монета')).length), 4);
  assert.deepEqual(await page.evaluate(() => { const o = taasStage().objects[0]; return [o.x, o.y]; }), [60, 240]);
  assert.ok(await page.locator('#btn-stop').isEnabled());

  // Different controls can hold one direction without cancelling each other;
  // Stop clears held input even before the physical key is released.
  const right = page.locator('.pad-btn[data-key="Right"]');
  // WASD are separate keys now: the on-screen pad is the second control.
  const box = await right.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.keyboard.down('ArrowRight');
  await page.mouse.up();
  assert.ok(await right.evaluate(button => button.classList.contains('is-pressed')));
  await page.waitForFunction(() => taasStage().objects[0].x > 90);
  await click('stop');
  assert.ok(!await right.evaluate(button => button.classList.contains('is-pressed')));
  await page.keyboard.up('ArrowRight');

  const sample = fileURLToPath(new URL('./fixtures/икки.taasm', import.meta.url));
  const module = page.locator('#module-file');
  await hold('inspectModule');
  await module.setInputFiles(sample);
  await pending();
  assert.ok(await page.locator('#btn-module').isDisabled());
  assert.equal(await page.locator('#module-name').textContent(), '');
  await chooseExample(page, 'jump');
  await deliver();
  await ready('о.ыстан(640)');
  assert.ok(await page.locator('#btn-module-example').isHidden());
  assert.equal(await page.locator('#module-name').textContent(), '');
  assert.equal(await page.locator('#output-view .output-err').count(), 0);

  await module.setInputFiles(sample);
  await click('module-example');
  await ready('м.иккилээ(21)');
  await hold('installModule');
  await click('run');
  await pending();
  assert.ok(await page.locator('#btn-stop').isEnabled());
  assert.equal(await page.locator('#output-view .output-line').count(), 0);
  await click('stop');
  await click('run');
  const output = page.locator('#output-view .output-line');
  await output.filter({ hasText: /^42$/ }).waitFor();
  await deliver();
  assert.deepEqual(await output.allTextContents(), ['42']);
  assert.ok(await page.locator('#btn-stop').isDisabled());

  const xor = fileURLToPath(new URL('../../examples/nn-blocks/xor-nn.taasbundle', import.meta.url));
  const input = page.locator('#project-file');
  await page.evaluate(() => {
    const read = File.prototype.arrayBuffer;
    File.prototype.arrayBuffer = async function () {
      File.prototype.arrayBuffer = read;
      const bytes = await read.call(this);
      await new Promise(resolve => { window.held = resolve; });
      return bytes;
    };
  });
  await input.setInputFiles(xor);
  await pending();
  await chooseExample(page, 'coins');
  await deliver();
  await ready('түргэн = 170');
  assert.equal(await page.evaluate(() => taasStage().objects.filter(o => o.tags?.includes('монета')).length), 5);

  await input.setInputFiles(xor);
  await ready('После обучения');
  assert.equal(await page.evaluate(() => Blockly.getMainWorkspace().getAllBlocks(false).length), 258);
  assert.equal(await output.count(), 0, 'открытие не запускает код');
  await click('run');
  await output.filter({ hasText: 'После обучения' }).waitFor();
  const classes = (await output.allTextContents()).slice(-5, -1).map(l => Number(l.match(/-> (\d)/)[1]));
  assert.deepEqual(classes, [0, 1, 1, 0]);
  assert.equal(await page.locator('#output-view .output-err').count(), 0);
  assert.deepEqual(errors, []);
}
