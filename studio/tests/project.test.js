import test from 'node:test';
import assert from 'node:assert/strict';
import { createSession, DRAFT_KEY } from '../src/project/session.js';
import { localProject, projectTitle, readLocalProject, sameTitle, suggestCopy } from '../src/project/title.js';
import { checkManifest, encodeProject, MAX_BYTES, MAX_PROJECT_BYTES, parseProject } from '../src/project/bundle-format.js';
import { requireModules } from '../src/modules/registry.js';

test('Старый черновик: перенос не перезаписывает слот, правка обновляет только свою копию', () => {
  let slot = 'old';
  const session = createSession(() => ({ getItem: () => slot, setItem: (_, value) => { slot = value; } }));
  assert.equal(session.start('new', 'old').continue, false);
  session.change('new');
  assert.equal(slot, 'old');
  assert.equal(session.change('edited').dirty, false);
  assert.equal(slot, 'edited');
  slot = 'other-tab';
  assert.equal(session.start('new', 'old').continue, true);
  assert.equal(session.change('edited-again').replace, true);
  assert.equal(slot, 'other-tab');
});

test('Панель: экспорт текста подключается без Blockly, проекта, DOM и Worker', async () => {
  assert.equal(typeof (await import('../src/ui/controls.js')).mountControls, 'function');
});

test('v2: лимит тела в UTF-8 одинаков для модулей без PNG и вместе с PNG', () => {
  const modules = [{ name: 'икки', fingerprint: 'a'.repeat(64) }];
  const required = { story: false, modules };
  // Only test the JSON envelope here; Blockly and image validation have their own suites.
  const workspace = { text: '' };
  const left = MAX_BYTES - Buffer.byteLength(encodeProject(workspace, required));
  workspace.text = 'я'.repeat(Math.floor(left / 2)) + 'x'.repeat(left % 2);
  assert.equal(Buffer.byteLength(encodeProject(workspace, required)), MAX_BYTES);
  for (const records of [[], [{ data: 'A'.repeat(4096) }]]) {
    const text = encodeProject(workspace, required, records);
    assert.equal(Buffer.byteLength(text) > MAX_BYTES, !!records.length);
    const file = parseProject(text);
    checkManifest(file, required, records);
    file.workspace.text += 'x';
    assert.throws(() => checkManifest(parseProject(JSON.stringify(file)), required, records), /bundleLarge/);
    assert.throws(() => encodeProject(file.workspace, required, records), /bundleLarge/);
  }
  const huge = [{ data: 'A'.repeat(MAX_PROJECT_BYTES) }];
  assert.throws(() => encodeProject({ text: '' }, required, huge), /bundleLarge/);
  assert.throws(() => parseProject(' '.repeat(MAX_PROJECT_BYTES + 1)), /bundleLarge/);
});

test('Ссылки на модули: некорректный список не вызывает запрос на переподключение', () => {
  const ref = { name: 'икки', fingerprint: 'a'.repeat(64) };
  assert.throws(() => requireModules([ref]), /moduleReconnect:икки/);
  for (const refs of [[ref, ref], [ref, {}], [{ ...ref, other: 1 }], [{ ...ref, name: '../икки' }],
    [{ ...ref, fingerprint: 'a' }], [{ ...ref, fingerprint: [ref.fingerprint] }]]) {
    assert.throws(() => requireModules(refs), /bundleInvalid/);
  }
});


test('Файл: Unicode, предельная длина, путь, специмена и расширение', () => {
  assert.equal(projectTitle('  Саһыл ҕҥөһү.TAASBUNDLE '), 'Саһыл ҕҥөһү');
  assert.ok(sameTitle('САҺЫЛ.taasbundle', 'Саһыл'));
  assert.ok(sameTitle('й', 'и\u0306'));
  const long = '🙂'.repeat(48);
  assert.equal(projectTitle(long), long);
  assert.equal([...suggestCopy(long, 'копия')].length, 48);
  assert.ok(!sameTitle(long, suggestCopy(long, 'копия')));
  for (const invalid of [undefined, ' ', '...', '..', '.taasbundle', 'a.', '../foo', 'a\\b', 'C:x',
    'LPT1.foo', 'COM²', 'AUX', 'nul', 'имя|файла', 'a\u202Eb', 'a\n', 'x.taasbundle.taasbundle',
    'A.taas', long + 'b']) assert.equal(projectTitle(invalid), '', invalid);
});

test('Файл: имя только в локальном слоте; неизменный формат v1/v2', () => {
  for (const records of [[], [{ data: 'ABC' }]]) {
    const text = encodeProject({}, { story: false, modules: [] }, records);
    const name = 'Маҥан саһыл';
    assert.deepEqual(readLocalProject(text), { text, name: '' });
    const tagged = localProject(text, name);
    assert.deepEqual(readLocalProject(tagged), { text, name });
    assert.throws(() => parseProject(tagged), /bundleInvalid/);
    assert.throws(() => readLocalProject(localProject(text, '../test')), /bundleInvalid/);
  }
});

