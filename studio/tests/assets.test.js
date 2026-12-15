import test from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import * as B from 'blockly';
import { PRESETS } from '../src/blockly/presets.js';
import { useAssets } from '../src/blockly/asset-fields.js';
import { ProjectAssets } from '../src/project/assets.js';
import { applyBackground } from '../src/project/asset-picker.js';
import { inspectPng, asBase64, fromBase64 } from '../src/project/png.js';
import { drawBackground } from '../src/render/background.js';

globalThis.window = { Blockly: B };
const { registerTaasBlocks } = await import('../src/blockly/blocks.js');
const { createTaasGenerator, generateTaasProgram } = await import('../src/blockly/generator.js');
const { readBundle, readProject, saveBundle } = await import('../src/blockly/bundle.js');
registerTaasBlocks();

// Tiny 2×1 RGB PNGs. The oversized IHDR and APNG examples have valid CRCs.
const first = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAD0lEQVR4nGPo5N6S/uEeAAo3A35TG3N4AAAAAElFTkSuQmCC';
const second = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAD0lEQVR4nGPYoqj2OkILAAkXAmnok/05AAAAAElFTkSuQmCC';
const big = 'iVBORw0KGgoAAAANSUhEUgAACAEAAAABCAIAAAAqtLKbAAAAD0lEQVR4nGPo5N6S/uEeAAo3A35TG3N4AAAAAElFTkSuQmCC';
const many = 'iVBORw0KGgoAAAANSUhEUgAACAAAAAQBCAIAAAAxOf22AAAAD0lEQVR4nGPo5N6S/uEeAAo3A35TG3N4AAAAAElFTkSuQmCC';
const animated = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAACGFjVEwAAAACAAAAAPONk3AAAAAPSURBVHicY+jk3pL+4R4ACjcDflMbc3gAAAAASUVORK5CYII=';
const file = (data, name = 'Алаас.png') => new File([fromBase64(data)], name);
const decode = async () => ({ width: 2, height: 1, close() {} });

function workspace(t, state, assets) {
  const ws = new B.Workspace();
  t.after(() => ws.dispose());
  useAssets(ws, assets);
  B.serialization.workspaces.load(state, ws);
  return ws;
}

test('PNG: контейнер, CRC, размер, APNG и канонический base64 до декодирования', () => {
  const bytes = fromBase64(first);
  assert.deepEqual(inspectPng(bytes), { width: 2, height: 1 });
  assert.equal(asBase64(bytes), first);
  for (const data of [bytes.slice(0, -1), new Uint8Array([...bytes, 1]), fromBase64(animated),
    new TextEncoder().encode('<svg />')]) assert.throws(() => inspectPng(data), /assetInvalid/);
  bytes[45] ^= 0x10;
  assert.throws(() => inspectPng(bytes), /assetInvalid/);
  for (const value of [big, many]) assert.throws(() => inspectPng(fromBase64(value)), /assetLarge/);
  for (const value of ['data:image/png;base64,' + first, first + ' ', '<url>']) {
    assert.throws(() => fromBase64(value), /assetInvalid/);
  }
});

test('PNG: данные и имя не определяют ID; повторный импорт тех же байтов не дублирует ресурс', async () => {
  let closed = 0;
  const assets = new ProjectAssets(async () => ({ width: 2, height: 1, close() { closed++; } }));
  const a = await assets.importFile(file(first));
  assert.match(a.id, /^png_[a-f0-9]{16}$/);
  assert.equal(a.name, 'Алаас');
  assert.equal((await assets.importFile(file(first, 'other.png'))).id, a.id);
  const b = await assets.importFile(file(second));
  assert.notEqual(a.id, b.id);
  assert.equal(b.name, 'Алаас (2)');
  assert.equal(assets.size, 2);
  assert.equal(closed, 0);
  assets.dispose();
  assert.equal(closed, 2);
  assert.equal(assets.size, 0);
});

test('PNG: отмена во время decode освобождает bitmap и не добавляет запись', async () => {
  let release, closed = false;
  const ready = new Promise(resolve => { release = resolve; });
  let started;
  const progress = new Promise(resolve => { started = resolve; });
  const assets = new ProjectAssets(() => { started(); return ready; });
  const abort = new AbortController();
  const task = assets.importFile(file(first), abort.signal);
  await progress;
  abort.abort();
  release({ width: 2, height: 1, close() { closed = true; } });
  await assert.rejects(task, /assetInvalid/);
  assert.ok(closed);
  assert.equal(assets.size, 0);
});

