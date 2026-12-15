import { mountEditor } from './blockly/editor.js';
import { PRESETS } from './blockly/presets.js';
import { mountStageInput } from './game/input.js';
import { mountStagePanel } from './game/panel.js';
import { mountSpriteInspector } from './game/sprite-inspector.js';
import { mountModulePicker } from './modules/compiled.js';
import { ProjectAssets } from './project/assets.js';
import { mountProject } from './project/files.js';
import { createRuntime } from './runtime/client.js';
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
const stage = mountStagePanel(t, id => assets.get(id));
// A read-only view of what the stage shows, for tests and debugging.
window.taasStage = () => structuredClone(stage.state());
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
const session = createRunSession({
  runtime, input: mountStageInput(stage.pick, stage.locate), stage, output, t,
  status(mode, stop) {
    controls.status(mode, stop);
    sprites.running(mode === 'running');
    project.assetsChanged();
  },
});
const modules = mountModulePicker({
  B, generator, workspace, toolbox, runtime, t, isBusy: session.busy,
  open: state => open('module', state), onError: output.error,
});
const project = mountProject({
  B, workspace, open, t, toast: controls.toast, sprites, isBusy: session.busy,
  onAssets: sprites.choices,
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
      'pixelSizeError', 'pixelFileError', 'pixelDuplicateImage'].includes(error.message)
      ? error.message : 'bundleInvalid';
    output.error(t(key));
  },
});

// Finish the workspace transaction before touching the draft or current run.
function open(name, state = PRESETS[name], imported, opener, stem, draft) {
  return project.switchWhenSafe(() => apply(name, state, imported, stem, draft), opener);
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
  return true;
}

controls.bind({
  open, read: editor.read, edits: editor.edits, files: project, copyFeedback: inspector.feedback,
  stop() { session.stop(); sprites.refresh(); },
  run() {
    project.cancelOpen();
    modules?.cancelPending();
    return session.run(editor.read(), modules?.prepare);
  },
  onLanguage() {
    layout.translate();
    project.display();
    editor.translate();
    inspector.translate();
    stage.translate(session.playing());
    if (!session.busy()) sprites.refresh(false);
  },
});
open('coins');
