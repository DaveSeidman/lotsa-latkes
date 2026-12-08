import { Quaternion, Vector3 } from 'three';

export const sides = 16;
export const shoulderSides = 4;
export const shoulderRadius = 0.69;
export const shoulderHeight = 0.55;
export const poleHeight = 0.71;
export const stepTime = 1 / 90;
export const worldWidth = 12;
export const heroLatkeCount = 32;
const tau = Math.PI * 2;
export const defaultPhysics = {
  solverPasses: 2, renderScale: 0.7,
  gravity: 14.5, restitution: 0.22, friction: 0.67, airDrag: 0.99, flexibility: 1.77,
  stringStiffness: 290, stringDamping: 34,
  tension: 0.7, spinTransfer: 0, spinDamping: 0.89, crumbliness: 1.68,
};
const reboundThreshold = 0.038;
export const wallOverhang = 1.65;
const sleepDelay = 45;
const wakeImpact = 0.12;
const directions = Array.from({ length: sides }, (_, i) => {
  const angle = i * tau / sides;
  return [Math.cos(angle), Math.sin(angle)];
});

// Triangulate both faces of the physics cage. The signed volume lets a compressed face
// transfer some of its load to the rim instead of the whole cage shrinking independently.
const cageFaces = [];
for (let faceIndex = 0; faceIndex < 2; faceIndex++) {
  const shoulder = sides + faceIndex * shoulderSides;
  const pole = sides + 2 * shoulderSides + faceIndex;
  function triangle(a, b, c) {
    if (faceIndex === 0) cageFaces.push(a, b, c);
    else cageFaces.push(a, c, b);
  }
  for (let i = 0; i < shoulderSides; i++) {
    const next = (i + 1) % shoulderSides;
    const start = i * (sides / shoulderSides);
    const end = start + sides / shoulderSides;
    triangle(pole, shoulder + i, shoulder + next);
    for (let j = start; j < end; j++) triangle(shoulder + i, j, (j + 1) % sides);
    triangle(shoulder + i, end % sides, shoulder + next);
  }
}

export function randomSource(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function point(x, y, z) {
  return { x, y, z, px: x, py: y, pz: z, chip: 0, dent: 0 };
}

const up = new Vector3(0, 1, 0);
const localZ = new Vector3(0, 0, 1);
const angularAxis = new Vector3();
const tiltAxis = new Vector3();
const contactUp = new Vector3();
const face = new Vector3();
const offset = new Vector3();
const spinStep = new Quaternion();

function readBasis({ orientation: { x, y, z, w }, basis }) {
  basis.x[0] = 1 - 2 * (y * y + z * z);
  basis.x[1] = 2 * (x * y + z * w);
  basis.x[2] = 2 * (x * z - y * w);
  basis.y[0] = 2 * (x * y - z * w);
  basis.y[1] = 1 - 2 * (x * x + z * z);
  basis.y[2] = 2 * (y * z + x * w);
  basis.normal[0] = 2 * (x * z + y * w);
  basis.normal[1] = 2 * (y * z - x * w);
  basis.normal[2] = 1 - 2 * (x * x + y * y);
}

function randomOrientation(random) {
  const u = random();
  const a = random() * tau;
  const b = random() * tau;
  return new Quaternion(
    Math.sqrt(1 - u) * Math.sin(a), Math.sqrt(1 - u) * Math.cos(a),
    Math.sqrt(u) * Math.sin(b), Math.sqrt(u) * Math.cos(b),
  );
}

function makeBody(x, y, rx, thickness, random, lane) {
  const stack = lane !== undefined;
  const depth = stack ? 0 : (random() - 0.56) * 2.58;
  const orientation = stack ? new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -Math.PI / 2 + 0.12 + (random() - 0.5) * 0.035)
    : randomOrientation(random);
  const angularVelocity = new Vector3();
  if (!stack) {
    angularVelocity.set(random() - 0.5, random() - 0.5, random() - 0.5).multiplyScalar(4.2);
  }
  const hub = point(x, y, depth);
  const basis = { x: [0, 0, 0], y: [0, 0, 0], normal: [0, 0, 0] };
  readBasis({ orientation, basis });
  function cagePoint(u, v, axial, sector) {
    const { x: radial, y: tangent, normal } = basis;
    return {
      ...point(
        x + rx * (u * radial[0] + v * tangent[0]) + thickness * axial * normal[0],
        y + rx * (u * radial[1] + v * tangent[1]) + thickness * axial * normal[1],
        depth + rx * (u * radial[2] + v * tangent[2]) + thickness * axial * normal[2],
      ),
      sector,
    };
  }
  const ring = directions.map(([u, v], i) => cagePoint(u, v, 0, i));
  const shoulders = [1, -1].map((faceSign) => Array.from({ length: shoulderSides }, (_, i) => {
    const sector = i * (sides / shoulderSides);
    const [u, v] = directions[sector];
    return cagePoint(u * shoulderRadius, v * shoulderRadius, faceSign * shoulderHeight, sector);
  }));
  const poles = [cagePoint(0, 0, poleHeight, -1), cagePoint(0, 0, -poleHeight, -1)];
  const shell = [...ring, ...shoulders[0], ...shoulders[1], ...poles];
  const connections = [];
  function connect(a, b, stiffness) {
    connections.push({
      a, b, compliance: (1 - stiffness) / stiffness,
      length: Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z), impulse: 0,
    });
  }
  for (let i = 0; i < sides; i++) {
    connect(hub, ring[i], stack ? 0.44 : 0.21);
    connect(ring[i], ring[(i + 1) % sides], stack ? 0.65 : 0.36);
    connect(ring[i], ring[(i + 4) % sides], stack ? 0.38 : 0.17);
  }
  for (let i = 0; i < shoulderSides; i++) {
    const sector = i * (sides / shoulderSides);
    const next = (i + 1) % shoulderSides;
    for (let faceIndex = 0; faceIndex < 2; faceIndex++) {
      const shoulder = shoulders[faceIndex][i];
      connect(shoulder, shoulders[faceIndex][next], 0.34);
      connect(shoulder, ring[sector], 0.24);
      connect(shoulder, ring[(sector + sides - 1) % sides], 0.18);
      connect(shoulder, ring[(sector + 1) % sides], 0.18);
      connect(poles[faceIndex], shoulder, 0.26);
    }
    connect(shoulders[0][i], shoulders[1][i], 0.23);
  }
  connect(poles[0], poles[1], 0.27);
  connect(hub, poles[0], 0.18);
  connect(hub, poles[1], 0.18);
  return {
    hub, ring, shoulders, poles, shell, connections, rx, lane, depth, thickness, active: false, touching: false,
    orientation, angularVelocity, pendingSpin: new Vector3(), basis, flex: new Float32Array(sides),
    contactLoad: 0, volumeGradient: new Float64Array(shell.length * 3), restVolume: cageVolume(shell, hub),
    points: [hub, ...shell], textureAngle: random() * tau, shade: 0.84 + random() * 0.16,
    burn: 0.16 + random() * 0.72,
    onFloor: false, hasSupport: false, supportX: 0, supportZ: 0, supportBody: null,
    sleeping: false, quietSteps: 0,
    restNormal: new Vector3(0, 1, 0),
    edgeUnevenness: [(random() - 0.5) * 0.19, (random() - 0.5) * 0.16],
    crumbs: [], cooldown: 0, inverseMass: 1 / (rx * rx * thickness),
  };
}

