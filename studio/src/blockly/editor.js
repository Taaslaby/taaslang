import { assetsFor, useAssets } from './asset-fields.js';
import { applyBlocklyMsg } from '../lang/messages.js';
import { mountDiagnostics } from '../diagnostics/panel.js';
import { registerTaasBlocks, syncSakhaMorphology, TOOLBOX, createTaasTheme } from './blocks.js';
import { createTaasGenerator, generateTaasProgram } from './generator.js';
import { labelledToolbox, mountPalette } from './palette.js';
import { createEditActions } from './edit-actions.js';
import { createProgram } from './program.js';
import { themeValue } from './theme.js';
import { registerInkRenderer } from './ink-renderer.js';
import { syncBookmarks } from './bookmarks.js';

export function mountEditor({ B, runtime, t, display }) {
  applyBlocklyMsg(B, document.documentElement.lang);
  registerTaasBlocks();
  const generator = createTaasGenerator();

  const workspace = B.inject('blockly-div', {
    toolbox: labelledToolbox(TOOLBOX),
    renderer: registerInkRenderer(B),
    media: new URL('../../node_modules/blockly/media/', import.meta.url).href,
    theme: createTaasTheme(),
    grid: { spacing: 24, length: 2, colour: themeValue('workspace-grid'), snap: true },
    zoom: { controls: true, wheel: true, startScale: 0.86, maxScale: 1.8, minScale: 0.5 },
    trashcan: true,
    move: { scrollbars: true, drag: true, wheel: true },
  });

  document.addEventListener('taas:appearance', () => workspace.setTheme(createTaasTheme()));

  const edits = createEditActions(B, workspace);
  const palette = mountPalette(document.getElementById('blockly-div'), workspace, t);
  // Language and toolbar changes can resize the workspace without window.resize.
  new ResizeObserver(() => B.svgResize(workspace)).observe(document.getElementById('blockly-div'));

  const diagnostics = mountDiagnostics({ B, workspace, runtime, t });
  const program = createProgram({
    diagnostics, display,
    highlight: (code, signal) => runtime.request('highlight', code, signal),
    order: () => JSON.stringify(workspace.getTopBlocks(true).map(b => b.id)),
    generate() {
      const blocks = workspace.getAllBlocks(false);
      syncSakhaMorphology(workspace, blocks);
      syncBookmarks(workspace, blocks);
      return generateTaasProgram(workspace, generator, blocks, true);
    },
  });
  workspace.addChangeListener(event => {
    if (event.isUiEvent) return;
    const layoutOnly = event.type === B.Events.BLOCK_MOVE && !event.oldParentId && !event.newParentId;
    program.change(layoutOnly);
  });

  function load(state, assets) {
    const serializer = B.serialization.workspaces;
    const previous = serializer.save(workspace);
    const previousAssets = assetsFor(workspace);
    useAssets(workspace, assets);
    try {
      serializer.load(state, workspace);
    } catch (error) {
      useAssets(workspace, previousAssets);
      serializer.load(previous, workspace);
      throw error;
    }
    workspace.clearUndo();
    edits.reset();
    workspace.scroll(8, 8);
    // FINISHED_LOADING schedules one read after deserialization. Cancel old
    // diagnostics immediately, even when both projects emit identical text.
    program.reset();
  }

  function translate() {
    applyBlocklyMsg(B, document.documentElement.lang);
    palette.translate();
    diagnostics.render();
  }

  return { workspace, generator, edits, toolbox: TOOLBOX, load, read: program.read, translate };
}
