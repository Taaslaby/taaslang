import assert from 'node:assert/strict';

export async function verifyTextTools(browser, url, native = false) {
  const issues = [];
  async function setup(mobile) {
    const context = await browser.newContext({
      hasTouch: mobile, isMobile: mobile, viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 720 },
      reducedMotion: 'reduce', serviceWorkers: 'block',
    });
    const page = await context.newPage();
    page.setDefaultTimeout(7500);
    page.on('pageerror', e => issues.push(String(e)));
    page.on('response', r => { if (r.status() >= 400) issues.push(r.url()); });
    page.on('request', r => {
      const address = new URL(r.url());
      if (address.protocol.startsWith('http') && (address.origin !== new URL(url).origin ||
          !native && address.pathname.startsWith('/api/'))) issues.push(address.pathname);
    });
    // Test writes without reading or changing the machine's clipboard.
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true, value: { writeText: async text => { window.savedText = text; } },
      });
    });
    await page.goto(url);
    await page.waitForFunction(() => !!document.querySelector('#code-view .hl-keyword'));
    return page;
  }
  const p = await setup(false);
  const el = selector => p.locator(selector);
  const click = selector => el(selector).click();
  const code = () => el('#code-view').textContent();
  const copied = () => p.evaluate(() => window.savedText);
  const action = name => '[data-text-action=' + name + ']';
  const state = () => p.evaluate(() => {
    const w = Blockly.getMainWorkspace();
    return [Blockly.serialization.workspaces.save(w), w.getUndoStack().length,
      localStorage.getItem('taas.studio.draft.v1'), w.scrollX, w.scrollY];
  });
  const finder = '#palette-find';
  const motion = '#blockly-div .blocklyToolbox [role=treeitem]';
  const status = finder + ' .ui-finder-status';
  const active = () => p.evaluate(() => {
    const svg = document.querySelector('.blocklyToolboxFlyout [data-found]');
    return svg && [svg.dataset.id, svg.getBoundingClientRect().top, svg.getBoundingClientRect().bottom];
  });
  await click('#dock-code');
  const generated = await code();
  assert.ok(generated.endsWith('\n'));
  assert.equal(await el('#code-view .code-line').count(), generated.trimEnd().split('\n').length);
  await click('#btn-copy');
  assert.equal(await copied(), generated);
  const baseline = await state();
  await el(motion).nth(1).click();
  const trigger = el(finder + ' [data-find=open]');
  assert.equal(await trigger.getAttribute('aria-label'), 'Көрдөө');
  await trigger.click();
  const input = el(finder + ' input');
  await input.fill('  КАМЕРА  ');
  assert.equal(await el(status).textContent(), '1/2');
  const first = await active();
  await input.press('Enter');
  const second = await active();
  assert.notEqual(first[0], second[0]);
  assert.equal(await el(status).textContent(), '2/2');
  assert.ok(second[1] > (await input.boundingBox()).y && second[2] < (await el('#panel-code').boundingBox()).y);
  await input.press('ArrowUp');
  assert.equal((await active())[0], first[0]);
  await input.fill('___no_match___');
  assert.equal(await active(), null);
  assert.equal(await el(status).getAttribute('aria-label'), 'Көстүбэтэ.');
  await input.press('Escape');
  assert.equal(await p.evaluate(() => Blockly.getMainWorkspace().getFlyout().autoClose), true);
  assert.equal(await el(motion).nth(1).getAttribute('aria-selected'), 'true');
  await p.keyboard.press('/');
  await input.waitFor();
  await input.press('Escape');
  await p.keyboard.press('Escape');
  await el('.blocklyToolboxFlyout').first().waitFor({ state: 'hidden' });
  assert.deepEqual(await state(), baseline);
  assert.equal(await code(), generated);

  // The actual Rust checker reports a Sakha reserved word with a mapped ID.
  const owner = await p.evaluate(() => {
    const block = Blockly.getMainWorkspace().getBlocksByType('taas_var_decl')[0];
    const previous = block.getFieldValue('NAME');
    block.setFieldValue('арай', 'NAME');
    return [block.id, previous];
  });
  await el('#diagnostics .diagnostic-error').first().waitFor();
  await click(action('problem'));
  await el('.code-line.is-error-focus').waitFor();
  await click(action('block'));
  assert.equal(await p.evaluate(() => Blockly.common.getSelected()?.id), owner[0]);
  await p.evaluate(([id, name]) => Blockly.getMainWorkspace().getBlockById(id).setFieldValue(name, 'NAME'), owner);
  await el(action('problem')).waitFor({ state: 'hidden' });
  assert.equal(await code(), generated);

  // Fresh document: the exception channel and a literal that looks like markup.
  await p.context().close();
  const q = await setup(false);
  await q.locator('#btn-lang').click();
  await q.locator('#btn-examples').click();
  await q.locator('[data-preset=empty]').click();
  await q.waitForFunction(() => !Blockly.getMainWorkspace().getAllBlocks(false).length);
  const raw = '<b>42</b>   123';
  const long = 'а'.repeat(210);
  await q.evaluate(([raw, long]) => {
    const w = Blockly.getMainWorkspace();
    const make = type => {
      const block = w.newBlock(type);
      block.initSvg();
      block.render();
      return block;
    };
    const hat = make('taas_on_start');
    let connector = hat.getInput('BODY').connection;
    for (const [type, value] of [['taas_print', raw], ['taas_print', long], ['taas_err_print', 'check <i>']]) {
      const stmt = make(type), text = make('taas_text');
      text.setFieldValue(value, 'TEXT');
      connector.connect(stmt.previousConnection);
      stmt.getInput('VAL').connection.connect(text.outputConnection);
      connector = stmt.nextConnection;
    }
  }, [raw, long]);
  await q.waitForFunction(() => document.getElementById('code-view').textContent.includes('check <i>'));
  const show = selector => q.locator(selector).click();
  await show('#dock-code');
  const copy = await q.locator('#code-view').textContent();
  const wide = () => q.locator('#panel-code').evaluate(panel => panel.scrollWidth > panel.clientWidth + 2);
  assert.equal(await wide(), true);
  await show(action('wrap'));
  assert.equal(await wide(), false);
  assert.equal(await q.locator('#code-view').textContent(), copy);
  await show('#btn-copy');
  assert.equal(await q.evaluate(() => window.savedText), copy);
  await show('#btn-run');
  await q.locator('#output-view .output-err').first().waitFor();
  assert.deepEqual(await q.locator('#output-view .output-line').allTextContents(), [raw, long]);
  assert.equal(await q.locator('#output-view b, #output-view i, #code-view b, #code-view i').count(), 0);
  assert.equal(await q.locator('#out-count').textContent(), '3');
  await show('[data-log-filter=error]');
  assert.deepEqual(await q.locator('#output-view [data-entry]:visible').allTextContents(), ['check <i>']);
  await show(action('copy'));
  assert.equal(await q.evaluate(() => window.savedText), 'check <i>');
  await show('[data-log-filter=print]');
  await show(action('copy'));
  assert.equal(await q.evaluate(() => window.savedText), raw + '\n' + long);
  const invalid = await q.evaluate(() => {
    const w = Blockly.getMainWorkspace(), b = w.newBlock('taas_var_decl');
    b.initSvg(); b.render(); b.setFieldValue('арай', 'NAME');
    return b.id;
  });
  const err = q.locator('#diagnostics .diagnostic-error').first();
  await err.waitFor();
  assert.equal(await err.getAttribute('data-block-id'), invalid);
  await show(action('clear'));
  assert.ok(await err.isVisible());
  assert.equal(await q.locator('#output-view [data-entry]').count(), 0);
  assert.ok(await q.locator(action('copy')).isDisabled());
  await q.context().close();

  const mobile = await setup(true);
  await mobile.locator('#studio-appearance').selectOption('dark');
  // A phone-sized wheel extends below Blockly, across the dock. Its
  // chevrons must never cover a row or receive the tap on that row.
  const key = (await mobile.evaluateHandle(() => {
    const w = Blockly.getMainWorkspace(), b = w.getBlocksByType('taas_key_pressed')[0];
    w.centerOnBlock(b.id);
    return b.getField('KEY').getSvgRoot();
  })).asElement();
  await key.tap();
  await key.dispose();
  const picker = mobile.locator('.value-picker:visible');
  await picker.waitFor();
  assert.ok(await picker.evaluate(el => {
    const dock = document.getElementById('workspace-dock').getBoundingClientRect();
    const wheel = el.querySelector('[role=listbox]').getBoundingClientRect();
    let covered = 0;
    for (let x = wheel.left + 4; x < wheel.right - 4; x += 2) {
      for (let y = Math.max(wheel.top + 4, dock.top); y < Math.min(wheel.bottom - 4, dock.bottom); y += 2) {
        covered++;
        if (!el.contains(document.elementFromPoint(x, y))) return false;
      }
    }
    return covered > 0;
  }));
  await picker.locator('[data-value-cancel]').tap();
  await mobile.locator('#dock-output').tap();
  const contrast = await mobile.locator('[data-log-filter=all]').evaluate(el => {
    const style = getComputedStyle(el);
    const luminance = value => value.match(/\d+/g).slice(0, 3).map(i => Number(i) / 255)
      .map(x => x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4)
      .reduce((sum, linear, i) => sum + linear * [.2126, .7152, .0722][i], 0);
    const a = luminance(style.color), b = luminance(style.backgroundColor);
    return (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
  });
  assert.ok(contrast >= 4.5, 'selected dark log filter contrast ' + contrast);
  await mobile.locator(motion).nth(1).tap();
  await mobile.locator(finder + ' [data-find=open]').tap();
  await mobile.locator(finder + ' input').fill('камера');
  await mobile.locator(finder + ' [data-find=next]').tap();
  assert.equal(await mobile.locator(status).textContent(), '2/2');
  await mobile.locator(finder + ' [data-find=close]').tap();
  assert.ok(await mobile.locator(finder + ' input').isHidden());
  assert.ok(await mobile.evaluate(() => {
    const width = document.documentElement.clientWidth, panel = document.getElementById('panel-output');
    return document.documentElement.scrollWidth <= width && panel.scrollWidth <= panel.clientWidth &&
      !document.querySelector('#palette-find').getAnimations({ subtree: true }).length;
  }));
  await mobile.goto(new URL('/ui-kit.html', url).href);
  await mobile.locator('#kit-finder [data-find=open]').tap();
  await mobile.locator('#kit-finder input').fill('камера');
  await mobile.locator('#kit-finder [data-find=next]').tap();
  assert.equal(await mobile.locator('#kit-finder .ui-finder-status').textContent(), '2/2');
  await mobile.locator('#kit-code-panel [data-text-action=problem]').tap();
  await mobile.locator('#kit-code-panel .code-line.is-error-focus').waitFor();
  await mobile.locator('#kit-log-panel [data-log-filter=error]').tap();
  assert.equal(await mobile.locator('#kit-output [data-entry]:visible').count(), 1);
  await mobile.locator('#value-picker-demo button[aria-haspopup=dialog]').last().tap();
  await mobile.locator('.value-picker:visible [role=listbox]').waitFor();
  assert.ok(await mobile.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
  await mobile.context().close();
  assert.deepEqual(issues, []);
}
