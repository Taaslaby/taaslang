import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EASINGS, applyActionPreset, cloneBodyPart, encodeVector, exportSvg, node,
  presetRig, readVector, scaleShapeFromBounds, shapeBounds, subdivideBezierSegment, translateShape,
} from '../src/vector/model.js';
import * as ops from '../src/vector/shape-ops.js';
import { booleanShapes } from '../src/vector/boolean-ops.js';
import { importSvg } from '../src/vector/svg-import.js';
import { shapeHandles } from '../src/vector/render.js';
import { applyMat } from '../src/vector/engine.js';
import { ease, evaluateAt, evaluatePoses, lerpAngle, morphNodes, poseFromKeyframes, solveChainIK } from '../src/vector/engine.js';

test('Vector: .taasvec round-trip for all preset rigs and strict rejection of cycles/malformed input', () => {
  for (const kind of ['fox', 'hero', 'bird', 'blank']) {
    const doc = presetRig(kind);
    const json = encodeVector(doc);
    const back = readVector(json);
    assert.equal(back.parts.length, doc.parts.length);
    assert.equal(back.keyframes.length, doc.keyframes.length);
    assert.equal(back.name, doc.name);
  }
  const cyclic = presetRig('hero');
  cyclic.parts[0].parent = 'torso'; // hips -> torso -> hips cycle!
  assert.throws(() => readVector(encodeVector(cyclic)), /pixelFileError/);

  const missingParent = presetRig('fox');
  missingParent.parts[1].parent = 'ghost_bone';
  assert.throws(() => readVector(encodeVector(missingParent)), /pixelFileError/);

  assert.throws(() => readVector('not json'), /pixelFileError/);
  assert.throws(() => readVector(JSON.stringify({ format: 'wrong', version: 1 })), /pixelFileError/);
});

test('Vector: easing curves, shortest-arc angle interpolation, and Bezier path morphing', () => {
  for (const name of EASINGS) {
    assert.equal(ease(name, 0), 0);
    assert.equal(ease(name, 1), 1);
  }
  assert.equal(ease('step', 0.99), 0);
  assert.ok(ease('easeIn', 0.5) < 0.25);
  assert.ok(ease('easeOut', 0.5) > 0.75);

  // Shortest-arc angle across 0/360 boundary: 350 -> 10 turns +10 at t=0.5 (360)
  const mid = ((lerpAngle(350, 10, 0.5) % 360) + 360) % 360;
  assert.ok(Math.abs(mid) < 1e-6 || Math.abs(mid - 360) < 1e-6);

  // Bezier wing morph midpoint on bird rig
  const bird = presetRig('bird');
  const e0 = evaluateAt(bird, 0).get('wing');
  const eMid = evaluateAt(bird, 0.2).get('wing');
  const e1 = evaluateAt(bird, 0.4).get('wing');
  assert.ok(eMid.morphs[0][1].y > e0.morphs[0][1].y && eMid.morphs[0][1].y < e1.morphs[0][1].y);

  // Incompatible node counts safely snap instead of throwing NaN
  const snap = morphNodes([node(0, 0), node(10, 0)], [node(0, 0), node(5, 5), node(10, 0)], 0.75);
  assert.equal(snap.length, 3);
});

