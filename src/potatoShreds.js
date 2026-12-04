import { BufferAttribute, BufferGeometry, Color, DataTexture, Mesh, MeshDepthMaterial, MeshStandardMaterial, NoColorSpace, RepeatWrapping, RGBAFormat, RGBADepthPacking, Vector2, Vector3 } from 'three';
import { randomSource, shoulderRadius, sides } from './physics';

const tau = Math.PI * 2;
const sectionSides = 8;
const golden = ['#e6a244', '#c87c28', '#df9438', '#b8631a', '#ebad56', '#a1521e', '#c47726'].map((hex) => new Color(hex));
const crisp = ['#b45d25', '#c9782f', '#df9842', '#a95624', '#e4ad5c'].map((hex) => new Color(hex));

function geometryData() {
  return { positions: [], colors: [], uvs: [], indices: [] };
}

function makePotatoNormalMap() {
  const size = 128;
  const heights = new Float32Array(size * size);
  const pixels = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const u = x / size * tau;
    const v = y / size * tau;
    const grain = Math.sin(v * 12 + Math.sin(u * 2) * 0.55) * 0.56
      + Math.sin(u * 19 + v * 3) * 0.17
      + Math.sin(u * 37 - v * 22) * 0.08;
    heights[y * size + x] = grain;
  }
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const index = y * size + x;
    const dx = heights[y * size + (x + 1) % size] - heights[y * size + (x + size - 1) % size];
    const dy = heights[((y + 1) % size) * size + x] - heights[((y + size - 1) % size) * size + x];
    const normal = new Vector3(-dx * 15, -dy * 15, 1).normalize();
    const pixel = index * 4;
    pixels[pixel] = (normal.x * 0.5 + 0.5) * 255;
    pixels[pixel + 1] = (normal.y * 0.5 + 0.5) * 255;
    pixels[pixel + 2] = (normal.z * 0.5 + 0.5) * 255;
    pixels[pixel + 3] = 255;
  }
  const texture = new DataTexture(pixels, size, size, RGBAFormat);
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.repeat.set(5, 2);
  texture.colorSpace = NoColorSpace;
  texture.needsUpdate = true;
  return texture;
}

const potatoNormalMap = makePotatoNormalMap();

function appendShred(data, random, {
  x, y, z, angle, length, width, depth, lift, rise, tint,
}) {
  const { positions, colors, uvs, indices } = data;
  const first = positions.length / 3;
  const segments = 4 + Math.floor(random() * 3);
  const forwardX = Math.cos(angle);
  const forwardY = Math.sin(angle);
  const bend = length * (random() - 0.5) * 0.32;
  const kink = length * (random() - 0.5) * 0.072;
  const twist = (random() - 0.5) * 1.46;
  const seed = random() * tau;
  const endShade = 0.76 + random() * 0.16;
  const redness = 0.84 + random() * 0.32;
  for (let section = 0; section <= segments; section++) {
    const along = section / segments;
    const center = along - 0.5;
    const arc = Math.sin(along * Math.PI);
    const offset = arc * bend + Math.sin(along * tau) * kink;
    const slope = Math.atan2(Math.PI * bend * Math.cos(along * Math.PI) + tau * kink * Math.cos(along * tau), length);
    const edgeX = -Math.sin(angle + slope);
    const edgeY = Math.cos(angle + slope);
    const baseX = x + forwardX * length * center - forwardY * offset;
    const baseY = y + forwardY * length * center + forwardX * offset;
    const baseZ = z + arc * lift + center * rise + Math.sin(center * tau + seed) * depth * 0.052;
    const taper = (0.21 + 0.79 * arc ** 0.52) * (0.83 + random() * 0.34);
    const sectionShade = endShade + (1.1 - endShade) * arc ** 0.43;
    const cooked = 0.91 + Math.sin(seed + section * 1.2) * 0.07;

    for (let side = 0; side < sectionSides; side++) {
      const a = side * tau / sectionSides + Math.PI / 8 + twist * center;
      const across = Math.cos(a);
      const up = Math.sin(a);
      const edge = across * width * taper * (0.46 + Math.cos(seed + section + side * 0.9) * 0.06);
      const crispness = 0.9 + random() * 0.18 + Math.abs(up) * 0.05;
      positions.push(baseX + edgeX * edge, baseY + edgeY * edge, baseZ + up * depth * taper * 0.5);
      uvs.push(along * 4, side / sectionSides);
      const shade = crispness * sectionShade;
      colors.push(
        tint.r * shade * redness,
        tint.g * shade * cooked * (1.08 - (redness - 0.84) * 0.44),
        tint.b * shade * cooked * cooked * (1.15 - (redness - 0.84) * 0.72),
      );
      if (section === segments) continue;
      const current = first + section * sectionSides + side;
      const next = first + section * sectionSides + (side + 1) % sectionSides;
      indices.push(current, next, current + sectionSides, next, next + sectionSides, current + sectionSides);
    }
  }
  const end = first + segments * sectionSides;
  for (let i = 1; i < sectionSides - 1; i++) {
    indices.push(first, first + i + 1, first + i, end, end + i, end + i + 1);
  }
}

