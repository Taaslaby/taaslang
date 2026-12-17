// Deterministic vector keyframe interpolator, Bezier path morphing,
// hierarchical FK world transforms, and multi-bone FABRIK IK solver.

const DEG = Math.PI / 180;
const RAD = 180 / Math.PI;

export function ease(name, t) {
  const u = Math.max(0, Math.min(1, t));
  if (u === 0) return 0;
  if (u === 1) return 1;
  switch (name) {
    case 'step': return u < 1 ? 0 : 1;
    case 'easeIn': return u * u * u;
    case 'easeOut': return 1 - (1 - u) ** 3;
    case 'easeInOut': return u < 0.5 ? 4 * u * u * u : 1 - ((-2 * u + 2) ** 3) / 2;
    case 'backOut': {
      const c1 = 1.70158, c3 = c1 + 1;
      return 1 + c3 * ((u - 1) ** 3) + c1 * ((u - 1) ** 2);
    }
    case 'bounce': {
      const n1 = 7.5625, d1 = 2.75;
      if (u < 1 / d1) return n1 * u * u;
      if (u < 2 / d1) { const x = u - 1.5 / d1; return n1 * x * x + 0.75; }
      if (u < 2.5 / d1) { const x = u - 2.25 / d1; return n1 * x * x + 0.9375; }
      const x = u - 2.625 / d1; return n1 * x * x + 0.984375;
    }
    case 'elastic': {
      if (u === 0 || u === 1) return u;
      return (2 ** (-10 * u)) * Math.sin((u * 10 - 0.75) * ((2 * Math.PI) / 3)) + 1;
    }
    default: return u;
  }
}

export const lerp = (a, b, t) => a + (b - a) * t;

// Shortest-arc degree interpolation so rotating 350 -> 10 turns +20 degrees.
export function lerpAngle(a, b, t) {
  let diff = ((b - a) % 360 + 540) % 360 - 180;
  return a + diff * t;
}

export function compatiblePath(a, b) {
  return Array.isArray(a) && Array.isArray(b) && a.length >= 2 && a.length === b.length;
}

export function morphNodes(a, b, t) {
  if (!compatiblePath(a, b)) return t < 0.5 ? a : b;
  return a.map((na, i) => {
    const nb = b[i];
    return {
      x: lerp(na.x, nb.x, t),
      y: lerp(na.y, nb.y, t),
      inX: lerp(na.inX, nb.inX, t),
      inY: lerp(na.inY, nb.inY, t),
      outX: lerp(na.outX, nb.outX, t),
      outY: lerp(na.outY, nb.outY, t),
    };
  });
}

// 2D affine matrix multiply [a, b, c, d, tx, ty] matching Canvas2D setTransform.
export function matMul(p, l) {
  return [
    p[0] * l[0] + p[2] * l[1],
    p[1] * l[0] + p[3] * l[1],
    p[0] * l[2] + p[2] * l[3],
    p[1] * l[2] + p[3] * l[3],
    p[0] * l[4] + p[2] * l[5] + p[4],
    p[1] * l[4] + p[3] * l[5] + p[5],
  ];
}

export function localMatrix(pose) {
  const rad = (pose.angle ?? 0) * DEG;
  const cos = Math.cos(rad), sin = Math.sin(rad);
  const sx = pose.scaleX ?? 1, sy = pose.scaleY ?? 1;
  return [cos * sx, sin * sx, -sin * sy, cos * sy, pose.x ?? 0, pose.y ?? 0];
}

export function applyMat(m, x, y) {
  return { x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5] };
}

export function invertMat(m) {
  const det = m[0] * m[3] - m[1] * m[2];
  if (Math.abs(det) < 1e-8) return [1, 0, 0, 1, 0, 0];
  const inv = 1 / det;
  const a = m[3] * inv, b = -m[1] * inv, c = -m[2] * inv, d = m[0] * inv;
  return [a, b, c, d, -(a * m[4] + c * m[5]), -(b * m[4] + d * m[5])];
}

export function basePose(part) {
  return {
    x: part.x, y: part.y, angle: part.angle ?? 0,
    scaleX: part.scaleX ?? 1, scaleY: part.scaleY ?? 1,
    opacity: part.opacity ?? 1,
  };
}