function heroScale(height) {
  const tallViewport = 1 - clamp((height - 16) * 0.008, 0, 0.085);
  return clamp(Math.sqrt(height / 10) * tallViewport, 0.57, 2.2);
}

export function makeWorld(height, stacks, seed = 73, settings = defaultPhysics) {
  const random = randomSource(stacks ? 399 : seed);
  const floor = -height / 2 + 0.26;
  const bodies = [];
  const sizeScale = stacks ? 1 : heroScale(height);
  if (stacks) {
    const step = height * 0.095;
    const radius = Math.min(2.08, step * 3.8);
    const thickness = step * 0.76;
    stacks.forEach((count, column) => {
      const lane = worldWidth * ((column + 0.5) / stacks.length - 0.5);
      for (let i = 0; i < count; i++) {
        const y = height * -0.48 + step * (i + 0.5);
        bodies.push(makeBody(lane + (random() - 0.5) * 0.16, y,
          radius * (0.92 + random() * 0.08), thickness, random, lane));
      }
    });
  } else {
    // Spread the batch across the width, then shuffle where each drop starts.
    // Each interval contributes once without creating fixed vertical lanes.
    const spawnPositions = Array.from({ length: heroLatkeCount }, (_, i) =>
      (i + random()) / heroLatkeCount * 2 - 1);
    for (let i = spawnPositions.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [spawnPositions[i], spawnPositions[j]] = [spawnPositions[j], spawnPositions[i]];
    }
    const spacing = 0.185 + height * 0.032;
    for (let i = 0; i < heroLatkeCount; i++) {
      const rx = 1.5 * sizeScale * (0.78 + random() * 0.39);
      const x = spawnPositions[i] * (worldWidth / 2 + wallOverhang - rx);
      const y = height / 2 + rx + 0.08 + (i + random() * 1.75) * spacing;
      const body = makeBody(x, y, rx, rx * (0.138 + random() * 0.030), random);
      const vx = (random() - 0.5) * 5.2;
      const vy = -(0.45 + random() * 2.8);
      const vz = (random() - 0.5) * 1.8;
      // The solver stores velocity as the displacement from the previous step.
      for (const p of body.points) {
        p.px -= vx * stepTime;
        p.py -= vy * stepTime;
        p.pz -= vz * stepTime;
      }
      bodies.push(body);
    }
  }
  return { height, floor, bodies, random, settings, sizeScale, stack: Boolean(stacks) };
}

function crack(body, index, dx, dy, { random, settings }) {
  const edge = body.ring[index];
  if (body.cooldown > 0 || edge.chip > 0.075 || body.crumbs.length >= 35) return;
  const big = random() < Math.min(0.72, settings.crumbliness * 0.43);
  edge.chip = (0.13 + random() * (big ? 0.18 : 0.10)) * Math.min(1.2, settings.crumbliness);
  body.cooldown = 0.155;
  const pieces = Math.min(35 - body.crumbs.length, 4 + Math.floor(random() * 4 * settings.crumbliness));
  for (let i = 0; i < pieces; i++) {
    const spread = (random() - 0.5) * (i === 0 ? 0.04 : 0.19);
    body.crumbs.push({
      x: edge.x + spread, y: edge.y - i * 0.013, z: edge.z + 0.045 + spread,
      vx: dx * (0.55 + random() * 0.51) + (random() - 0.5) * 0.96,
      vy: Math.min(0.87, Math.max(0.04, dy * 0.64 + random() * 0.49)),
      vz: (random() - 0.27) * 0.67,
      size: i === 0 ? (big ? 0.165 + random() * 0.09 : 0.106 + random() * 0.047)
        : i === 1 && big ? 0.088 + random() * 0.065 : 0.028 + random() * 0.069,
      seed: Math.floor(random() * 0xffffffff),
      angle: random() * tau, spin: (random() - 0.5) * 8,
    });
  }
}

function flexEdge(body, index, amount, flexibility) {
  if (body.lane !== undefined) return;
  for (let i = -4; i <= 4; i++) {
    const sector = (index + i + sides) % sides;
    const weight = (1 - Math.abs(i) / 5) ** 1.3;
    body.flex[sector] = clamp(body.flex[sector] + amount * weight * flexibility, -body.rx * 0.24, body.rx * 0.24);
  }
}

