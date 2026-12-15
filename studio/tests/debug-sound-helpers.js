import assert from 'node:assert/strict';

// Count real WebAudio starts, graph disconnects and analyser output in an
// isolated page. None of the player code or the real-time clock is stubbed.
export async function verifyDebugSound(browser, url) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
  page.setDefaultTimeout(7500);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(() => {
    window.notes = [];
    window.voices = new Set();
    const create = AudioContext.prototype.createOscillator;
    AudioContext.prototype.createOscillator = function () {
      const o = create.call(this), start = o.start.bind(o), disconnect = o.disconnect.bind(o);
      const set = o.frequency.setValueAtTime.bind(o.frequency);
      let hz;
      o.frequency.setValueAtTime = (f, at) => { hz = Math.round(f); return set(f, at); };
      o.start = when => {
        window.notes.push({ when, hz });
        window.voices.add(o);
        start(when);
      };
      o.disconnect = () => { window.voices.delete(o); disconnect(); };
      return o;
    };
  });
  await page.goto(url);
  await page.waitForFunction(() => document.getElementById('code-view').textContent.includes('170'));
  await page.evaluate(async () => {
    window.audioGraph = await import('./src/game/sound.js');
    const num = NUM => ({ block: { type: 'taas_number', fields: { NUM } } });
    const text = TEXT => ({ block: { type: 'taas_text', fields: { TEXT } } });
    const tone = hz => ({ type: 'taas_synth_tone', inputs: { HZ: num(hz), DUR: num(0.1) } });
    Blockly.serialization.workspaces.load({
      scene: {
        version: 1, world: { width: 420, height: 300 }, camera: { width: 420, height: 300, follow: 0 },
        background: 'default', nodes: [{ id: 1, x: 210, y: 150, costume: 'coin' }],
      },
      blocks: { languageVersion: 0, blocks: [
        { type: 'taas_on_start', x: 20, y: 20, inputs: { BODY: { block: {
          type: 'taas_synth_melody_loop', inputs: { TEXT: text('ля'), DUR: num(0.25) },
          next: { block: tone(660) },
        } } } },
        { type: 'taas_sprite_click', fields: { OWNER: '1' }, x: 20, y: 220, inputs: { BODY: { block: tone(777) } } },
      ] },
    }, Blockly.getMainWorkspace());
  });
  await page.waitForFunction(() => document.getElementById('code-view').textContent.includes('777'));
  const click = id => page.locator('#' + id).click();
  const paused = () => page.waitForFunction(() => {
    const d = document.getElementById('debug-panel').dataset;
    return d.paused === 'true' && d.pending === 'false';
  });
  const starts = hz => page.evaluate(hz => notes.filter(n => n.hz === hz).length, hz);
  await click('btn-debug');
  await paused();
  assert.equal(await starts(660), 1);
  assert.equal(await starts(440), 0);
  assert.ok(await page.evaluate(() => audioGraph.hasAudioLoops()));
  for (let pass = 0; pass < 2; pass++) {
    const before = await starts(440);
    await click('debug-toggle');
    await page.waitForFunction(n => notes.filter(note => note.hz === 440).length >= n + 5, before);
    await page.waitForFunction(() => {
      const analyser = audioGraph.getAudioAnalyser();
      const samples = new Float32Array(analyser.fftSize);
      analyser.getFloatTimeDomainData(samples);
      return samples.some(v => Math.abs(v) > 0.001);
    });
    const beats = await page.evaluate(n => notes.filter(note => note.hz === 440).slice(n).map(note => note.when), before);
    for (let i = 1; i < beats.length; i++) assert.ok(Math.abs(beats[i] - beats[i - 1] - 0.25) < 0.001, beats.join());
    await click('debug-toggle');
    await paused();
    assert.deepEqual(await page.evaluate(() => [voices.size, audioGraph.hasAudioLoops()]), [0, true]);
    const frozen = await starts(440);
    await page.locator('#stage-canvas').click();
    await click('debug-step');
    await paused();
    assert.equal(await starts(777), pass + 1);
    assert.equal(await starts(660), 1);
    await page.waitForTimeout(540); // more than two scheduler intervals
    assert.equal(await starts(440), frozen);
  }
  await click('btn-stop');
  assert.deepEqual(await page.evaluate(() => [voices.size, audioGraph.hasAudioLoops()]), [0, false]);
  const frozen = await starts(440);
  await click('btn-debug');
  await paused();
  assert.equal(await starts(440), frozen);
  assert.equal(await starts(660), 2);
  await click('btn-stop');
  await page.waitForTimeout(310);
  assert.deepEqual(await page.evaluate(() => [voices.size, audioGraph.hasAudioLoops()]), [0, false]);
  assert.equal(await starts(440), frozen);
  assert.deepEqual(errors, []);
  await page.close();
}
