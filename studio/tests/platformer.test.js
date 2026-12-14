import test from 'node:test';
import assert from 'node:assert/strict';
import * as Blockly from 'blockly';
import { gameFrame } from '../src/game/frame.js';
import { previewLevel } from '../src/game/preview.js';
import { playGameSound, playGameSounds } from '../src/game/sound.js';

globalThis.window = { Blockly };
const { registerTaasBlocks } = await import('../src/blockly/blocks.js');
const { createTaasGenerator } = await import('../src/blockly/generator.js');
registerTaasBlocks();

test('Платформы, касание, координаты и звук генерируют корректный код Taas', t => {
  const ws = new Blockly.Workspace();
  t.after(() => ws.dispose());
  const g = createTaasGenerator();

  const platform = ws.newBlock('taas_game_platform');
  assert.equal(g.blockToCode(platform), 'о.платформа(0, 0, 0, 0)\n');

  const sound = ws.newBlock('taas_game_sound');
  assert.equal(g.blockToCode(sound), 'о.тыас("монета")\n');
  sound.setFieldValue('кыайыы', 'SOUND');
  assert.equal(g.blockToCode(sound), 'о.тыас("кыайыы")\n');

  const touching = ws.newBlock('taas_game_touching');
  assert.equal(g.blockToCode(touching)[0], 'о.таарыйар(1)');
  touching.setFieldValue('0', 'TARGET');
  assert.equal(g.blockToCode(touching)[0], 'о.таарыйар(0)');

  assert.equal(g.blockToCode(ws.newBlock('taas_game_x'))[0], 'о.x()');
  assert.equal(g.blockToCode(ws.newBlock('taas_game_y'))[0], 'о.y()');
  assert.equal(g.blockToCode(ws.newBlock('taas_game_grounded'))[0], 'о.сиргэ_дуо()');
});

test('Превью и адаптер кадра переносят платформы и звуки без сбоев в Node', () => {
  const state = {
    blocks: {
      blocks: [{
        type: 'taas_on_start', id: 's1',
        inputs: {
          BODY: {
            block: {
              type: 'taas_game_scene', id: 'sc',
              inputs: {
                X: { shadow: { type: 'taas_number', fields: { NUM: 60 } } },
                Y: { shadow: { type: 'taas_number', fields: { NUM: 220 } } },
              },
              next: {
                block: {
                  type: 'taas_game_platform', id: 'p1',
                  inputs: {
                    X: { shadow: { type: 'taas_number', fields: { NUM: 100 } } },
                    Y: { shadow: { type: 'taas_number', fields: { NUM: 200 } } },
                    WIDTH: { shadow: { type: 'taas_number', fields: { NUM: 120 } } },
                    HEIGHT: { shadow: { type: 'taas_number', fields: { NUM: 16 } } },
                  },
                  next: {
                    block: {
                      type: 'taas_game_sound', id: 'snd',
                      fields: { SOUND: 'монета' },
                    },
                  },
                },
              },
            },
          },
        },
      }],
    },
  };
  const preview = previewLevel(state);
  assert.deepEqual(preview.platforms, [{ x: 100, y: 200, width: 120, height: 16 }]);

  const adapted = gameFrame({
    x: 60, y: 220,
    platforms: preview.platforms,
    sounds: ['монета', 'ыстан'],
  });
  assert.deepEqual(adapted.platforms, preview.platforms);
  assert.deepEqual(adapted.sounds, ['монета', 'ыстан']);

  // Headless safety: never throws without Web Audio.
  playGameSound('монета');
  playGameSounds(adapted.sounds);
});
