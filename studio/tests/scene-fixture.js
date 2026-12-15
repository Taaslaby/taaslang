// These files already contain object-era blocks but still carry the old
// catalogue number. Only this one version is expected to change on Save.
export function currentGameFixture(bytes) {
  const file = JSON.parse(bytes);
  if (!['оонньуу@1', 'оонньуу@2'].includes(file.manifest.builtins[0])) throw new Error('Unknown fixture catalogue');
  file.manifest.builtins[0] = 'оонньуу@2';
  return file;
}

// Minimal player-era workspace. No game catalogue or PNG required to
// construct it: the removed block types must not be registered again.
export function legacyFixture() {
  let seq = 0;
  const nextId = () => 'old-' + ++seq;
  const number = NUM => ({ shadow: { type: 'taas_number', fields: { NUM }, id: nextId() } });
  const scene = { type: 'taas_game_scene', id: nextId(), inputs: { X: number(176), Y: number(180) } };
  const skin = { type: 'taas_game_look', id: nextId(), fields: { ASSET: 'snowfox' } };
  const costume = { type: 'taas_game_costume', id: nextId(), fields: { OWNER: '0', ASSET: 'fox' } };
  const tree = { type: 'taas_game_sprite', id: nextId(), fields: { INDEX: '1', ASSET: 'default' },
    inputs: { X: number(315), Y: number(150) } };
  const wear = { type: 'taas_sprite_wear', id: nextId(), inputs: { COSTUME: number(1) } };
  scene.next = { block: skin };
  skin.next = { block: costume };
  costume.next = { block: tree };
  return {
    manifest: { format: 'taasbundle', version: 1, profile: 'studio-2d', entry: 'workspace',
      sourceOfTruth: 'blockly', builtins: ['оонньуу@1'], modules: [], assets: [] },
    workspace: { blocks: { languageVersion: 0, blocks: [
      { type: 'taas_on_start', id: 'init', x: 32, y: 58, inputs: { BODY: { block: scene } } },
      { type: 'taas_sprite_click', id: 'click', x: 512, y: 47, fields: { OWNER: '0' },
        inputs: { BODY: { block: wear } } },
    ] } },
  };
}

export function treeFixture() {
  const { manifest } = legacyFixture();
  manifest.builtins[0] = 'оонньуу@2';
  return { manifest, workspace: { blocks: { languageVersion: 0, blocks: [] }, scene: {
    version: 1, world: { width: 420, height: 300 }, background: 'default',
    camera: { width: 420, height: 300, follow: 0 },
    nodes: [
      { id: 3, x: 240, y: 156, costume: 'default', angle: -180, scale: 50, parent: 2 },
      { id: 1, x: 100, y: 150, costume: 'fox', angle: 90, scale: 150 },
      { id: 2, x: 140, y: 150, costume: 'coin', angle: 45, scale: 125, parent: 1, tags: ['яблоко'] },
    ],
  } } };
}
