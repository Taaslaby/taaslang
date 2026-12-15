# AGENTS.md — TaasLang & Таас Блок (Studio)

## 1. Правило № 1 по языку саха: используй готовые токены, не выдумывай слова

Все видимые тексты интерфейса Studio живут в двух синхронных JSON-словарях:
- `studio/src/lang/sah.json` — эталон на языке саха (`ui`, `tokens`, `blockly`, `tooltips`);
- `studio/src/lang/ru.json` — параллельный русский словарь с тем же набором ключей.

**Запрещено** хардкодить строки на саха прямо в JS-модулях или придумывать перевод на лету, не проверив словарь.

### Как пользоваться готовыми саха-токенами

В обоих словарях есть раздел `"tokens"` — проверенная база терминов на все типовые случаи интерфейса и редакторов.
Функция `t(key)` в Studio и `data-i18n*` в HTML ищут ключ сначала в `ui`, а затем в `tokens`.

#### В HTML (`studio/index.html`)
```html
<button type="button" data-i18n="action.save">Уур</button>
<button type="button" data-i18n-title="editor.grid" data-i18n-aria="editor.grid">...</button>
```
Начальный текст внутри тега должен совпадать со значением из `sah.json`.

#### В JavaScript (`studio/src/...`)
```js
import { tok, resolveText, blockTip } from '../lang/messages.js';

// Через t(key), проброшенный из mountControls():
btn.textContent = t('action.duplicate'); // → "Хос оҥор" / "Дублировать"
tip = t('editor.fit');                   // → "Түннүккэ батар" / "Вписать в окно"

// Напрямую из messages.js (учитывает текущий язык document.documentElement.lang):
label.textContent = tok('status.saved');       // → "Уурулунна" / "Сохранено"
title.textContent = resolveText('game.world'); // → "Эйгэ" / "Мир"

// Подсказка Blockly-блока:
tooltip: blockTip('onStart'),
```

### Каталог готовых токенов (`tokens` в `sah.json` / `ru.json`)

Перед добавлением новой строки сначала ищи готовый ключ по префиксу:

| Префикс | Назначение | Примеры ключей |
|---|---|---|
| `action.*` | Кнопки и действия | `action.open`, `action.save`, `action.saveCopy`, `action.cancel`, `action.confirm`, `action.apply`, `action.add`, `action.edit`, `action.rename`, `action.delete`, `action.clear`, `action.undo`, `action.redo`, `action.duplicate`, `action.select`, `action.deselect`, `action.replace`, `action.lock`, `action.unlock`, `action.show`, `action.hide`, `action.enable`, `action.disable` |
| `nav.*` | Меню и разделы | `nav.file`, `nav.edit`, `nav.view`, `nav.tools`, `nav.settings`, `nav.project`, `nav.examples`, `nav.templates`, `nav.library`, `nav.modules`, `nav.docs` |
| `editor.*` | Редакторы (код, блоки, пиксель-арт, анимация) | `editor.canvas`, `editor.workspace`, `editor.tree`, `editor.properties`, `editor.grid`, `editor.zoomIn`, `editor.zoomOut`, `editor.fit`, `editor.layer`, `editor.layers`, `editor.layerUp`, `editor.layerDown`, `editor.layerDuplicate`, `editor.frame`, `editor.timeline`, `editor.animation`, `editor.pencil`, `editor.brush`, `editor.eraser`, `editor.fill`, `editor.fillInside`, `editor.line`, `editor.rect`, `editor.rectFrame`, `editor.circle`, `editor.eyedropper`, `editor.move`, `editor.hand`, `editor.flipX`, `editor.flipY`, `editor.opacity`, `editor.colour` |
| `game.*` | Игровой движок и сцена | `game.scene`, `game.world`, `game.camera`, `game.object`, `game.objects`, `game.sprite`, `game.sprites`, `game.player`, `game.enemy`, `game.platform`, `game.wall`, `game.costume`, `game.prefab`, `game.parent`, `game.children`, `game.tag`, `game.tags`, `game.hitbox`, `game.physics`, `game.gravity`, `game.solid`, `game.angle`, `game.width`, `game.height`, `game.score`, `game.run`, `game.stop`, `game.pause`, `game.event`, `game.signal`, `game.sensor` |
| `media.*` | Ассеты, картинки, звук | `media.assets`, `media.image`, `media.sound`, `media.music`, `media.font`, `media.volume`, `media.mute`, `media.loop`, `media.play`, `media.record` |
| `input.*` | Ввод и направления | `input.keyboard`, `input.mouse`, `input.key`, `input.mouseButton`, `input.click`, `input.drag`, `input.left`, `input.right`, `input.up`, `input.down`, `input.space` |
| `status.*` | Состояния | `status.ready`, `status.loading`, `status.saving`, `status.saved`, `status.unsaved`, `status.modified`, `status.running`, `status.paused`, `status.stopped`, `status.done`, `status.empty`, `status.used`, `status.unused`, `status.error`, `status.warning`, `status.success` |
| `dialog.*` | Диалоги и подтверждения | `dialog.unsaved`, `dialog.discard`, `dialog.deleteConfirm`, `dialog.replaceConfirm`, `dialog.enterName`, `dialog.chooseFile`, `dialog.dropFile` |
| `error.*` | Типовые ошибки | `error.generic`, `error.notFound`, `error.invalidName`, `error.nameTaken`, `error.tooLarge`, `error.limitReached`, `error.unsupported`, `error.invalidFile`, `error.emptyField`, `error.outOfRange`, `error.duplicate`, `error.cycle` |
| `unit.*` | Единицы измерения | `unit.px`, `unit.percent`, `unit.deg`, `unit.sec`, `unit.ms`, `unit.fps`, `unit.kib`, `unit.mib` |
| `theme.*` | Тема и язык | `theme.appearance`, `theme.light`, `theme.dark`, `theme.language`, `theme.sakha`, `theme.russian` |

