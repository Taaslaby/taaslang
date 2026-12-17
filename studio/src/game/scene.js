import { isValidBackground, isValidParallaxLayer, MAX_PARALLAX } from '../render/background.js';
import { parseTileData } from './tilemap.js';

// The scene is project data: a tree of objects with components. Scripts
// stay in Blockly. At Run, the tree becomes ordinary setup commands placed
// before the scripts, so Studio and `taas game` share one execution path.
export const SCENE_VERSION = 1;
const MAX_NODES = 256;
const NAME = /^[\p{L}\p{N} _-]{1,24}$/u;
const WORD = /^[\p{L}\p{N} _-]{1,32}$/u;
const COSTUME = /^(?:default|fox|snowfox|coin|png_[0-9a-f]{16})$/;

const invalid = () => { throw new Error('sceneInvalid'); };
const num = (v, lo, hi) => Number.isFinite(v) && v >= lo && v <= hi;

export function emptyScene() {
  return { version: SCENE_VERSION, world: { width: 420, height: 300 },
    camera: { width: 420, height: 300, follow: 0 }, background: 'default', nodes: [] };
}

/** Validate and normalize; throws 'sceneInvalid' on anything unexpected. */
export function checkScene(scene) {
  if (!scene || scene.version !== SCENE_VERSION || !Array.isArray(scene.nodes)) invalid();
  const { world, camera } = scene;
  if (!Number.isInteger(world?.width) || !Number.isInteger(world?.height) ||
      !num(world.width, 420, 16384) || !num(world.height, 300, 16384)) invalid();
  if (!Number.isInteger(camera?.width) || !Number.isInteger(camera?.height) ||
      !num(camera.width, 96, Math.min(1024, world.width)) ||
      !num(camera.height, 96, Math.min(1024, world.height))) invalid();
  if (!isValidBackground(scene.background)) invalid();
  if (scene.tiles != null) {
    if (typeof scene.tiles !== 'object' || Array.isArray(scene.tiles)) invalid();
    parseTileData(scene.tiles.data, scene.tiles.size, world);
  }
  if (scene.parallax != null) {
    if (!Array.isArray(scene.parallax) || scene.parallax.length > MAX_PARALLAX ||
        !scene.parallax.every(isValidParallaxLayer)) invalid();
  }
  if (scene.nodes.length > MAX_NODES) invalid();
  const ids = new Set(), names = new Set();
  for (const n of scene.nodes) {
    if (!Number.isInteger(n.id) || !num(n.id, 1, 999) || ids.has(n.id)) invalid();
    ids.add(n.id);
    if (n.name != null) {
      if (!NAME.test(n.name) || n.name.trim() !== n.name || names.has(n.name.toLowerCase())) invalid();
      names.add(n.name.toLowerCase());
    }
    if (!num(n.x, 0, world.width) || !num(n.y, 0, world.height)) invalid();
    if (!num(n.angle ?? 0, -360, 360) || !num(n.scale ?? 100, 1, 1000)) invalid();
    const costumes = n.costumes ?? [n.costume];
    if (!Array.isArray(costumes) || !costumes.length || costumes.length > 8 ||
        !costumes.every(c => COSTUME.test(c)) || !costumes.includes(n.costume)) invalid();
    if (!Array.isArray(n.tags ?? []) || (n.tags ?? []).length > 16 || !(n.tags ?? []).every(t => WORD.test(t))) invalid();
    const body = n.body ?? {};
    if (!num(body.gravity ?? 0, 0, 10000) || typeof (body.solid ?? false) !== 'boolean') invalid();
    if (typeof (n.template ?? false) !== 'boolean') invalid();
    if (body.w != null && !num(body.w, 2, 1024)) invalid();
    if (body.h != null && !num(body.h, 2, 1024)) invalid();
  }
  for (const n of scene.nodes) {
    if ((n.parent ?? 0) !== 0 && !ids.has(n.parent)) invalid();
  }
  // No cycles: every chain of parents ends at the root.
  const parent = new Map(scene.nodes.map(n => [n.id, n.parent ?? 0]));
  for (const n of scene.nodes) {
    const seen = new Set();
    for (let id = n.id; id; id = parent.get(id)) {
      if (seen.has(id)) invalid();
      seen.add(id);
    }
  }
  if (camera.follow && !ids.has(camera.follow)) invalid();
  return scene;
}