function makeGeometry({ positions, colors, uvs, indices }, deform) {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
  geometry.setAttribute('color', new BufferAttribute(new Float32Array(colors), 3));
  geometry.setAttribute('uv', new BufferAttribute(new Float32Array(uvs), 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  if (deform) {
    // Set the radius and rim interpolation once. Only the 24 control points move on the CPU.
    const binding = new Float32Array(positions.length);
    for (let i = 0; i < positions.length; i += 3) {
      const angle = (Math.atan2(positions[i + 1], positions[i]) + tau) % tau;
      const sector = angle / tau * sides;
      binding[i] = Math.floor(sector);
      binding[i + 1] = sector - binding[i];
      binding[i + 2] = Math.hypot(positions[i], positions[i + 1]);
    }
    geometry.setAttribute('shredBinding', new BufferAttribute(binding, 3));
  }
  return geometry;
}

function layerShreds(data, random, count, layer) {
  for (let i = 0; i < count; i++) {
    const face = random() * tau;
    const edge = layer === 'rim';
    const radius = edge ? 0.79 + random() * 0.22 : Math.sqrt(random()) * 0.91;
    const length = 0.082 + random() ** 0.83 * (edge ? 0.34 : 0.36);
    const width = 0.017 + random() ** 1.15 * 0.043;
    const angle = !edge || random() < 0.44 ? random() * tau : face + (random() - 0.35) * Math.PI;
    const palette = edge || random() < radius * 0.53 ? crisp : golden;
    const tint = palette[Math.floor(random() * palette.length)];
    const elevated = random() ** 1.85;
    const bend = (random() - 0.47) * 0.27;
    const shoulder = 0.50 + elevated * 0.36 - radius ** 4 * 0.075;
    appendShred(data, random, {
      x: Math.cos(face) * radius,
      y: Math.sin(face) * radius,
      z: edge ? (random() - 0.49) * 1.24 : layer * shoulder,
      angle,
      length,
      width,
      depth: width * (5.15 + elevated * 2.25),
      lift: edge ? bend : layer * (0.049 + random() ** 1.65 * 0.18),
      rise: (random() - 0.5) * (edge ? 0.56 : 0.37),
      tint,
    });
  }
}

const surfaceFrame = `
  attribute vec3 shredBinding;
  uniform vec3 rim[${sides}];
  uniform float chips[${sides}];
  uniform vec3 skinNormal;
  uniform float skinThickness;
  uniform float deformNormalScale;
  uniform vec2 poleScale;
  uniform vec2 faceScale[${sides}];
  varying vec3 vShredPosition;

  void shredFrame(out vec3 radial, out vec3 across, out vec3 faceNormal, out float radius, out float thicknessScale) {
    int sector = int(shredBinding.x);
    int nextSector = (sector + 1) % ${sides};
    vec3 start = rim[sector];
    vec3 end = rim[nextSector];
    radial = mix(start, end, shredBinding.y);
    vec3 rimNormal = normalize(cross(radial, end - start));
    faceNormal = normalize(mix(skinNormal, rimNormal, smoothstep(0.08, 1.0, shredBinding.z) * 0.86));
    across = normalize(cross(faceNormal, radial));
    float cut = mix(chips[sector], chips[nextSector], shredBinding.y);
    radius = shredBinding.z - cut * max(0.0, (shredBinding.z - 0.59) / 0.41);
    vec2 measured = mix(faceScale[sector], faceScale[nextSector], shredBinding.y);
    vec2 scale = mix(poleScale, measured, min(1.0, shredBinding.z / ${shoulderRadius}));
    thicknessScale = position.z >= 0.0 ? scale.x : scale.y;
  }
`;

export function makePotatoShreds(seed, detail) {
  const random = randomSource(seed);
  const data = geometryData();
  layerShreds(data, random, Math.round(detail * 226), 1);
  layerShreds(data, random, Math.round(detail * 97), -1);
  layerShreds(data, random, Math.round(detail * 152), 'rim');

  const rim = { value: Array.from({ length: sides }, () => new Vector3()) };
  const chips = { value: new Float32Array(sides) };
  const skinNormal = { value: new Vector3() };
  const skinThickness = { value: 1 };
  const deformNormalScale = { value: 1 };
  const poleScale = { value: new Vector2(1, 1) };
  const faceScale = { value: Array.from({ length: sides }, () => new Vector2(1, 1)) };
  const uniforms = { rim, chips, skinNormal, skinThickness, deformNormalScale, poleScale, faceScale };
  const material = new MeshStandardMaterial({ vertexColors: true, roughness: 0.72, normalMap: potatoNormalMap });
  material.normalScale.set(0.28, 0.28);
  const depth = new MeshDepthMaterial({ depthPacking: RGBADepthPacking });
  function deform(shader, shaded) {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>${surfaceFrame}`);
    if (shaded) {
      shader.vertexShader = shader.vertexShader.replace('#include <beginnormal_vertex>', `
        vec3 radial, across, faceNormal;
        float radius, thicknessScale;
        shredFrame(radial, across, faceNormal, radius, thicknessScale);
        vec2 localRadial = normalize(position.xy + vec2(0.000001, 0.0));
        vec3 localX = normalize(radial) * localRadial.x - across * localRadial.y;
        vec3 localY = normalize(radial) * localRadial.y + across * localRadial.x;
        vec3 objectNormal = normalize((localX * normal.x + localY * normal.y) * deformNormalScale + faceNormal * normal.z);
      `);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
          varying vec3 vShredPosition;
          float potatoGrain(vec3 p) {
            vec3 q = fract(p * 0.1031);
            q += dot(q, q.yzx + 33.33);
            return fract((q.x + q.y) * q.z);
          }
        `)
        .replace('#include <color_fragment>', `#include <color_fragment>
          vec3 crispPosition = vShredPosition * vec3(235.0, 235.0, 33.0);
          vec3 cells = floor(crispPosition);
          vec3 edges = abs(fract(crispPosition) - 0.5);
          // The surface has fine blisters and a slower browning pattern on each strip.
          float blister = (1.0 - smoothstep(0.12, 0.52, length(edges))) * potatoGrain(cells);
          float toast = potatoGrain(floor(crispPosition * 0.28));
          float grain = potatoGrain(floor(crispPosition * 2.1));
          diffuseColor.rgb *= (0.98 + (grain - 0.5) * 0.08) * (0.87 + toast * 0.15 + blister * 0.21);
        `)
        .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
          roughnessFactor *= 1.01 + (1.0 - grain) * 0.06 - blister * 0.31;
        `)
        ;
    }
    shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', `
      ${shaded ? '' : 'vec3 radial, across, faceNormal; float radius, thicknessScale; shredFrame(radial, across, faceNormal, radius, thicknessScale);'}
      vShredPosition = position;
      vec3 transformed = radial * radius + faceNormal * position.z * skinThickness * thicknessScale;
    `);
  }
  material.onBeforeCompile = (shader) => deform(shader, true);
  depth.onBeforeCompile = (shader) => deform(shader, false);
  material.customProgramCacheKey = () => 'potato-shred-color';
  depth.customProgramCacheKey = () => 'potato-shred-depth';
  const mesh = new Mesh(makeGeometry(data, true), material);
  mesh.customDepthMaterial = depth;
  mesh.frustumCulled = false;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return { mesh, ...uniforms };
}

export function posePotatoShreds(shreds, body, normal, surfacePosition) {
  const { hub, ring, thickness } = body;
  const { rim, chips } = shreds;
  for (let i = 0; i < sides; i++) {
    const p = ring[i];
    rim.value[i].set(p.x - hub.x, p.y - hub.y, p.z - hub.z);
    chips.value[i] = p.chip;
  }
  shreds.skinNormal.value.copy(normal);
  shreds.skinThickness.value = thickness;
  shreds.deformNormalScale.value = thickness / body.rx;
  shreds.mesh.position.copy(surfacePosition);
}

const crumbMaterial = new MeshStandardMaterial({ vertexColors: true, roughness: 0.78 });

export function makeCrumbMesh(seed, size) {
  const random = randomSource(seed);
  const data = geometryData();
  const count = size > 0.085 ? 5 : 2;
  for (let i = 0; i < count; i++) {
    appendShred(data, random, {
      x: (random() - 0.5) * 0.7, y: (random() - 0.5) * 0.44, z: (random() - 0.5) * 0.55,
      angle: random() * tau, length: 0.65 + random() * 0.65, width: 0.14 + random() * 0.18,
      lift: random() * 0.25, rise: (random() - 0.5) * 0.41, depth: 0.38 + random() * 0.19,
      tint: crisp[Math.floor(random() * crisp.length)],
    });
  }
  const mesh = new Mesh(makeGeometry(data, false), crumbMaterial);
  mesh.scale.setScalar(size);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}