test('Vector: FK parent-child world propagation and FABRIK 2-bone IK solver', () => {
  const hero = presetRig('hero');
  const base = poseFromKeyframes(hero, 0);
  const evalBefore = evaluatePoses(hero, base);
  const handBefore = evalBefore.get('forearm_r').tip;

  // Rotating hips shifts descendant head & rotating arm_r shifts forearm_r tip in world space
  const headBefore = evalBefore.get('head').origin;
  const rotated = structuredClone(base);
  rotated.hips.angle += 30;
  rotated.arm_r.angle += 35;
  const evalAfterRot = evaluatePoses(hero, rotated);
  const headAfterRot = evalAfterRot.get('head').origin;
  const handAfterRot = evalAfterRot.get('forearm_r').tip;
  assert.ok(Math.hypot(headAfterRot.x - headBefore.x, headAfterRot.y - headBefore.y) > 10);
  assert.ok(Math.hypot(handAfterRot.x - handBefore.x, handAfterRot.y - handBefore.y) > 10);

  // FABRIK IK: pull forearm_r tip to a reachable target in front of the hero
  const shoulder = evalBefore.get('arm_r').origin;
  const targetX = shoulder.x + 20;
  const targetY = shoulder.y + 10;
  const solved = solveChainIK(hero, base, 'forearm_r', targetX, targetY, 2);
  const evalSolved = evaluatePoses(hero, solved);
  const newTip = evalSolved.get('forearm_r').tip;
  assert.ok(
    Math.hypot(newTip.x - targetX, newTip.y - targetY) < 1.0,
    `expected IK tip near (${targetX},${targetY}), got (${newTip.x.toFixed(1)},${newTip.y.toFixed(1)})`,
  );
  // Bone length of upper arm preserved exactly
  const upperLenBefore = Math.hypot(
    evalBefore.get('forearm_r').origin.x - evalBefore.get('arm_r').origin.x,
    evalBefore.get('forearm_r').origin.y - evalBefore.get('arm_r').origin.y,
  );
  const upperLenAfter = Math.hypot(
    evalSolved.get('forearm_r').origin.x - evalSolved.get('arm_r').origin.x,
    evalSolved.get('forearm_r').origin.y - evalSolved.get('arm_r').origin.y,
  );
  assert.ok(Math.abs(upperLenBefore - upperLenAfter) < 0.05);
});

test('Vector: SVG exporter outputs self-contained hierarchical SVG with Bezier paths', () => {
  const fox = presetRig('fox');
  const svg = exportSvg(fox, evaluateAt(fox, 0.2));
  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 128 128"/);
  assert.match(svg, /<g id="tail"/);
  assert.match(svg, /<path d="M .* C .* Z"/);
  assert.match(svg, /<\/svg>\n$/);
});

test('Vector: mirror limb clone, action presets, De Casteljau Bezier subdivision, and shape resize', () => {
  const doc = presetRig('hero');
  const beforeCount = doc.parts.length;
  const mirrored = cloneBodyPart(doc, 'arm_r', { mirror: true });
  assert.ok(mirrored);
  assert.equal(doc.parts.length, beforeCount + 1);
  const srcArm = doc.parts.find(p => p.id === 'arm_r');
  assert.equal(mirrored.x, -srcArm.x);
  assert.equal(mirrored.angle, -srcArm.angle);

  // Action presets generate valid multi-keyframe animations
  for (const act of ['idle', 'jump', 'wave', 'walk']) {
    applyActionPreset(doc, act);
    assert.ok(doc.keyframes.length >= 3, `${act} should produce >=3 keyframes`);
    const round = readVector(encodeVector(doc));
    assert.equal(round.keyframes.length, doc.keyframes.length);
  }

  // De Casteljau Bezier subdivision preserves midpoint on straight cubic segment
  const seg = [node(0, 0), node(10, 0)];
  const sub = subdivideBezierSegment(seg, 0);
  assert.equal(sub.length, 3);
  assert.equal(sub[1].x, 5);
  assert.equal(sub[1].y, 0);

  // Shape bounds + translate + scale
  const rect = { kind: 'rect', x: 10, y: 20, w: 30, h: 40, rx: 4, fill: '#fff', stroke: '#000', strokeWidth: 2 };
  const b0 = shapeBounds(rect);
  assert.deepEqual(b0, { x: 10, y: 20, w: 30, h: 40 });
  translateShape(rect, 5, -5);
  assert.deepEqual(shapeBounds(rect), { x: 15, y: 15, w: 30, h: 40 });
  scaleShapeFromBounds(rect, shapeBounds(rect), { x: 15, y: 15, w: 60, h: 80 });
  assert.deepEqual(shapeBounds(rect), { x: 15, y: 15, w: 60, h: 80 });
});