export function poseFromKeyframes(doc, time) {
  const kfs = [...doc.keyframes].sort((a, b) => a.time - b.time);
  const dur = Math.max(0.001, doc.duration || 1);
  let t = doc.loop ? ((time % dur) + dur) % dur : Math.max(0, Math.min(dur, time));
  if (time === dur && doc.loop && kfs[kfs.length - 1]?.time === dur) t = dur;

  const out = {};
  if (!kfs.length) {
    for (const part of doc.parts) out[part.id] = basePose(part);
    return out;
  }

  // Locate surrounding keyframes [left, right]
  let left = kfs[0], right = kfs[kfs.length - 1];
  if (t <= kfs[0].time) {
    left = right = kfs[0];
  } else if (t >= kfs[kfs.length - 1].time) {
    left = right = kfs[kfs.length - 1];
  } else {
    for (let i = 0; i < kfs.length - 1; i++) {
      if (t >= kfs[i].time && t <= kfs[i + 1].time) {
        left = kfs[i]; right = kfs[i + 1];
        break;
      }
    }
  }
  const span = right.time - left.time;
  const rawU = span > 1e-6 ? (t - left.time) / span : 0;
  const u = ease(left.easing || 'linear', rawU);

  for (const part of doc.parts) {
    const def = basePose(part);
    const pa = left.poses?.[part.id] ?? def;
    const pb = right.poses?.[part.id] ?? pa;
    const pose = {
      x: lerp(pa.x, pb.x, u),
      y: lerp(pa.y, pb.y, u),
      angle: lerpAngle(pa.angle, pb.angle, u),
      scaleX: lerp(pa.scaleX ?? 1, pb.scaleX ?? 1, u),
      scaleY: lerp(pa.scaleY ?? 1, pb.scaleY ?? 1, u),
      opacity: Math.max(0, Math.min(1, lerp(pa.opacity ?? 1, pb.opacity ?? 1, u))),
    };
    const ma = pa.morphs, mb = pb.morphs;
    if (ma || mb) {
      const morphs = {};
      const keys = new Set([...Object.keys(ma || {}), ...Object.keys(mb || {})]);
      for (const k of keys) {
        const idx = Number(k);
        const shapeNodes = part.shapes[idx]?.nodes;
        const na = ma?.[idx] ?? shapeNodes;
        const nb = mb?.[idx] ?? shapeNodes;
        if (na && nb) morphs[idx] = morphNodes(na, nb, u);
      }
      if (Object.keys(morphs).length) pose.morphs = morphs;
    }
    out[part.id] = pose;
  }
  return out;
}

// Compute hierarchical world matrices for every body part given a pose map.
export function evaluatePoses(doc, poses) {
  const byId = new Map(doc.parts.map(p => [p.id, p]));
  const result = new Map();
  function solve(part) {
    if (result.has(part.id)) return result.get(part.id);
    const pose = poses[part.id] ?? basePose(part);
    const local = localMatrix(pose);
    const parentState = part.parent && byId.has(part.parent) ? solve(byId.get(part.parent)) : null;
    const world = parentState ? matMul(parentState.world, local) : local;
    const worldAngle = (parentState ? parentState.worldAngle : 0) + (pose.angle ?? 0);
    const opacity = (parentState ? parentState.opacity : 1) * (pose.opacity ?? 1);
    const state = {
      id: part.id,
      pose,
      local,
      world,
      worldAngle,
      opacity,
      origin: { x: world[4], y: world[5] },
      tip: applyMat(world, 0, part.boneLen ?? 18),
      morphs: pose.morphs,
    };
    result.set(part.id, state);
    return state;
  }
  for (const part of doc.parts) solve(part);
  return result;
}

export function evaluateAt(doc, time) {
  return evaluatePoses(doc, poseFromKeyframes(doc, time));
}