function projectConnections(body, tension) {
  for (const link of body.connections) {
    const { a, b, length, compliance } = link;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dz = b.z - a.z;
    const distance = Math.sqrt(dx * dx + dy * dy + dz * dz) || 0.0001;
    const error = distance - length;
    const stretch = Math.max(0, error / length);
    // Links pull progressively harder as they stretch, while compression stays more compliant.
    const softness = compliance / (tension * (1 + Math.min(1.8, stretch * 8)));
    const correction = (error - softness * link.impulse) / (2 + softness);
    link.impulse += correction;
    const factor = correction / distance;
    const x = dx * factor;
    const y = dy * factor;
    const z = dz * factor;
    const damping = 0.95;
    a.x += x;
    a.y += y;
    a.z += z;
    b.x -= x;
    b.y -= y;
    b.z -= z;
    a.px += x * damping;
    a.py += y * damping;
    a.pz += z * damping;
    b.px -= x * damping;
    b.py -= y * damping;
    b.pz -= z * damping;
  }
}

function cageVolume(shell, hub, gradient) {
  let volume = 0;
  if (gradient) gradient.fill(0);
  for (let i = 0; i < cageFaces.length; i += 3) {
    const a = shell[cageFaces[i]];
    const b = shell[cageFaces[i + 1]];
    const c = shell[cageFaces[i + 2]];
    const ax = a.x - hub.x;
    const ay = a.y - hub.y;
    const az = a.z - hub.z;
    const bx = b.x - hub.x;
    const by = b.y - hub.y;
    const bz = b.z - hub.z;
    const cx = c.x - hub.x;
    const cy = c.y - hub.y;
    const cz = c.z - hub.z;
    const nx = (by * cz - bz * cy) / 6;
    const ny = (bz * cx - bx * cz) / 6;
    const nz = (bx * cy - by * cx) / 6;
    volume += ax * nx + ay * ny + az * nz;
    if (!gradient) continue;
    const j = cageFaces[i] * 3;
    const k = cageFaces[i + 1] * 3;
    const l = cageFaces[i + 2] * 3;
    gradient[j] += nx;
    gradient[j + 1] += ny;
    gradient[j + 2] += nz;
    gradient[k] += (cy * az - cz * ay) / 6;
    gradient[k + 1] += (cz * ax - cx * az) / 6;
    gradient[k + 2] += (cx * ay - cy * ax) / 6;
    gradient[l] += (ay * bz - az * by) / 6;
    gradient[l + 1] += (az * bx - ax * bz) / 6;
    gradient[l + 2] += (ax * by - ay * bx) / 6;
  }
  return volume;
}

function restoreVolume(body, tension) {
  const { shell, hub, volumeGradient, restVolume } = body;
  const current = cageVolume(shell, hub, volumeGradient);
  const error = restVolume - current;
  if (Math.abs(error) < restVolume * 0.012) return;
  let strength = 0;
  for (const value of volumeGradient) strength += value * value;
  const correction = clamp(error, -restVolume * 0.15, restVolume * 0.15)
    / Math.max(0.0001, strength * (1 + 1.15 / tension));
  for (let i = 0; i < shell.length; i++) {
    const p = shell[i];
    const x = volumeGradient[i * 3] * correction;
    const y = volumeGradient[i * 3 + 1] * correction;
    const z = volumeGradient[i * 3 + 2] * correction;
    p.x += x;
    p.y += y;
    p.z += z;
    p.px += x * 0.96;
    p.py += y * 0.96;
    p.pz += z * 0.96;
  }
}

function contactEdge(body, nx, ny, nz = 0) {
  const { hub, basis, thickness, shell, ring } = body;
  const alongNormal = basis.normal[0] * nx + basis.normal[1] * ny + basis.normal[2] * nz;
  // Near the plane of the disc, only the equator can be its outermost surface.
  const points = Math.abs(alongNormal) > 0.12 ? shell : ring;
  let contact = ring[0];
  let support = -Infinity;
  for (const p of points) {
    const chip = p.sector < 0 ? 0 : ring[p.sector].chip;
    const value = ((p.x - hub.x) * nx + (p.y - hub.y) * ny + (p.z - hub.z) * nz) * (1 - chip * 0.6);
    if (value > support) {
      support = value;
      contact = p;
    }
  }
  const padding = body.lane === undefined ? 0.17 : 0.01;
  return { point: contact, index: contact.sector, support: Math.max(0, support + Math.abs(alongNormal) * thickness * padding) };
}

function shiftContact(p, dx, dy) {
  p.x += dx;
  p.y += dy;
  // Positional contact recovery should not turn into an upward kick on the next step.
  p.px += dx;
  p.py += dy;
}

function separate(body, { index, point: contact }, dx, dy) {
  for (const p of body.points) {
    const distance = Math.hypot(p.x - contact.x, p.y - contact.y, p.z - contact.z);
    const local = Math.max(0, 1 - distance / (body.rx * 1.05));
    const weight = 0.18 + 0.82 * local * local;
    shiftContact(p, dx * weight, dy * weight);
  }
  if (index < 0) {
    shiftContact(contact, dx * 0.34, dy * 0.34);
    return;
  }
  if (contact !== body.ring[index]) shiftContact(contact, dx * 0.21, dy * 0.21);
  for (let i = -2; i <= 2; i++) {
    const p = body.ring[(index + i + sides) % sides];
    const soften = 0.30 - Math.abs(i) * 0.07;
    shiftContact(p, dx * soften, dy * soften);
  }
}