### Если нужной фразы нет в `tokens`

1. Если это короткий общий термин (пригодится в других экранах) — добавь его в `tokens` в **оба** файла (`sah.json` и `ru.json`).
2. Если это специфическая строка одного виджета — добавь ключ в `ui` (или `tooltips` для Blockly) в **оба** файла, опираясь на уже принятые слова из `tokens`.
3. Для игровых команд `оонньуу` источник истины — `crates/taas-studio-runtime/src/game/descriptor.rs` (из него синхронизируется `studio/src/modules/game.json`).
4. Модули библиотеки живут в папках `modules/<имя>/` (код `.taas`, `module.json` с блоками, `icon.svg`); формат — в `modules/README.md`; проверка одной папки — `node studio/scripts/modules.js --folder <папка>`. После правок запускай `npm --prefix studio run modules:build`: `studio/src/modules/library.json` генерируется, руками его не править.

### Глоссарий и частые ошибки саха (проверяй перед правкой)

| Правильно (используй) | Неправильно (не используй) | Смысл |
|---|---|---|
| `бырайыак` (`бырайыакка`, `бырайыагы`) | `проект` | проект |
| `файл` (`файлы`, `файлга`) | `билэ` (`билэни`, `билэҕэ`) | файл (единый стиль Studio) |
| `Объектар`, `Спрайтар`, `Скриптэр` | `Объекттар`, `Спрайттар`, `Скрипттар` | без удвоения `-тт-` и с правильным сингармонизмом |
| `Сиэккэ` | `Сиэтим` | сетка (grid) |
| `Түннүккэ батар` | `Түннүккэ баатыр` | вписать в окно (`баатыр` = богатырь!) |
| `Слойу хос оҥор` / `Хос оҥор` | `төгүллээ` | дублировать (`төгүллээ` = умножить!) |
| `Талыыны уһул` | `Талбыттан тахс` | снять выделение (`тахс` — не слово; правильно `таҕыс`) |
| `Бастаан` | `Баста` | сначала |
| `Слойу холбоо уонна хойуутун улаатыннар` | `холбуу ... лаппат` | включить и увеличить плотность |
| `Кырата биир ...` | `Биир да ...` | хотя бы один (`биир да` — только в отрицании!) |
| `Үөһэ` / `Аллараа` | `Үөһээ` / `Аллара` | вверх / вниз |
| `Кэтитэ` / `Үрдүгэ` | `Киэҥэ` | ширина / высота |
| `Харандаас`, `Сурааһын`, `Сотуур` | `Карандаш`, `Линия` | инструменты рисования |
| `Толор` (заливка) / `Иһин өҥнөө` (закрасить) | два одинаковых `Өҥнөө` | различать инструмент и галочку |
| `Копиятын уур` | `Куоппуйаны уур` | сохранить копию (единый стиль) |
| `Кэтээһин` | `Билээччи` | сенсоры (`билээччи` = знахарь) |
| `тыытыллыбат` | `тыытыллабат` | константа (сингармонизм) |
| `көнө түөрт муннук` | `көнө муннук` | прямоугольник (`көнө муннук` = угол 90°) |
| `тимэх` / `кутуйах тимэҕэ` | `клавиша` / `кнопка` / `мышь` | клавиша / кнопка мыши |
| `сцена` | `сахна` | сцена |
| `соппутуойунан`, `устуруокаҕа` | `запятойынан`, `строкаҕа` | через запятую, в строке |
| `Хатаа` | `Халаа` | заблокировать (`халаа` = ограбить!) |
| `Хотторуу` | `Хотуу` | поражение (`хотуу` = победа!) |
| `Олохтоо` | `Туттун` | применить (`туттун` = воздержись!) |

Автоматическая проверка ключей, ссылок `data-i18n*`/`blockTip(...)` и запрещённых сломанных слов находится в `studio/tests/i18n.test.js`.

---

## 2. Проверка и сборка

После правок в словарях, интерфейсе или Rust-рантайме запускай:

```bash
# Тесты Studio (включая проверку словарей и саха-линт i18n.test.js)
npm --prefix studio test

# Сборка WASM и обновление studio/dist
npm --prefix studio run build:wasm

# Rust-тесты лексера и игрового рантайма (если трогали crates/)
cargo test -p taas-frontend -p taas-studio-runtime --locked

# Браузерные WASM-тесты (при изменении UI / рендера / рантайма)
npm --prefix studio run test:wasm

# Локальный сервер для проверки studio/dist (по умолчанию http://127.0.0.1:7430)
node studio/scripts/serve-wasm.js
```
