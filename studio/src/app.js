import { mountEditor } from './blockly/editor.js';
import { PRESETS } from './blockly/presets.js';
import { mountStageInput } from './game/input.js';
import { mountOscilloscope } from './game/oscilloscope.js';
import { mountStagePanel } from './game/panel.js';
import { mountSpriteInspector } from './game/sprite-inspector.js';
import { mountModulePicker } from './modules/compiled.js';
import { mountLibraryMenu } from './modules/library-menu.js';
import { registeredModules } from './modules/registry.js';
import { ProjectAssets } from './project/assets.js';
import { createMediaAudio } from './project/media-audio.js';
import { exportStandaloneHtml } from './project/export-html.js';
import { mountProject } from './project/files.js';
import { createRuntime } from './runtime/client.js';
import { mountDebugger } from './ui/debugger.js';
import { sameDebugProgram } from './runtime/debug-map.js';
import { createRunSession } from './runtime/session.js';
import { mountControls } from './ui/controls.js';
import { mountInspector } from './ui/inspector.js';
import { mountSidebar } from './ui/sidebar.js';
import { mountValuePicker } from './ui/value-picker.js';
import { mountLayout } from './ui/layout.js';

const B = window.Blockly;
const runtime = createRuntime(document.documentElement.dataset.runtime === 'wasm');
const controls = mountControls();
const { t } = controls;
let assets = new ProjectAssets();
const mediaAudio = createMediaAudio({ assets: () => assets, error: key => controls.toast(t(key)) });
const stage = mountStagePanel(t, id => assets.get(id), mediaAudio);
const scope = mountOscilloscope({ t });
// Read-only views of stage and oscilloscope, for tests and debugging.
window.taasStage = () => structuredClone(stage.state());
window.taasScope = () => structuredClone(scope.state());
const sidebar = mountSidebar();
const inspector = mountInspector({ closeStage: stage.close, t });
const { output } = inspector;
const editor = mountEditor({ B, runtime, t, display: inspector.source });
const { workspace, generator, toolbox } = editor;
mountValuePicker({ B, workspace, t });
const layout = mountLayout({ t, resize: () => B.svgResize(workspace) });

const sprites = mountSpriteInspector({ B, workspace, stage, t, showScene() {
  sidebar.show('scene');
  inspector.showScene();
} });
const debugView = mountDebugger({
  workspace, t, assetName: sprites.costumeName,
  launch: () => launch(true), toggle: () => session.toggle(), step: () => session.step(),
});
const session = createRunSession({
  debugView, mediaAudio,
  runtime, input: mountStageInput(stage.pick, stage.locate), stage, output, t,
  status(mode, stop) {
    controls.status(mode, stop);
    debugView.setBusy(mode === 'running');
    sprites.running(mode === 'running');
    project.assetsChanged();
  },
});
const modules = mountModulePicker({
  B, generator, workspace, toolbox, runtime, t, isBusy: session.busy,
  open: state => open('module', state), onError: output.error,
});
const library = mountLibraryMenu({
  workspace, toolbox, t, toast: controls.toast, isBusy: session.busy,
  open: state => open('module', state),
});
const project = mountProject({
  B, workspace, open, t, toast: controls.toast, sprites, isBusy: session.busy,
  mediaAudio,
  modules,
  onExportHtml(title) {
    const program = editor.read();
    return exportStandaloneHtml({
      title, program, assets,
      // Only the connected .taasm files this program really imports.
      modules: registeredModules().filter(m => program.code.includes('киллэр "' + m.info.name + '"')).map(m => m.bytes),
      lang: document.documentElement.lang, t, toast: controls.toast,
      onError(err) { output.error(t(['exportHtmlNoWasm', 'exportHtmlEmpty'].includes(err.message) ? err.message : 'exportHtmlNoWasm')); },
    });
  },
  onAssets() { sprites.choices(); editor.read(); },
  onApply(state) {
    session.stop();
    stage.preview(state);
    sprites.refresh(false);
  },
  onError(error) {
    if (error.message.startsWith('moduleReconnect:')) {
      const name = error.message.slice('moduleReconnect:'.length);
      output.error(t('moduleReconnect') + ' «' + name + '.taasm»');
      return;
    }
    const key = ['bundleVersion', 'bundleLarge', 'bundleExternal', 'assetInvalid',
      'bundleLegacy', 'bundleLegacyCostume', 'bundleLegacyLimit', 'bundleLegacyTarget', 'bundleUnknownBlock',
      'assetLarge', 'assetFull', 'assetMissing', 'assetObjectLocked', 'assetDropOutside', 'assetDropOne',
      'mediaWavInvalid', 'mediaWavLarge', 'mediaNameInvalid', 'mediaNameTaken', 'mediaAudioUnavailable',
      'mediaAnimationInvalid', 'mediaNeedPictures', 'mediaMissing', 'mediaFull', 'mediaInsertStale', 'mediaInsertUnavailable',
      'pixelSizeError', 'pixelFileError', 'pixelDuplicateImage'].includes(error.message)
      ? error.message : 'bundleInvalid';
    output.error(t(key));
  },
});

// Finish the workspace transaction before touching the draft or current run.
function open(name, state = PRESETS[name], imported, opener, stem, draft, commit) {
  const load = () => apply(name, state, imported, stem, draft);
  return project.switchWhenSafe(commit ? () => commit(load) : load, opener);
}

function apply(name, state, imported, stem, draft) {
  // A built-in example replaces blocks only. New sheet, file, module
  // example and restored draft instead receive their own asset list.
  const next = imported ?? (name === 'empty' || name === 'module' ? new ProjectAssets() : assets);
  editor.load(state, next);
  modules?.cancelPending();
  session.stop();
  if (assets !== next) {
    assets.dispose();
    assets = next;
  }
  project.loaded(name, stem, draft);
  stage.preview(state);
  sidebar.show('scene');
  sprites.loaded();
  project.assetsChanged();
  inspector.reset();
  controls.preset(name);
  if (name === 'music') scope.open(true);
  return true;
}

function launch(trace = false) {
  project.cancelOpen();
  modules?.cancelPending();
  const program = editor.read();
  if (program.code.includes('киллэр "синтез"') || program.code.includes('киллэр "дорҕоон"')) {
    scope.open(true);
  }
  return session.run(program, modules?.prepare, trace);
}

// Stop a debug snapshot on real program changes, not on viewport motion,
// selection or layout-only edits. Equal text alone is insufficient: replacing
// a block by an identical one changes the source map's stable block ID.
let checkingDebug = false;
workspace.addChangeListener(event => {
  if (event.isUiEvent || !session.debugSource() || checkingDebug) return;
  checkingDebug = true;
  queueMicrotask(() => {
    checkingDebug = false;
    const source = session.debugSource();
    if (source && !sameDebugProgram(source, editor.read())) {
      session.stop();
      sprites.refresh();
      controls.toast(t('debugChanged'));
    }
  });
});

controls.bind({
  open, read: editor.read, edits: editor.edits, files: project, copyFeedback: inspector.feedback,
  stop() { session.stop(); sprites.refresh(); },
  run() { return launch(); },
  onLanguage() {
    layout.translate();
    debugView.translate();
    project.display();
    editor.translate();
    library.translate();
    inspector.translate();
    scope.translate();
    stage.translate(session.playing());
    if (!session.busy()) sprites.refresh(false);
  },
});
open('coins');