test('Vector ops: shapes transform exactly, keep their morphs, and become editable curves', () => {
  const doc = presetRig('bird');
  const wing = doc.parts.find(p => p.id === 'wing');
  // Putting a shape under the morphing wing must not detach the wing's keyframe morphs.
  assert.ok(ops.insertShape(doc, 'wing', 0, { kind: 'rect', x: 0, y: 0, w: 10, h: 6, rx: 0, fill: '#ffffff', stroke: 'none', strokeWidth: 0 }));
  assert.deepEqual(doc.keyframes.map(kf => Object.keys(kf.poses.wing.morphs)), [['1'], ['1'], ['1']]);
  assert.ok(ops.reorderShape(doc, 'wing', 1, -1));
  assert.deepEqual(Object.keys(doc.keyframes[0].poses.wing.morphs), ['0']);
  const before = doc.keyframes[1].poses.wing.morphs[0][1].x;
  ops.transformShape(doc, 'wing', 0, ops.matTranslate(5, 0));
  assert.equal(doc.keyframes[1].poses.wing.morphs[0][1].x, before + 5);
  assert.ok(ops.insertNode(doc, 'wing', 0, 0));
  assert.ok(doc.keyframes.every(kf => kf.poses.wing.morphs[0].length === wing.shapes[0].nodes.length));
  assert.ok(ops.removeNode(doc, 'wing', 0, 1));
  assert.ok(doc.keyframes.every(kf => kf.poses.wing.morphs[0].length === wing.shapes[0].nodes.length));
  assert.ok(ops.removeShape(doc, 'wing', 0));
  assert.ok(doc.keyframes.every(kf => !kf.poses.wing.morphs));
  readVector(encodeVector(doc));

  const rect = { kind: 'rect', x: 0, y: 0, w: 20, h: 10, rx: 0, fill: '#ffffff', stroke: '#000000', strokeWidth: 1 };
  assert.equal(ops.affineShape(rect, ops.matBounds({ x: 0, y: 0, w: 20, h: 10 }, { x: 5, y: 5, w: 40, h: 30 })).kind, 'rect');
  const turned = ops.affineShape(rect, ops.matRotateAbout(90, 10, 5));
  assert.equal(turned.kind, 'path');
  const bb = shapeBounds(turned);
  assert.deepEqual([bb.x, bb.y, bb.w, bb.h].map(Math.round), [5, -5, 10, 20]);
  const round = ops.shapeToPath({ kind: 'ellipse', x: 0, y: 0, rx: 10, ry: 6, fill: '#ffffff', stroke: 'none', strokeWidth: 0, gradient: 'radial', fill2: '#000000' });
  assert.equal(round.nodes.length, 4);
  assert.equal(round.gradient, 'radial');
  const node0 = round.nodes[0];
  assert.ok(ops.toggleNodeSmooth(round.nodes, 0) && node0.inX === node0.x && node0.outX === node0.x);
  assert.ok(ops.toggleNodeSmooth(round.nodes, 0) && node0.outX > node0.x);
});