function collide(a, b, contacts, held) {
  const dx = b.hub.x - a.hub.x;
  const dy = b.hub.y - a.hub.y;
  const stack = a.lane !== undefined;
  if (Math.abs(dx) > a.rx + b.rx || Math.abs(dy) > a.rx + b.rx) return;
  const dz = b.hub.z - a.hub.z;
  if (!stack && Math.abs(dz) > 0.08) {
    const direction = Math.sign(dz);
    const back = contactEdge(a, 0, 0, direction).support;
    const front = contactEdge(b, 0, 0, -direction).support;
    if (Math.abs(dz) >= back + front) return;
  }
  const signX = dx < 0 ? -1 : 1;
  const horizontal = Math.max(0.15,
    (stack ? 0.92 : 0.97) * (contactEdge(a, signX, 0).support + contactEdge(b, -signX, 0).support));
  if (Math.abs(dx) >= horizontal) return;

  // A flattened contact proxy follows the deformed rim. In-plane support narrows the search
  // before the contact normal is solved, keeping nearby latkes from repelling through air.
  const signY = dy < 0 ? -1 : 1;
  const supportA = contactEdge(a, 0, signY);
  const supportB = contactEdge(b, 0, -signY);
  const vertical = (supportA.support + supportB.support) * (stack ? 1.0 : 0.99)
    + (a.thickness + b.thickness) * 0.06;
  const distance = Math.hypot(dx / horizontal, dy / vertical);
  if (distance >= 1) return;
  const nx0 = dx / (horizontal * horizontal);
  const ny0 = dy / (vertical * vertical);
  const length = Math.hypot(nx0, ny0);
  const nx = length > 0.00001 ? nx0 / length : 0;
  const ny = length > 0.00001 ? ny0 / length : 1;
  const overlap = length > 0.00001 ? (1 - distance) * distance / length : vertical;
  if (a.sleeping || b.sleeping) {
    const approach = contactApproach(a, b, nx, ny);
    const pushed = (a === held || b === held) && overlap > Math.min(a.thickness, b.thickness) * 0.25;
    if (approach > wakeImpact || pushed) {
      wakeBody(a);
      wakeBody(b);
    }
  }
  const massA = a.sleeping ? 0 : a.inverseMass;
  const massB = b.sleeping ? 0 : b.inverseMass;
  const impulse = Math.min(0.077, overlap * 0.58) / (massA + massB);

  a.touching = b.touching = true;
  if (Math.abs(ny) > 0.02) {
    const upper = ny >= 0 ? b : a;
    const lower = ny >= 0 ? a : b;
    if (!upper.sleeping) {
      if (!upper.supportBody?.sleeping) upper.supportBody = lower;
      if (Math.abs(ny) > 0.35) {
        const direction = Math.sign(ny);
        upper.hasSupport = true;
        upper.supportX = dx * direction;
        upper.supportZ = dz * direction;
      }
    }
  }
  const left = contactEdge(a, nx, ny);
  const right = contactEdge(b, -nx, -ny);
  if (massA) separate(a, left, -nx * impulse * massA, -ny * impulse * massA);
  if (massB) separate(b, right, nx * impulse * massB, ny * impulse * massB);
  if (contacts) contacts.push({ a, b, nx, ny, left, right });
}

function changeVelocity(body, vx, vy) {
  for (const p of body.points) {
    p.px -= vx;
    p.py -= vy;
  }
}

function applyAngularImpulse(body, edge, impulseX, impulseY, transfer) {
  if (transfer <= 0) return;
  const x = edge.x - body.hub.x;
  const y = edge.y - body.hub.y;
  const z = edge.z - body.hub.z;
  const torqueX = -z * impulseY;
  const torqueY = z * impulseX;
  const torqueZ = x * impulseY - y * impulseX;
  const [nx, ny, nz] = body.basis.normal;
  const alongNormal = torqueX * nx + torqueY * ny + torqueZ * nz;
  // A thin disc has about twice the moment of inertia about its face normal as across a diameter.
  const scale = transfer * body.inverseMass / (stepTime * 0.25 * body.rx ** 2);
  body.pendingSpin.x += (torqueX - nx * alongNormal * 0.5) * scale;
  body.pendingSpin.y += (torqueY - ny * alongNormal * 0.5) * scale;
  body.pendingSpin.z += (torqueZ - nz * alongNormal * 0.5) * scale;
}

function dentShell(body, contact, directionX, directionY, speed, flexibility) {
  if (body.lane !== undefined) return;
  const [nx, ny, nz] = body.basis.normal;
  const inward = directionX * nx + directionY * ny;
  const sign = Math.sign(inward);
  const depth = Math.min(body.thickness * 0.29, speed * 0.78 * flexibility) * Math.abs(inward);
  if (depth < 0.002) return;
  const face = sign > 0 ? 1 : 0;
  const shoulder = body.shoulders[face];
  function compress(p) {
    const radius = Math.hypot(p.x - contact.x, p.y - contact.y, p.z - contact.z);
    const pressure = depth * sign * Math.max(0.16, 1 - radius / body.rx);
    p.dent = clamp(p.dent + pressure, -body.thickness * 0.31, body.thickness * 0.31);
  }
  compress(body.poles[face]);
  for (const p of shoulder) compress(p);
}

function contactApproach(a, b, nx, ny) {
  const vx = b.hub.x - b.hub.px - a.hub.x + a.hub.px;
  const vy = b.hub.y - b.hub.py - a.hub.y + a.hub.py;
  return -(vx * nx + vy * ny);
}

function wakeBody(body) {
  if (!body.sleeping) return;
  body.sleeping = false;
  body.quietSteps = 0;
}

function settleBody(body, held) {
  if (body.sleeping) return;
  const supported = body.onFloor || body.supportBody?.sleeping;
  const { x, y, z, px, py, pz } = body.hub;
  const speedSq = (x - px) ** 2 + (y - py) ** 2 + (z - pz) ** 2;
  const spinSq = body.angularVelocity.lengthSq();
  if (held || speedSq > 0.038 ** 2 || spinSq > 0.55 ** 2) {
    body.quietSteps = 0;
    return;
  }
  if (body.touching && speedSq < 0.035 ** 2 && spinSq < 0.45 ** 2) {
    // Reduce contact chatter before the body sleeps, so the last frame does not
    // remove visible motion all at once.
    body.angularVelocity.multiplyScalar(0.82);
    for (const p of body.points) {
      p.px += (p.x - p.px) * 0.28;
      p.py += (p.y - p.py) * 0.28;
      p.pz += (p.z - p.pz) * 0.28;
    }
  }
  const quiet = supported && speedSq < 0.030 ** 2 && spinSq < 0.34 ** 2;
  body.quietSteps = quiet ? body.quietSteps + 1 : Math.max(0, body.quietSteps - 2);
  if (body.quietSteps < sleepDelay) return;
  body.sleeping = true;
  body.angularVelocity.set(0, 0, 0);
  body.pendingSpin.set(0, 0, 0);
  body.flex.fill(0);
  for (const p of body.points) {
    p.px = p.x;
    p.py = p.y;
    p.pz = p.z;
    p.dent = 0;
  }
}