/** Parents before children, siblings in their stored order. */
export function treeOrder(scene) {
  const children = new Map();
  for (const n of scene.nodes) {
    const p = n.parent ?? 0;
    if (!children.has(p)) children.set(p, []);
    children.get(p).push(n);
  }
  const out = [];
  const visit = p => (children.get(p) ?? []).forEach(n => { out.push(n); visit(n.id); });
  visit(0);
  return out;
}

const q = s => JSON.stringify(s);

/** The setup program for a scene: plain `о.*` commands, one per line. */
export function sceneToTaas(scene) {
  checkScene(scene);
  const lines = [];
  const { world, camera } = scene;
  if (world.width !== 420 || world.height !== 300) lines.push(`о.эйгэ(${world.width}, ${world.height})`);
  if (camera.width !== 420 || camera.height !== 300) lines.push(`о.камера(${camera.width}, ${camera.height})`);
  if (scene.background !== 'default') lines.push(`о.фон(${q(scene.background)})`);
  for (const layer of scene.parallax ?? []) {
    lines.push(`о.параллакс(${q(layer.kind)}, ${layer.speed}, ${q(layer.color)}, ${layer.y}, ${layer.opacity})`);
  }
  if (scene.tiles?.data) {
    lines.push(`о.каарта(${scene.tiles.size}, ${q(scene.tiles.data)})`);
  }
  const order = treeOrder(scene);
  for (const n of order) {
    lines.push(`о.спрайт(${n.id}, ${q(n.costume)}, ${n.x}, ${n.y})`);
    if (n.name) lines.push(`о.аат(${n.id}, ${q(n.name)})`);
    for (const c of n.costumes ?? []) if (c !== n.costume) lines.push(`о.ойуу_эп(${n.id}, ${q(c)})`);
    for (const t of n.tags ?? []) lines.push(`о.бэлиэ(${n.id}, ${q(t)})`);
    const body = n.body ?? {};
    if (body.w != null || body.h != null) lines.push(`о.рамка(${n.id}, ${body.w ?? 32}, ${body.h ?? 32})`);
    if (body.solid) lines.push(`о.кытаанах(${n.id})`);
    if (body.gravity) lines.push(`о.физика(${n.id}, ${body.gravity})`);
  }
  // X/Y are world positions; angles and percentages are local to the node.
  // Set them BEFORE attachment: о.ийэ derives the local offset from the
  // parent's final transform. Setting them afterwards would orbit the child.
  for (const n of order) {
    if ((n.angle ?? 0) !== 0) lines.push(`о.объект(${n.id}).эргиир = ${n.angle}`);
    if ((n.scale ?? 100) !== 100) lines.push(`о.объект(${n.id}).кээмэй = ${n.scale}`);
  }
  for (const n of order) if (n.parent) lines.push(`о.ийэ(${n.id}, ${n.parent})`);
  // A template covers its subtree, so it is marked after the tree is built.
  for (const n of order) if (n.template) lines.push(`о.халыып(${n.id})`);
  if (camera.follow) lines.push(`о.камера_батыс(${camera.follow})`);
  return lines.join('\n') + (lines.length ? '\n' : '');
}

// Editor deletion keeps the children (at world coordinates) and scripts.
// The generator can then report missing owners without destroying code.
export function removeNode(scene, id) {
  if (!scene.nodes.some(n => n.id === id)) return scene;
  return {
    ...scene,
    camera: { ...scene.camera, follow: scene.camera.follow === id ? 0 : scene.camera.follow },
    nodes: scene.nodes.filter(n => n.id !== id).map(n => n.parent === id ? { ...n, parent: 0 } : n),
  };
}

/** Reparent with cycle protection; returns a new scene (data stays immutable). */
export function moveNode(scene, id, parent, before) {
  const nodes = scene.nodes.filter(n => n.id !== id);
  const node = scene.nodes.find(n => n.id === id);
  if (!node) invalid();
  const moved = { ...node, parent: parent || 0 };
  const at = before ? nodes.findIndex(n => n.id === before) : -1;
  nodes.splice(at < 0 ? nodes.length : at, 0, moved);
  return checkScene({ ...scene, nodes });
}