test('Vector ops: freehand fitting, joints, cut-out parts, gradients and opacity', () => {
  const circle = Array.from({ length: 80 }, (_, i) => ({ x: 30 * Math.cos(i / 79 * 6.2), y: 30 * Math.sin(i / 79 * 6.2) }));
  const fit = ops.fitFreehand(circle);
  assert.ok(fit.closed && fit.nodes.length >= 6 && fit.nodes.length < 40);
  const straight = ops.fitFreehand(Array.from({ length: 30 }, (_, i) => ({ x: i, y: i * 0.01 })));
  assert.ok(!straight.closed && straight.nodes.length === 2);
  assert.equal(ops.fitFreehand([{ x: 1, y: 1 }, { x: 1.2, y: 1 }]), null);

  // Moving a joint leaves every keyframe looking the same.
  const doc = presetRig('hero');
  const look = d => d.keyframes.map(kf => {
    const st = evaluatePoses(d, kf.poses);
    const arm = d.parts.find(p => p.id === 'arm_r');
    const bb = shapeBounds(arm.shapes[0]);
    return [applyMat(st.get('arm_r').world, bb.x, bb.y), st.get('forearm_r').origin];
  }).flat().flatMap(p => [p.x, p.y]);
  const was = look(doc);
  assert.ok(ops.movePivot(doc, 'arm_r', 3, 7));
  look(doc).forEach((v, i) => assert.ok(Math.abs(v - was[i]) < 0.25, `joint move changed the picture at ${i}`));

  const torso = doc.parts.find(p => p.id === 'torso');
  const shapes = torso.shapes.length, corner = () => {
    const part = doc.parts.at(-1), b = shapeBounds(part.shapes[0]);
    return applyMat(ops.restState(doc).get(part.id).world, b.x, b.y);
  };
  const beltBounds = shapeBounds(torso.shapes[1]);
  const beltWas = applyMat(ops.restState(doc).get('torso').world, beltBounds.x, beltBounds.y);
  const belt = ops.shapeToNewPart(doc, 'torso', 1, 'Пояс');
  assert.equal(belt.parent, 'torso');
  assert.equal(torso.shapes.length, shapes - 1);
  assert.ok(Math.abs(corner().x - beltWas.x) < 0.2 && Math.abs(corner().y - beltWas.y) < 0.2);
  assert.ok(doc.keyframes.every(kf => kf.poses[belt.id]));
  assert.ok(ops.reparentPart(doc, belt.id, 'hips'));
  assert.ok(Math.abs(corner().x - beltWas.x) < 0.3 && Math.abs(corner().y - beltWas.y) < 0.3);
  assert.equal(ops.reparentPart(doc, 'hips', belt.id), false, 'a part cannot hang on its own child');
  assert.ok(ops.moveShapeToPart(doc, belt.id, 0, 'head'));

  doc.parts[0].shapes[0] = { ...doc.parts[0].shapes[0], gradient: 'vertical', fill2: '#ffffff', opacity: 0.5 };
  const back = readVector(encodeVector(doc));
  assert.equal(back.parts[0].shapes[0].gradient, 'vertical');
  assert.equal(back.parts[0].shapes[0].opacity, 0.5);
  const svg = exportSvg(back, evaluateAt(back, 0));
  assert.match(svg, /<linearGradient id="g_hips_0"/);
  assert.match(svg, /fill="url\(#g_hips_0\)"[^>]* opacity="0.5"/);
  const bad = JSON.parse(encodeVector(doc));
  bad.parts[0].shapes[0].fill2 = 'url(x)';
  assert.equal(readVector(JSON.stringify(bad)).parts[0].shapes[0].gradient, undefined);
});