test('PNG: rejected scene placement leaves registry unchanged and closes only the new bitmap', async () => {
  let closed = 0;
  const assets = new ProjectAssets(async () => ({ width: 2, height: 1, close() { closed++; } }));
  const reject = () => { throw new Error('assetObjectLocked'); };
  await assert.rejects(assets.importFile(file(first), null, candidate => {
    assert.equal(assets.get(candidate.id).record, candidate);
    reject();
  }), /assetObjectLocked/);
  assert.equal(assets.size, 0);
  assert.equal(closed, 1);
  const old = await assets.importFile(file(first));
  await assert.rejects(assets.importFile(file(first), null, reject), /assetObjectLocked/);
  assert.equal(assets.get(old.id).record, old);
  assert.equal(assets.size, 1);
  assert.equal(closed, 1);
  assets.dispose();
  assert.equal(closed, 2);
});

test('Фон: общий cover по центру без искажения пропорций', () => {
  const calls = [];
  const ctx = { drawImage: (...args) => calls.push(args) };
  const wide = { width: 2, height: 1 };
  const tall = { width: 420, height: 600 };
  drawBackground(ctx, { width: 420, height: 300 }, wide);
  drawBackground(ctx, { width: 210, height: 150 }, tall);
  assert.deepEqual(calls, [[wide, -90, 0, 600, 300], [tall, 0, -75, 210, 300]]);
});

test('v2: один PNG в «Сир» и о.фон; в каждой сборке сохраняются ID и остальные блоки', async t => {
  const assets = new ProjectAssets(decode);
  const { id } = await assets.importFile(file(first));
  for (const name of ['story', 'coins', 'jump', 'world', 'empty']) {
    const ws = workspace(t, PRESETS[name], assets);
    const before = ws.getAllBlocks(false).map(b => b.id);
    const target = applyBackground(B, ws, id);
    assert.equal(applyBackground(B, ws, id).id, target.id);
    const saved = saveBundle(B, ws);
    assert.equal(JSON.parse(saved).manifest.version, 2);
    const opened = await readProject(B, saved, decode);
    const copy = workspace(t, opened.workspace, opened.assets);
    for (const old of before) assert.ok(copy.getBlockById(old));
    assert.equal(saveBundle(B, copy), saved);
    const program = generateTaasProgram(copy, createTaasGenerator());
    const cmd = name === 'story' ? 'к.сир' : 'о.фон';
    assert.ok(program.code.includes(cmd + '("' + id + '")'));
    assert.equal(program.usesStory, name === 'story');
    assert.equal(program.usesGame, name !== 'story');
    opened.assets.dispose();
  }
  assets.dispose();
});

test('v2: отсутствующая ссылка, лишние поля, повтор ID и пустая библиотека не принимаются', async t => {
  const assets = new ProjectAssets(decode);
  const image = await assets.importFile(file(first));
  const live = workspace(t, PRESETS.story, assets);
  applyBackground(B, live, image.id);
  const original = saveBundle(B, live);
  for (const change of [
    f => { f.manifest.assets = []; },
    f => { f.manifest.assets[0].name = 'https://example.invalid/file'; },
    f => { f.manifest.assets[0].path = 'some.png'; },
    f => { f.manifest.assets[0].mime = 'image/svg+xml'; },
    f => { f.manifest.assets[0].id = 'bad'; },
    f => { f.manifest.assets.push({ ...image, name: 'Other', data: second }); },
    f => { f.manifest.assets = Array(5).fill(image); },
    f => { f.workspace.blocks.blocks[0].inputs.BODY.block.fields.PLACE = 'png_0000000000000000'; },
    f => { f.manifest.version = 1; },
  ]) {
    const next = JSON.parse(original);
    change(next);
    await assert.rejects(readProject(B, JSON.stringify(next), decode), /asset|bundle/);
    assert.equal(saveBundle(B, live), original);
  }
  const old = readFileSync(new URL('../../examples/story/alaas.taasbundle', import.meta.url), 'utf8');
  assert.deepEqual((await readProject(B, old)).workspace, readBundle(B, old));
  const upgraded = JSON.parse(old);
  upgraded.manifest.builtins[0] = 'оонньуу@2';
  assert.equal(saveBundle(B, workspace(t, readBundle(B, old))), JSON.stringify(upgraded));
  assets.dispose();
});