// Multi-bone FABRIK Inverse Kinematics solver for cutout body-part chains!
// Drags the tip of `endPartId` smoothly toward `(targetX, targetY)` by rotating
// up to `maxBones` ancestors (e.g. Thigh -> Shin or UpperArm -> Forearm).
export function solveChainIK(doc, poses, endPartId, targetX, targetY, maxBones = 3) {
  const byId = new Map(doc.parts.map(p => [p.id, p]));
  const chain = [];
  let cur = byId.get(endPartId);
  while (cur && chain.length < maxBones) {
    chain.unshift(cur);
    cur = cur.parent ? byId.get(cur.parent) : null;
    // Stop before moving the root body so dragging a limb doesn't spin the whole torso unless root is selected.
    if (cur && !cur.parent && chain.length >= 2) break;
  }
  if (!chain.length) return poses;

  const nextPoses = structuredClone(poses);
  const evald = evaluatePoses(doc, nextPoses);

  // Build joint world positions [J0, J1, ..., Jn] where Jn is the end-effector tip!
  const joints = chain.map(p => ({ ...evald.get(p.id).origin }));
  const last = chain[chain.length - 1];
  joints.push({ ...evald.get(last.id).tip });

  const lengths = [];
  for (let i = 0; i < chain.length; i++) {
    lengths.push(Math.max(1, Math.hypot(joints[i + 1].x - joints[i].x, joints[i + 1].y - joints[i].y)));
  }

  const rootPos = { ...joints[0] };
  const totalLen = lengths.reduce((s, l) => s + l, 0);
  const distToTarget = Math.hypot(targetX - rootPos.x, targetY - rootPos.y);

  if (distToTarget >= totalLen - 1e-4) {
    // Fully stretched toward target
    const ux = distToTarget > 1e-5 ? (targetX - rootPos.x) / distToTarget : 0;
    const uy = distToTarget > 1e-5 ? (targetY - rootPos.y) / distToTarget : 1;
    for (let i = 0; i < chain.length; i++) {
      joints[i + 1] = { x: joints[i].x + ux * lengths[i], y: joints[i].y + uy * lengths[i] };
    }
  } else {
    // Iterative FABRIK (Forward & Backward Reaching IK)
    for (let iter = 0; iter < 14; iter++) {
      // Forward pass: pull end-effector to target
      joints[joints.length - 1] = { x: targetX, y: targetY };
      for (let i = chain.length - 1; i >= 0; i--) {
        const dx = joints[i].x - joints[i + 1].x;
        const dy = joints[i].y - joints[i + 1].y;
        const d = Math.max(1e-5, Math.hypot(dx, dy));
        joints[i] = { x: joints[i + 1].x + (dx / d) * lengths[i], y: joints[i + 1].y + (dy / d) * lengths[i] };
      }
      // Backward pass: anchor root back to rootPos
      joints[0] = { ...rootPos };
      for (let i = 0; i < chain.length; i++) {
        const dx = joints[i + 1].x - joints[i].x;
        const dy = joints[i + 1].y - joints[i].y;
        const d = Math.max(1e-5, Math.hypot(dx, dy));
        joints[i + 1] = { x: joints[i].x + (dx / d) * lengths[i], y: joints[i].y + (dy / d) * lengths[i] };
      }
      if (Math.hypot(joints[joints.length - 1].x - targetX, joints[joints.length - 1].y - targetY) < 0.25) break;
    }
  }

  // Convert solved world joint segments back into clean local angles along the chain!
  // Bone local axis points along +Y (0, boneLen), so world angle 0 = +Y (dx=0, dy=+1).
  let parentWorldAngle = chain[0].parent && evald.has(chain[0].parent) ? evald.get(chain[0].parent).worldAngle : 0;
  for (let i = 0; i < chain.length; i++) {
    const part = chain[i];
    const dx = joints[i + 1].x - joints[i].x;
    const dy = joints[i + 1].y - joints[i].y;
    const desiredWorldAngle = Math.atan2(-dx, dy) * RAD;
    let localAngle = desiredWorldAngle - parentWorldAngle;
    // Normalize to [-180, 180]
    localAngle = ((localAngle % 360) + 540) % 360 - 180;
    const pose = nextPoses[part.id] ?? basePose(part);
    pose.angle = Math.round(localAngle * 10) / 10;
    nextPoses[part.id] = pose;
    parentWorldAngle = desiredWorldAngle;
  }
  return nextPoses;
}