test('Vector: text shapes, dashed strokes, diagonal gradient, hidden/locked layers, and Sakha Көҥдөйө preset', () => {
  const foxSah = presetRig('fox', 'sah');
  assert.equal(foxSah.parts[0].name, 'Көҥдөйө');
  const birdSah = presetRig('bird', 'sah');
  assert.equal(birdSah.parts[0].name, 'Көҥдөйө');

  const doc = presetRig('blank', 'sah');
  doc.parts[0].shapes = [
    { kind: 'rect', x: -10, y: -10, w: 20, h: 20, rx: 3, fill: '#f07c3e', fill2: '#ffd978', gradient: 'diagonal', stroke: '#1c2430', strokeWidth: 2, dash: 'dashed', locked: true },
    { kind: 'ellipse', x: 0, y: 0, rx: 8, ry: 8, fill: '#5caff8', stroke: 'none', strokeWidth: 0, hidden: true },
    { kind: 'text', x: -14, y: 6, text: 'Саха <1> & "2"', fontSize: 16, fontFamily: 'display', bold: true, italic: true, fill: '#1c2430', stroke: '#ffffff', strokeWidth: 1 },
  ];
  const round = readVector(encodeVector(doc));
  assert.equal(round.parts[0].shapes[0].gradient, 'diagonal');
  assert.equal(round.parts[0].shapes[0].dash, 'dashed');
  assert.equal(round.parts[0].shapes[0].locked, true);
  assert.equal(round.parts[0].shapes[1].hidden, true);
  assert.equal(round.parts[0].shapes[2].kind, 'text');
  assert.equal(round.parts[0].shapes[2].text, 'Саха <1> & "2"');
  assert.equal(round.parts[0].shapes[2].fontFamily, 'display');

  const svg = exportSvg(round, evaluateAt(round, 0));
  assert.match(svg, /x1="0" y1="0" x2="1" y2="1"/);
  assert.match(svg, /stroke-dasharray="6 4"/);
  assert.doesNotMatch(svg, /<ellipse /, 'hidden shapes are omitted from exported SVG');
  assert.match(svg, /<text [^>]*font-weight="700" font-style="italic"[^>]*>Саха &lt;1&gt; &amp; "2"<\/text>/);

  // Horizontal zero-height line must still have a non-collapsed rotation handle above it.
  const line = { kind: 'path', closed: false, nodes: [node(-10, 0), node(10, 0)], fill: 'none', stroke: '#000000', strokeWidth: 2 };
  const h = shapeHandles([1, 0, 0, 1, 50, 50], shapeBounds(line), 2);
  assert.ok(h.rotate.y < h.top.y - 5, `expected rotate handle above horizontal line, got rotate.y=${h.rotate.y} top.y=${h.top.y}`);
});

test('Vector: boolean operations (union, subtract, intersect) produce clean editable Bezier paths', () => {
  const a = { kind: 'rect', x: 0, y: 0, w: 20, h: 20, rx: 0, fill: '#f07c3e', stroke: '#1c2430', strokeWidth: 2 };
  const b = { kind: 'rect', x: 10, y: 0, w: 20, h: 20, rx: 0, fill: '#5caff8', stroke: '#1c2430', strokeWidth: 2 };
  const u = booleanShapes(a, b, 'union');
  assert.equal(u.kind, 'path');
  assert.equal(u.closed, true);
  const ubb = shapeBounds(u);
  assert.ok(Math.abs(ubb.x - 0) < 1 && Math.abs(ubb.w - 30) < 1 && Math.abs(ubb.h - 20) < 1, `union bounds: ${JSON.stringify(ubb)}`);

  const sub = booleanShapes(a, b, 'subtract');
  const sbb = shapeBounds(sub);
  assert.ok(Math.abs(sbb.x - 0) < 1 && Math.abs(sbb.w - 10) < 1 && Math.abs(sbb.h - 20) < 1, `subtract bounds: ${JSON.stringify(sbb)}`);

  const inter = booleanShapes(a, b, 'intersect');
  const ibb = shapeBounds(inter);
  assert.ok(Math.abs(ibb.x - 10) < 1 && Math.abs(ibb.w - 10) < 1 && Math.abs(ibb.h - 20) < 1, `intersect bounds: ${JSON.stringify(ibb)}`);

  const far = { kind: 'rect', x: 80, y: 80, w: 10, h: 10, rx: 0, fill: '#000000', stroke: 'none', strokeWidth: 0 };
  assert.equal(booleanShapes(a, far, 'intersect'), null);

  const c = { kind: 'ellipse', x: 10, y: 10, rx: 12, ry: 12, fill: '#2e9d68', stroke: 'none', strokeWidth: 0 };
  const cu = booleanShapes(a, c, 'union');
  assert.equal(cu.kind, 'path');
  assert.ok(cu.nodes.length >= 4);
});