function resolveImpact({ a, b, nx, ny, left, right }, world) {
  const vx = b.hub.x - b.hub.px - a.hub.x + a.hub.px;
  const vy = b.hub.y - b.hub.py - a.hub.y + a.hub.py;
  const approach = -(vx * nx + vy * ny);
  if (approach <= 0) return;
  const massA = a.sleeping ? 0 : a.inverseMass;
  const massB = b.sleeping ? 0 : b.inverseMass;
  const inverseMass = massA + massB;
  const elasticity = approach > reboundThreshold ? world.settings.restitution : 0;
  const normalImpulse = approach * (1 + elasticity) * 0.84 / inverseMass;
  const slip = vx * -ny + vy * nx;
  const frictionLimit = world.settings.friction * 0.88 * normalImpulse;
  const frictionImpulse = clamp(-slip / inverseMass, -frictionLimit, frictionLimit);
  const impulseX = nx * normalImpulse - ny * frictionImpulse;
  const impulseY = ny * normalImpulse + nx * frictionImpulse;
  const transfer = world.settings.spinTransfer * (world.stack ? 0.31 : 1);
  if (massA) {
    changeVelocity(a, -impulseX * massA, -impulseY * massA);
    if (approach > 0.022) {
      applyAngularImpulse(a, left.point, -impulseX, -impulseY, transfer);
      dentShell(a, left.point, -nx, -ny, approach, world.settings.flexibility);
      if (!world.stack && left.index >= 0) {
        const turn = a.basis.normal[1] >= 0 ? 1 : -1;
        flexEdge(a, left.index, -turn * approach * 0.9, world.settings.flexibility);
      }
    }
  }
  if (massB) {
    changeVelocity(b, impulseX * massB, impulseY * massB);
    if (approach > 0.022) {
      applyAngularImpulse(b, right.point, impulseX, impulseY, transfer);
      dentShell(b, right.point, nx, ny, approach, world.settings.flexibility);
      if (!world.stack && right.index >= 0) {
        const turn = b.basis.normal[1] >= 0 ? 1 : -1;
        flexEdge(b, right.index, turn * approach * 1.9, world.settings.flexibility);
        if (approach > 0.067 / world.settings.crumbliness && world.random() < 0.49) {
          crack(b, right.index, -nx * 0.54, 0.19, world);
        }
      }
    }
  }
}

function settleBounds(body, world, impactAllowed = false) {
  const { floor } = world;
  const bottom = contactEdge(body, 0, -1);
  const penetration = floor + bottom.support - body.hub.y;
  if (penetration > 0) {
    body.touching = body.onFloor = true;
    const vx = body.hub.x - body.hub.px;
    const impact = Math.max(0, body.hub.py - body.hub.y);
    const contactCompression = Math.min(penetration, body.thickness * 0.075);
    const correction = penetration - contactCompression * 0.48;
    for (const p of body.points) shiftContact(p, 0, correction);
    if (impact > 0) {
      const rebound = impactAllowed && impact > reboundThreshold ? impact * world.settings.restitution : 0;
      const friction = Math.min(Math.abs(vx), (impact + rebound) * world.settings.friction) * Math.sign(vx);
      changeVelocity(body, -friction, impact + rebound);
      if (impactAllowed && impact > 0.028) {
        const transfer = world.settings.spinTransfer * (world.stack ? 0.31 : 1);
        applyAngularImpulse(body, bottom.point, -friction / body.inverseMass, (impact + rebound) / body.inverseMass, transfer);
        dentShell(body, bottom.point, 0, 1, impact, world.settings.flexibility);
      }
    }
    if (impactAllowed && !world.stack && bottom.index >= 0 && impact > 0.028) {
      const sign = body.basis.normal[1] >= 0 ? 1 : -1;
      flexEdge(body, bottom.index, sign * impact * 2.2, world.settings.flexibility);
    }
    if (impactAllowed && !world.stack && bottom.index >= 0 && impact > 0.073 / world.settings.crumbliness && world.random() < 0.57) {
      crack(body, bottom.index, vx * 12, 0.16, world);
    }
  }
  const wall = worldWidth / 2 + (world.stack ? 0 : wallOverhang);
  const left = contactEdge(body, -1, 0).support - body.hub.x - wall;
  const right = body.hub.x + contactEdge(body, 1, 0).support - wall;
  const wallShift = Math.max(0, left) - Math.max(0, right);
  if (wallShift !== 0) {
    for (const p of body.points) shiftContact(p, wallShift, 0);
    const vx = body.hub.x - body.hub.px;
    if (vx * wallShift < 0) changeVelocity(body, -vx, 0);
  }
}

