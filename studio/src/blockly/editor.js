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
import { registerVariablesUI, VARIABLES_CATEGORY } from './variables.js';
import { registerFunctionsUI, FUNCTIONS_CATEGORY } from './functions.js';
import { registerFoldersUI } from './folders.js';
import { mountFolderBar } from '../ui/folder-bar.js';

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

  registerVariablesUI(B, workspace, t);
  registerFunctionsUI(B, workspace, t);
  registerFoldersUI(B, workspace, t);
  const folderBar = mountFolderBar({ B, workspace, t });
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
    const layoutOnly = event.type === 'taas_folders' ||
      (event.type === B.Events.BLOCK_MOVE && !event.oldParentId && !event.newParentId);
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
    fitBlocks(workspace);
    // FINISHED_LOADING schedules one read after deserialization. Cancel old
    // diagnostics immediately, even when both projects emit identical text.
    program.reset();
  }

  function fitBlocks(ws) {
    const base = 0.86;
    ws.setScale(base);
    const metrics = ws.getMetrics?.();
    const box = ws.getBlocksBoundingBox?.();
    if (metrics && box && metrics.viewWidth > 80 && metrics.viewHeight > 80) {
      const contentW = box.right - box.left;
      const contentH = box.bottom - box.top;
      if (contentW > 0 && contentH > 0) {
        const fitW = (metrics.viewWidth - 40) / contentW;
        const fitH = (metrics.viewHeight - 40) / contentH;
        const next = Math.max(0.62, Math.min(base, Math.min(fitW, fitH)));
        ws.setScale(Math.round(next * 100) / 100);
        ws.scroll(-Math.round(box.left * ws.scale) + 18, -Math.round(box.top * ws.scale) + 16);
        return;
      }
    }
    ws.scroll(8, 8);
  }

  function translate() {
    applyBlocklyMsg(B, document.documentElement.lang);
    const tb = workspace.getToolbox?.();
    const custom = tb?.getSelectedItem?.()?.getToolboxItemDef?.()?.custom;
    if (custom === VARIABLES_CATEGORY || custom === FUNCTIONS_CATEGORY) {
      tb.refreshSelection();
    }
    palette.translate();
    folderBar.translate();
    diagnostics.render();
  }

  return {
    workspace, generator, edits, toolbox: TOOLBOX, load, read: program.read, translate,
    running: on => folderBar.running(on),
  };
}