test('Vector: real SVG import handles paths (M/L/H/V/C/Q/A/Z), groups with transforms, gradients, primitives & text', () => {
  const sampleSvg = `<svg viewBox="0 0 200 100" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="sky" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#3665c6"/>
        <stop offset="100%" stop-color="#5caff8"/>
      </linearGradient>
    </defs>
    <rect x="10" y="10" width="80" height="50" rx="6" fill="url(#sky)" stroke="#1c2430" stroke-width="4" stroke-dasharray="6,4"/>
    <g id="badge" transform="translate(120, 40) scale(1.2)">
      <circle cx="0" cy="0" r="20" fill="tomato" opacity="0.8"/>
      <path d="M -10 0 Q 0 -18 10 0 A 10 10 0 0 1 -10 0 Z" fill="#ffd978" stroke="#1c2430" stroke-width="2"/>
      <text x="-12" y="28" font-size="18" font-weight="bold" fill="#1c2430">Taas</text>
    </g>
  </svg>`;
  const imported = readVector(encodeVector(importSvg(sampleSvg, { name: 'Logo' })));
  assert.equal(imported.name, 'Logo');
  assert.equal(imported.parts.length, 1);
  const allShapes = imported.parts[0].shapes;
  assert.equal(allShapes.length, 4);
  assert.ok(allShapes.some(s => s.kind === 'rect' && s.gradient === 'diagonal' && s.dash === 'dashed'));
  assert.ok(allShapes.some(s => s.kind === 'ellipse' && s.fill === '#ff6347'));
  assert.ok(allShapes.some(s => s.kind === 'path' && s.nodes.length >= 3));
  assert.ok(allShapes.some(s => s.kind === 'text' && s.text === 'Taas' && s.bold));
});

test('Vector ops: moveShapeToPart preserves morphs, alignShapes, smart guides & path simplify', () => {
  const fox = presetRig('fox', 'sah');
  assert.ok(fox.keyframes.some(kf => kf.poses.tail?.morphs?.[0]), 'fox tail starts with morphs');
  assert.ok(ops.moveShapeToPart(fox, 'tail', 0, 'body'));
  const bodyNewIdx = fox.parts.find(p => p.id === 'body').shapes.length - 1;
  assert.ok(fox.keyframes.some(kf => kf.poses.body?.morphs?.[bodyNewIdx]), 'moved shape keeps its morph animation');

  const doc = presetRig('blank', 'sah');
  const rootId = doc.parts[0].id;
  doc.parts[0].shapes = [
    { kind: 'rect', x: -30, y: -10, w: 10, h: 10, rx: 0, fill: '#f07c3e', stroke: 'none', strokeWidth: 0 },
    { kind: 'rect', x: 10, y: 20, w: 20, h: 10, rx: 0, fill: '#5caff8', stroke: 'none', strokeWidth: 0 },
  ];
  assert.ok(ops.alignShapes(doc, rootId, [0, 1], 'left', { x: -64, y: -64, w: 128, h: 128 }));
  assert.equal(doc.parts[0].shapes[0].x, doc.parts[0].shapes[1].x);

  const evald = evaluateAt(doc, 0);
  const guide = ops.computeSmartGuides(doc, evald, rootId, new Set([0]), { x: 63, y: 40, w: 10, h: 10 }, 4);
  assert.ok(guide.guides.some(g => g.axis === 'x' && g.pos === 64), 'snaps to artboard center X=64');

  const wavy = { kind: 'path', closed: false, nodes: Array.from({ length: 12 }, (_, i) => node(i * 4, Math.sin(i * 0.2) * 0.4)), fill: 'none', stroke: '#000000', strokeWidth: 2 };
  doc.parts[0].shapes.push(wavy);
  assert.ok(ops.simplifyPathShape(doc, rootId, 2, 1.5));
  assert.ok(doc.parts[0].shapes[2].nodes.length < 12);
  assert.ok(ops.togglePathClosed(doc, rootId, 2));
  assert.equal(doc.parts[0].shapes[2].closed, true);
});
