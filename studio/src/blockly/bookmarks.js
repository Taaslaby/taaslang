import { sceneOf } from '../game/scene-store.js';
import { foxImage } from '../game/fox.js';
import { assetsFor } from './asset-fields.js';
import { paintSprite, spriteSize } from '../game/sprites.js';

import { isSpriteHat } from '../modules/game.js';
export { isSpriteHat };

const portraits = new WeakMap(); // SVG image per rendered hat
const costumes = new WeakMap();  // headless validation never shares editor art
const thumbnails = new WeakMap();
const builtins = new Map();

// A bounded local PNG painted once per decoded costume, not per block,
// pointer move or game frame. Built-ins use exactly the stage artwork.
function thumbnail(owner, image, costume) {
  const cache = image ? thumbnails : builtins;
  const key = image || (costume === 'coin' ? 'coin' : 'tree');
  if (!cache.has(key)) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 96;
    const ctx = canvas.getContext('2d');
    const scale = canvas.width / spriteSize(owner);
    ctx.translate(48, 48);
    ctx.scale(scale, scale);
    paintSprite(ctx, { id: owner, costume, x: 0, y: 0 }, image);
    cache.set(key, canvas.toDataURL('image/png'));
  }
  return cache.get(key);
}

function refresh(block) {
  const image = portraits.get(block);
  if (!image) return;
  const owner = Number(block.getFieldValue('OWNER'));
  const workspace = block.workspace.targetWorkspace ?? block.workspace;
  const costume = costumes.get(workspace)?.get(owner);
  const href = thumbnail(owner, assetsFor(workspace)?.get(costume)?.image ?? foxImage(costume), costume);
  if (image.getAttribute('href') !== href) image.setAttribute('href', href);
}

// The portrait is a child of the real measured block. Its underlying
// yellow path owns all pointer hits, even inside the window.
export function drawBookmark(B, block, { x, width, height, art }) {
  if (!portraits.has(block)) {
    const create = B.utils.dom.createSvgElement;
    const group = create('g', {
      'class': 'taas-bookmark', 'pointer-events': 'none', 'aria-hidden': 'true',
      'transform': 'translate(' + (x + width / 2) + ', ' + (height / 2 + 5) + ')',
    }, block.getSvgRoot());
    const edge = art + 4;
    create('rect', { x: -edge / 2, y: -edge / 2, width: edge, height: edge, rx: 5 }, group);
    const image = create('image', { x: -art / 2, y: -art / 2, width: art, height: art }, group);
    portraits.set(block, image);
  }
  refresh(block);
}

// One pass over straight-line initialization when the editor regenerates
// the program. Last assignment wins. Never run expressions to paint a hat.
export function syncBookmarks(workspace, blocks) {
  const looks = new Map(sceneOf(workspace).nodes.map(n => [n.id, n.costume]));
  const starts = blocks.filter(b => b.type === 'taas_on_start' && b.isEnabled());
  if (starts.length === 1) {
    for (let b = starts[0].getInputTargetBlock('BODY'); b; b = b.getNextBlock()) {
      if (!b.isEnabled()) continue;
      if (b.type === 'taas_game_sprite') looks.set(Number(b.getFieldValue('INDEX')), b.getFieldValue('ASSET'));
    }
  }
  costumes.set(workspace, looks);
  for (const block of blocks) if (isSpriteHat(block)) refresh(block);
  const flyout = workspace.getFlyout()?.getWorkspace();
  for (const block of flyout?.getTopBlocks(false) ?? []) if (isSpriteHat(block)) refresh(block);
}