test('Файл: изменения относительно скачивания независимы от локальной записи и Undo', () => {
  const { session, contents } = slot();
  assert.equal(session.start('one').changed, false);
  const two = session.change('two');
  assert.equal(two.dirty, false);
  assert.equal(two.changed, true);
  assert.equal(contents(), 'two');
  assert.equal(session.downloaded('two').requested, true);
  assert.equal(session.change('three').changed, true);
  assert.equal(session.change('two').changed, false);
  assert.equal(session.start('one').requested, false);
});

function slot(initial = null) {
  let value = initial;
  let writes = 0;
  const storage = {
    getItem(key) { assert.equal(key, DRAFT_KEY); return value; },
    setItem(key, text) { assert.equal(key, DRAFT_KEY); writes++; value = text; },
  };
  return {
    session: createSession(() => storage), storage,
    contents: () => value, writes: () => writes,
  };
}

test('Черновик: загрузка примера не пишет; изменение и перенос сохраняются по одному разу', () => {
  const { session, contents, writes } = slot();
  session.start('170');
  session.change('170');
  assert.equal(writes(), 0);
  assert.equal(session.change('240').message, 'draftSaved');
  session.change('240/x72');
  session.change('240/x72');
  assert.equal(contents(), '240/x72');
  assert.equal(writes(), 2);
  assert.equal(session.state().dirty, false);
});

test('Черновик: другой проект не затирает старый, только явная замена или возврат', () => {
  const { session, contents, writes } = slot('coins');
  assert.equal(session.start('empty').continue, true);
  const conflict = session.change('jump');
  assert.ok(conflict.replace && conflict.continue && conflict.dirty);
  assert.equal(contents(), 'coins');
  const requested = session.downloaded('jump');
  assert.equal(requested.changed, false);
  assert.equal(requested.requested, true);
  assert.equal(requested.dirty, true, 'запрос скачивания не означает наличие файла на диске');
  assert.equal(contents(), 'coins');
  assert.equal(session.start(session.current()).continue, false);
  session.change('new-coins');
  assert.equal(contents(), 'new-coins');
  session.start('world');
  session.change('larger-world', true);
  assert.equal(contents(), 'larger-world');
  assert.equal(writes(), 2);
});

test('Черновик: другая вкладка меняет сохранение без потери данных в этой', () => {
  const { session, storage, contents } = slot('initial');
  session.start('initial');
  session.change('mine');
  storage.setItem(DRAFT_KEY, 'theirs');
  assert.equal(session.change('mine').dirty, true);
  assert.equal(session.change('another edit').message, 'draftProtected');
  assert.equal(contents(), 'theirs');
});

test('Черновик: недоступное хранилище, превышение квоты, неподдерживаемые блоки', () => {
  const blocked = createSession(() => { throw new Error('denied'); });
  blocked.start('base');
  assert.equal(blocked.change('edited').message, 'draftUnavailable');
  assert.equal(blocked.state().dirty, true);
  const { session, storage, contents } = slot('ok');
  session.start('ok');
  storage.setItem = () => { throw new Error('quota'); };
  assert.equal(session.change('edited').message, 'draftUnavailable');
  assert.equal(session.change(null).message, 'draftUnsupported');
  assert.equal(session.state().dirty, true);
  assert.equal(contents(), 'ok');
});

test('HTML-экспорт: автономный файл экранирует заголовок и безопасно встраивает код, WASM и ассеты', async () => {
  const { buildStandaloneHtml } = await import('../src/project/export-html.js');
  const html = buildStandaloneHtml({
    title: 'Саһыл <script>',
    code: 'суруй("</script>Сайылык")',
    usesGame: true,
    usesStory: false,
    wasmBase64: 'AGFzbQEAAAA=',
    images: { img_1: 'iVBORw0KGgo=' },
    sounds: { wav_1: 'UklGRg==' },
    lang: 'sah',
  });
  assert.ok(html.startsWith('<!DOCTYPE html>'));
  assert.ok(html.includes('<title>Саһыл &lt;script&gt; — TaasLang</title>'));
  assert.ok(html.includes('▶ Ыыт'));
  assert.ok(!html.includes('</script>Сайылык'));
  const match = html.match(/<script id="taas-game-data" type="application\/json">([\s\S]*?)<\/script>/);
  assert.ok(match, 'JSON data block must exist');
  const parsed = JSON.parse(match[1]);
  assert.equal(parsed.code, 'суруй("</script>Сайылык")');
  assert.equal(parsed.wasmBase64, 'AGFzbQEAAAA=');
  assert.equal(parsed.images.img_1, 'iVBORw0KGgo=');
  assert.equal(parsed.sounds.wav_1, 'UklGRg==');
});
