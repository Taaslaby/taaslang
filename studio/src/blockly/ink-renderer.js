import { drawBookmark, isSpriteHat } from './bookmarks.js';
import { themeValue } from './theme.js';

const renderer = 'taasInk';
const size = token => parseFloat(themeValue('component-editor-' + token));
const isEvent = block => isSpriteHat(block) || block.type === 'taas_on_start' || block.type === 'taas_on_tick' || block.type === 'taas_game_level';

// Slightly uneven free edges, with exact ends and no randomness or filters.
// Never alter a notch, socket, value shape, or connection offset.
function topEdge(from, to, y) {
  let path = '';
  for (let x = from, i = 0; x < to; i++) {
    const w = Math.min([38, 29, 42][i % 3], to - x);
    const lift = i % 2 ? .5 : .85;
    path += ` q ${w * .26} ${lift} ${w * .5} .38 Q ${x + .72 * w} ${y} ${x + w} ${y}`;
    x += w;
  }
  return path;
}

function heading(width, y, cut, tab) {
  let path = 'M0 ' + (y + 9) + ' Q.25 ' + y + ' 9 ' + y;
  let from = 9;
  if (tab) {
    const left = tab.x, right = left + tab.width;
    path += ' H' + (left - 2) + ' q2 0 2 -2' +
      ' Q' + (left + .45) + ' ' + (y / 2) + ' ' + left + ' 9 q.2 -9 9 -9' +
      ' Q' + (left + tab.width / 2) + ' .6 ' + (right - 9) + ' 0 q8.8 0 9 9' +
      ' Q' + (right - .45) + ' ' + (y / 2) + ' ' + right + ' ' + (y - 2) + ' q0 2 2 2';
    from = right + 2;
  }
  return path + topEdge(from, width - cut - 2, y) +
    ' q2 0 3 1 l' + (cut - 2) + ' ' + (cut - 2) + ' q1 1 1 3';
}

export function registerInkRenderer(B) {
  if (B.registry.hasItem(B.registry.Type.RENDERER, renderer)) return renderer;
  const tab = { x: size('bookmark-offset'), width: size('bookmark-width'),
    height: size('bookmark-height'), art: size('bookmark-art') };
  const cut = size('event-cut');

  class InkInfo extends B.zelos.RenderInfo {
    populateTopRow_() {
      super.populateTopRow_();
      if (!isSpriteHat(this.block_)) return;
      // Blockly 13 does not always retain "hat" from JSON styles. Use its
      // measurable Hat to reserve the real rise above the normal capline.
      const elements = this.topRow.elements;
      let hat = elements.find(e => B.blockRendering.Types.isHat(e));
      if (!hat) {
        hat = new B.blockRendering.Hat(this.constants_);
        elements.splice(1, 0, hat);
      }
      hat.ascenderHeight = hat.height = tab.height;
      hat.width = tab.x + tab.width;
    }
  }

  class InkDrawer extends B.zelos.Drawer {
    drawTop_() {
      const block = this.block_;
      const root = block.getSvgRoot();
      if (block.previousConnection && !block.outputConnection) root.classList.toggle('taas-command', true);
      if (!isEvent(block)) return super.drawTop_();
      root.classList.toggle('taas-event-head', true);
      const { startY, topRow } = this.info_;
      this.outlinePath_ += heading(topRow.width, startY, cut, isSpriteHat(block) ? tab : null);
      this.cutEnd = startY + cut + 2;
      if (isSpriteHat(block) && !this.info_.isInsertionMarker) drawBookmark(B, block, tab);
    }

    drawRightSideRow_(row) {
      const end = row.yPos + row.height;
      // The bevel already covers the otherwise straight first spacer.
      if (this.cutEnd && end <= this.cutEnd) return;
      if ((this.cutEnd || this.block_.previousConnection) && row.height > 18 &&
          !row.precedesStatement && !row.followsStatement && !this.info_.outputConnection) {
        const x = row.xPos + row.width;
        const start = Math.max(row.yPos, this.cutEnd ?? 0);
        this.outlinePath_ += ' Q' + (x - .85) + ' ' + (start + end) / 2 + ' ' + x + ' ' + end;
        return;
      }
      super.drawRightSideRow_(row);
    }

    drawLeft_() {
      if (!this.info_.outputConnection && (this.cutEnd || this.block_.previousConnection)) {
        const end = this.info_.startY + (this.cutEnd ? 9 : this.constants_.CORNER_RADIUS);
        const bottom = this.info_.bottomRow.baseline - this.constants_.CORNER_RADIUS;
        const count = Math.min(16, Math.ceil((bottom - end) / 44));
        for (let i = 1; i <= count; i++) {
          const y = bottom - (bottom - end) * i / count;
          this.outlinePath_ += ' Q' + (i % 2 ? .95 : .55) + ' ' + (y + (bottom - end) / count / 2) + ' 0 ' + y;
        }
      }
      super.drawLeft_();
    }
  }

  class InkRenderer extends B.zelos.Renderer {
    makeRenderInfo_(block) { return new InkInfo(this, block); }
    makeDrawer_(block, info) { return new InkDrawer(block, info); }
  }
  B.blockRendering.register(renderer, InkRenderer);
  return renderer;
}