function rotateBody(body, spinDamping, held) {
  const { angularVelocity, pendingSpin, orientation, hub, shell } = body;
  angularVelocity.addScaledVector(pendingSpin, 0.24);
  pendingSpin.multiplyScalar(0.76);
  if (!held && body.contactLoad > 0.002) {
    face.copy(localZ).applyQuaternion(orientation);
    // The ground is level. Offset contacts between craggy edges can hold a slight tilt.
    if (!body.onFloor && body.hasSupport) {
      const range = body.lane === undefined ? 0.135 : 0.085;
      const [unevenX, unevenZ] = body.edgeUnevenness;
      contactUp.set(clamp(unevenX + body.supportX * 0.036, -range, range), 1,
        clamp(unevenZ + body.supportZ * 0.046, -range, range)).normalize();
    } else {
      contactUp.copy(up);
    }
    body.restNormal.lerp(contactUp, 0.075).normalize();
    const nearestFace = face.dot(body.restNormal) >= 0 ? 1 : -1;
    tiltAxis.crossVectors(face, body.restNormal).multiplyScalar(nearestFace);
    angularVelocity.multiplyScalar(1 - (1 - spinDamping) * body.contactLoad)
      .addScaledVector(tiltAxis, 20 * stepTime * body.contactLoad);
  } else {
    angularVelocity.multiplyScalar(0.9915);
  }
  const speed = angularVelocity.length();
  if (speed < 0.0001) return;
  angularAxis.copy(angularVelocity).multiplyScalar(1 / speed);
  spinStep.setFromAxisAngle(angularAxis, speed * stepTime);
  orientation.premultiply(spinStep).normalize();
  readBasis(body);
  for (const p of shell) {
    offset.set(p.x - hub.x, p.y - hub.y, p.z - hub.z).applyQuaternion(spinStep);
    p.x = hub.x + offset.x;
    p.y = hub.y + offset.y;
    p.z = hub.z + offset.z;
    offset.set(p.px - hub.px, p.py - hub.py, p.pz - hub.pz).applyQuaternion(spinStep);
    p.px = hub.px + offset.x;
    p.py = hub.py + offset.y;
    p.pz = hub.pz + offset.z;
  }
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function limitBending(body, flexibility) {
  const { hub, ring, rx, thickness, basis } = body;
  const { x, y, normal: [nx, ny, nz] } = basis;
  for (let i = 0; i < sides; i++) {
    const p = ring[i];
    const dx = p.x - hub.x;
    const dy = p.y - hub.y;
    const dz = p.z - hub.z;
    const [u, v] = directions[i];
    const px = dx * x[0] + dy * x[1] + dz * x[2];
    const py = dx * y[0] + dy * y[1] + dz * y[2];
    const radial = px * u + py * v;
    const tangent = py * u - px * v;
    const lift = dx * nx + dy * ny + dz * nz;
    // Adjacent sectors can curl out of plane while a narrow radial bound keeps them from crossing.
    const radius = clamp(radial, rx * 0.61, rx * 1.2);
    const radialCorrection = radius - radial;
    const tangentLimit = radius * 0.18;
    const tangentCorrection = clamp(tangent, -tangentLimit, tangentLimit) - tangent;
    const curl = body.lane !== undefined ? thickness * 0.2 : rx * 0.28 * flexibility;
    const liftCorrection = clamp(lift, -curl, curl) - lift;
    const cx = radialCorrection * u - tangentCorrection * v;
    const cy = radialCorrection * v + tangentCorrection * u;
    const adjustX = cx * x[0] + cy * y[0] + liftCorrection * nx;
    const adjustY = cx * x[1] + cy * y[1] + liftCorrection * ny;
    const adjustZ = cx * x[2] + cy * y[2] + liftCorrection * nz;
    shiftContact(p, adjustX, adjustY);
    p.z += adjustZ;
    p.pz += adjustZ;
  }
}

function limitShell(body, flexibility) {
  const { hub, ring, poles, shoulders, thickness, basis, rx } = body;
  const [nx, ny, nz] = basis.normal;
  // Cross-body springs restore thickness. This bound lets a face dent without crossing the center plane.
  for (let faceIndex = 0; faceIndex < 2; faceIndex++) {
    const sign = faceIndex === 0 ? 1 : -1;
    const shoulder = shoulders[faceIndex];
    for (let i = 0; i <= shoulderSides; i++) {
      const isPole = i === shoulderSides;
      const p = isPole ? poles[faceIndex] : shoulder[i];
      const rim = isPole ? hub : ring[p.sector];
      const radial = isPole ? 0 : shoulderRadius;
      const dx = p.x - (hub.x + radial * (rim.x - hub.x));
      const dy = p.y - (hub.y + radial * (rim.y - hub.y));
      const dz = p.z - (hub.z + radial * (rim.z - hub.z));
      const localHeight = dx * nx + dy * ny + dz * nz;
      const base = thickness * (isPole ? poleHeight : shoulderHeight);
      const min = base * Math.max(0.3, 0.76 - flexibility * 0.22);
      const max = base * (1.2 + flexibility * 0.24);
      const axial = clamp(localHeight * sign, min, max) * sign - localHeight;
      const px = dx - localHeight * nx;
      const py = dy - localHeight * ny;
      const pz = dz - localHeight * nz;
      const slip = Math.hypot(px, py, pz);
      const shear = slip < 0.0001 ? 0 : Math.max(0, 1 - rx * 0.079 / slip);
      shiftContact(p, nx * axial - px * shear, ny * axial - py * shear);
      p.z += nz * axial - pz * shear;
      p.pz += nz * axial - pz * shear;
    }
  }
}

function pullGrab(body, grab, { gravity, stringStiffness, stringDamping }) {
  const handle = grab.index < 0 ? body.hub : body.ring[grab.index];
  grab.followX ??= handle.x + grab.offsetX;
  grab.startGrabY ??= handle.y + grab.offsetY;
  grab.followY ??= grab.startGrabY;
  grab.followX += (grab.x - grab.followX) * 0.58;
  grab.followY += (grab.y - grab.followY) * 0.58;
  const dx = grab.followX - grab.offsetX - handle.x;
  const dy = grab.followY - grab.offsetY - handle.y;
  const vx = (handle.x - handle.px) / stepTime;
  const vy = (handle.y - handle.py) / stepTime;
  // Near-critical damping lets the string ease into the pointer target instead of
  // carrying the latke through it when the spring releases its stored energy.
  const damping = Math.max(stringDamping, Math.sqrt(stringStiffness) * 2);
  let pullX = dx * stringStiffness - vx * damping;
  let pullY = dy * stringStiffness - vy * damping;
  const force = Math.hypot(pullX, pullY);
  if (force > 360) {
    pullX *= 360 / force;
    pullY *= 360 / force;
  }
  // Most of the pull translates the cage. The attachment gets an extra local
  // pull, and the offset from the center gives the same force a lever arm.
  const stepForce = stepTime ** 2;
  for (const point of body.points) {
    point.px -= pullX * stepForce * 0.9;
    point.py -= pullY * stepForce * 0.9;
  }
  handle.px -= pullX * stepForce * 0.1;
  handle.py -= pullY * stepForce * 0.1;

  const x = handle.x - body.hub.x;
  const y = handle.y - body.hub.y;
  const z = handle.z - body.hub.z;
  const torqueScale = 0.7 * stepTime / body.rx ** 2;
  // Once lifted, gravity still pulls the body down around the held point,
  // even when the translation spring is braking an upward overshoot.
  const lift = clamp((grab.followY - grab.startGrabY) / body.rx, 0, 1);
  const torquePullY = lift > 0 ? Math.max(pullY, gravity * lift) : pullY;
  offset.set(-z * torquePullY, z * pullX, x * torquePullY - y * pullX);
  offset.multiplyScalar(torqueScale).clampLength(0, 0.28);
  body.angularVelocity.add(offset);
}

function integrate(body, world, grab) {
  const { height, settings } = world;
  body.cooldown -= stepTime;
  const held = grab?.body === body;
  if (held) {
    pullGrab(body, grab, settings);
    body.angularVelocity.multiplyScalar(0.94);
    body.pendingSpin.multiplyScalar(0.3);
  }
  if (body.lane !== undefined) {
    const force = (body.lane - body.hub.x) * 0.012;
    for (const p of body.points) p.px -= force;
  }
  body.contactLoad += ((body.touching ? 1 : 0) - body.contactLoad) * 0.23;
  rotateBody(body, settings.spinDamping, held);
  const { normal: [normalX, normalY, normalZ] } = body.basis;
  const { hub } = body;
  hub.pz -= (body.depth - hub.z) * 0.022;
  for (let i = 0; i < sides; i++) {
    const p = body.ring[i];
    const lift = (p.x - hub.x) * normalX + (p.y - hub.y) * normalY + (p.z - hub.z) * normalZ;
    const flex = body.flex[i];
    const speed = (p.x - p.px - hub.x + hub.px) * normalX + (p.y - p.py - hub.y + hub.py) * normalY
      + (p.z - p.pz - hub.z + hub.pz) * normalZ;
    const force = (flex - lift) * (0.032 + 0.011 * settings.tension) - speed * 0.135;
    p.px -= force * normalX;
    p.py -= force * normalY;
    p.pz -= force * normalZ;
    body.flex[i] *= 0.966;
  }
  const airX = world.stack ? 0.86 : settings.airDrag - 0.028;
  const dragX = held ? 0.95 : airX + (0.80 - airX) * body.contactLoad;
  const floorContact = body.onFloor ? body.contactLoad : 0;
  const dragY = held ? 0.994 : settings.airDrag + (0.83 - settings.airDrag) * floorContact;
  body.touching = body.onFloor = body.hasSupport = false;
  body.supportBody = null;
  for (const p of body.points) {
    if (Math.abs(p.dent) > 0.00003) {
      const force = p.dent * 0.14;
      p.px -= normalX * force;
      p.py -= normalY * force;
      p.pz -= normalZ * force;
      p.dent *= 0.91;
    }
    const vx = (p.x - p.px) * dragX;
    const velocityY = (p.y - p.py) * dragY;
    const vy = held ? clamp(velocityY, -0.24, 0.24) : velocityY;
    const vz = (p.z - p.pz) * 0.84;
    p.pz = p.z;
    p.px = p.x;
    p.py = p.y;
    p.x += vx;
    p.z += vz;
    p.y += vy - settings.gravity * stepTime ** 2;
  }
  if (body.hub.y < height / 2 + body.rx) body.active = true;
}

function stepCrumbs(body, world) {
  const { floor, settings } = world;
  const wall = worldWidth / 2 + wallOverhang - 0.05;
  for (const crumb of body.crumbs) {
    if (crumb.sleeping) continue;
    crumb.vy -= settings.gravity * 1.41 * stepTime;
    crumb.x += crumb.vx * stepTime;
    crumb.y += crumb.vy * stepTime;
    crumb.z += crumb.vz * stepTime;
    crumb.vz *= 0.975;
    crumb.angle += crumb.spin * stepTime;
    if (crumb.y < floor + 0.04) {
      crumb.y = floor + 0.04;
      crumb.vy = Math.abs(crumb.vy) * 0.12;
      crumb.vx *= 0.73;
      crumb.spin *= 0.55;
      if (Math.abs(crumb.vx) < 0.035 && Math.abs(crumb.vy) < 0.035 && Math.abs(crumb.vz) < 0.035) {
        crumb.sleeping = true;
      }
    }
    if (Math.abs(crumb.x) > wall) {
      crumb.x = Math.sign(crumb.x) * wall;
      crumb.vx *= -0.38;
    }
  }
}

function scaleCage(body, ratio) {
  const { hub } = body;
  body.rx *= ratio;
  body.thickness *= ratio;
  body.restVolume *= ratio ** 3;
  body.inverseMass /= ratio ** 3;
  for (const p of body.shell) {
    p.x = hub.x + (p.x - hub.x) * ratio;
    p.y = hub.y + (p.y - hub.y) * ratio;
    p.z = hub.z + (p.z - hub.z) * ratio;
    p.px = hub.px + (p.px - hub.px) * ratio;
    p.py = hub.py + (p.py - hub.py) * ratio;
    p.pz = hub.pz + (p.pz - hub.pz) * ratio;
    p.dent *= ratio;
  }
  for (const link of body.connections) link.length *= ratio;
  for (let i = 0; i < sides; i++) body.flex[i] *= ratio;
}

export function resizeWorld(world, height, widthRatio, grab) {
  const oldFloor = world.floor;
  const newFloor = -height / 2 + 0.26;
  const size = world.stack ? 1 : heroScale(height);
  const ratio = size / world.sizeScale;
  world.height = height;
  world.floor = newFloor;
  world.sizeScale = size;
  for (const body of world.bodies) {
    wakeBody(body);
    body.quietSteps = 0;
    const oldX = body.hub.x;
    const oldY = body.hub.y;
    // Resize the cages in place. Supported bodies expand with the pile below them.
    const expansion = body.touching ? Math.max(0, oldY - oldFloor) * (ratio - 1) * 0.64 : 0;
    const laneShift = body.lane === undefined ? oldX * (widthRatio - 1) * 0.70 : 0;
    scaleCage(body, ratio);
    for (const p of body.points) shiftContact(p, laneShift, newFloor - oldFloor + expansion);
    settleBounds(body, world);
    const dx = body.hub.x - oldX;
    for (const crumb of body.crumbs) {
      crumb.x = clamp(crumb.x + dx, -worldWidth / 2 - wallOverhang, worldWidth / 2 + wallOverhang);
      crumb.y += newFloor - oldFloor;
      crumb.size *= ratio;
    }
    if (grab?.body === body) {
      const shiftX = dx + grab.offsetX * (ratio - 1);
      const shiftY = body.hub.y - oldY + grab.offsetY * (ratio - 1);
      grab.offsetX *= ratio;
      grab.offsetY *= ratio;
      grab.x += shiftX;
      grab.y += shiftY;
      if (grab.followX !== undefined) {
        grab.followX += shiftX;
        grab.followY += shiftY;
        grab.startGrabY += shiftY;
      }
    }
    const wallPush = dx - laneShift;
    if (Math.abs(wallPush) > 0.001) changeVelocity(body, clamp(wallPush * 0.08, -0.04, 0.04), 0);
  }
}

export function stepWorld(world, grab) {
  const { bodies } = world;
  const contacts = world.contactBuffer ??= [];
  contacts.length = 0;
  if (grab) wakeBody(grab.body);
  for (const body of bodies) {
    if (!body.onFloor && body.supportBody && !body.supportBody.sleeping) wakeBody(body);
    stepCrumbs(body, world);
    if (body.sleeping) continue;
    for (const link of body.connections) link.impulse = 0;
    integrate(body, world, grab);
    settleBounds(body, world, true);
  }
  const candidates = world.collisionCandidates ??= [];
  candidates.length = 0;
  for (let i = 0; i < bodies.length; i++) {
    const a = bodies[i];
    for (let j = i + 1; j < bodies.length; j++) {
      const b = bodies[j];
      if (a.sleeping && b.sleeping) continue;
      const margin = a.rx + b.rx + 0.55;
      if (Math.abs(a.hub.x - b.hub.x) < margin && Math.abs(a.hub.y - b.hub.y) < margin) candidates.push(a, b);
    }
  }
  const passes = world.settings.solverPasses;
  for (let pass = 0; pass < passes; pass++) {
    for (const body of bodies) {
      if (body.sleeping) continue;
      projectConnections(body, world.settings.tension);
      if (pass === Math.min(2, passes - 1)) restoreVolume(body, world.settings.tension);
      limitBending(body, world.settings.flexibility);
      limitShell(body, world.settings.flexibility);
      settleBounds(body, world);
    }
    for (let pair = 0; pair < candidates.length; pair += 2) {
      collide(candidates[pair], candidates[pair + 1], pass === 0 ? contacts : null, grab?.body);
    }
  }
  for (const body of bodies) {
    if (body.sleeping) continue;
    limitBending(body, world.settings.flexibility);
    limitShell(body, world.settings.flexibility);
    settleBounds(body, world);
  }
  for (const contact of contacts) resolveImpact(contact, world);
  for (const body of bodies) settleBody(body, grab?.body === body);
}

// A tap sets off a small blast at (x, y): every latke within reach is thrown
// away from it, harder the closer it is, with an upward bias so a pile on the
// floor pops up rather than being driven into the ground.
export const blastSettings = { radius: 3.4, speed: 9.5, lift: 0.75, spin: 11 };

export function blast(world, x, y, z = 0, { radius, speed, lift, spin } = blastSettings) {
  const reach = radius * world.sizeScale;
  const { random } = world;
  const referenceInverseMass = 1 / (1.5 * world.sizeScale) ** 3 / 0.153;
  for (const body of world.bodies) {
    const dx = body.hub.x - x;
    const dy = body.hub.y - y;
    const length = Math.hypot(dx, dy) || 1;
    // Measure to the near rim, so a tap just beside a big latke still reaches it.
    const distance = Math.max(0, length - body.rx * 0.6);
    if (distance >= reach) continue;
    const falloff = (1 - distance / reach) ** 1.6;
    let nx = dx / length;
    let ny = dy / length + lift;
    const norm = Math.hypot(nx, ny);
    nx /= norm;
    ny /= norm;
    // Lighter latkes fly further, within limits.
    const massScale = clamp(Math.sqrt(body.inverseMass / referenceInverseMass), 0.7, 1.3);
    const kick = speed * falloff * massScale * stepTime;
    const kickZ = clamp(body.hub.z - z, -1, 1) * kick * 0.3;
    wakeBody(body);
    for (const p of body.points) {
      p.px -= nx * kick;
      p.py -= ny * kick;
      p.pz -= kickZ;
    }
    // Tumble across the push, with some randomness so neighbours don't spin in lockstep.
    body.angularVelocity.x += (ny * 0.4 + (random() - 0.5)) * spin * falloff;
    body.angularVelocity.y += (random() - 0.5) * spin * falloff * 0.6;
    body.angularVelocity.z += (-nx + (random() - 0.5) * 0.6) * spin * falloff;
    if (falloff > 0.45) {
      // Chip the edge nearest the blast.
      let nearest = 0;
      let nearestDistance = Infinity;
      body.ring.forEach((p, i) => {
        const d = (p.x - x) ** 2 + (p.y - y) ** 2;
        if (d < nearestDistance) {
          nearestDistance = d;
          nearest = i;
        }
      });
      crack(body, nearest, nx * 1.4 * falloff, 0.3 + falloff * 0.5, world);
    }
  }
  // Loose crumbs scatter too.
  for (const body of world.bodies) {
    for (const crumb of body.crumbs) {
      const dx = crumb.x - x;
      const dy = crumb.y - y;
      const distance = Math.hypot(dx, dy);
      if (distance >= reach) continue;
      const falloff = 1 - distance / reach;
      const length = distance || 1;
      crumb.sleeping = false;
      crumb.vx += dx / length * speed * 0.7 * falloff;
      crumb.vy += (dy / length + lift) * speed * 0.7 * falloff;
      crumb.spin += (random() - 0.5) * 20 * falloff;
    }
  }
}

export function worldIsMoving(world) {
  return world.bodies.some((body) => !body.sleeping || body.crumbs.some((crumb) => !crumb.sleeping));
}
