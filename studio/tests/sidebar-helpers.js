import assert from 'node:assert/strict';

export async function verifySidebar(browser, url) {
  for (const [width, height] of [[1280, 720], [1024, 768], [390, 844]]) {
    const mobile = width === 390;
    const page = await browser.newPage({ viewport: { width, height }, isMobile: mobile, hasTouch: mobile,
      serviceWorkers: 'block' });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(url);
    const el = selector => page.locator(selector);
    const sceneTab = el('#sidebar-objects'), assetTab = el('#sidebar-assets');
    const props = el('#sidebar-properties'), tree = el('#panel-scene'), shelf = el('#panel-assets');
    const objectMenu = el('#asset-object-menu > summary');
    const box = () => el('#blockly-div').evaluate(e => [e.clientWidth, e.clientHeight]);
    const size = () => page.evaluate(() => ({
      inner: innerWidth, actual: document.documentElement.scrollWidth,
      top: document.querySelector('#panel-scene').getBoundingClientRect().top,
      bottom: document.querySelector('#panel-scene').getBoundingClientRect().bottom,
      sidebarY: document.querySelector('.right-pane').getBoundingClientRect().top,
      treeHeight: document.querySelector('#panel-scene').clientHeight,
    }));
    const first = el('#scene-tree [data-tree-owner="1"]').first();
    await first.waitFor();
    assert.equal(await sceneTab.getAttribute('aria-selected'), 'true');
    assert.ok(await shelf.isHidden());
    assert.equal(await props.evaluate(e => e.open), false);
    await el('#sprite-physics:enabled').waitFor();
    const before = await size();
    const field = await box();
    assert.equal(before.inner, width);
    assert.ok(before.actual <= width);
    assert.ok(before.treeHeight >= 130);
    assert.ok(field[0] >= (mobile ? 360 : 630) && field[1] >= 425);
    if (mobile) assert.ok(before.top - before.sidebarY < 720, JSON.stringify(before));
    else assert.ok(before.bottom <= height - 4, JSON.stringify(before));

    if (mobile) await assetTab.tap();
    else {
      await sceneTab.focus();
      await page.keyboard.press('ArrowRight');
      assert.ok(await assetTab.evaluate(e => e === document.activeElement));
    }
    assert.equal(await assetTab.getAttribute('aria-selected'), 'true');
    assert.ok(await shelf.isVisible());
    assert.ok(await tree.isHidden());
    assert.ok(await objectMenu.isVisible());
    assert.deepEqual(await box(), field);
    if (mobile) await sceneTab.tap();
    else await page.keyboard.press('Home');
    assert.equal(await sceneTab.getAttribute('aria-selected'), 'true');
    assert.ok(await tree.isVisible());

    const advanced = props.locator('summary');
    if (mobile) await advanced.tap();
    else {
      await advanced.focus();
      await page.keyboard.press('Space');
    }
    assert.equal(await props.evaluate(e => e.open), true);
    assert.ok(await el('#scene-components').isVisible());
    assert.deepEqual(await box(), field);
    assert.ok((await size()).actual <= width);
    if (mobile) await advanced.tap();
    else await page.keyboard.press('Space');
    assert.equal(await props.evaluate(e => e.open), false);
    assert.ok(await tree.isVisible());
    assert.ok(await el('#sprite-start').isVisible());

    // Compare two names after the draft indicator is visible, so the first
    // edit's status banner does not look like a change caused by the text.
    async function renameTo(name) {
      await el('#scope-rename').click();
      await el('.ui-popup input[type=text]').fill(name);
      await el('.ui-popup [data-popup-action=accept]').click();
      await first.filter({ hasText: name }).waitFor();
      await el('#project-changes[data-changed]').waitFor();
    }
    await renameTo('Лис');
    const changed = await box();
    await renameTo('СверхдлинноеназваниеXYZ');
    assert.ok((await size()).actual <= width);
    assert.deepEqual(await box(), changed);

    if (process.env.TAAS_SIDEBAR_SHOTS) {
      // Reset only this isolated test page's incidental scroll positions.
      await page.evaluate(() => {
        window.scrollTo(0, 0);
        document.querySelector('.stage-card').scrollTop = 0;
        document.querySelector('#panel-scene').scrollTop = 0;
      });
      await page.screenshot({path: process.env.TAAS_SIDEBAR_SHOTS + '/sidebar-after-' + width + '.png', fullPage: mobile});
    }
    assert.deepEqual(errors, []);
    await page.close();
  }
}
