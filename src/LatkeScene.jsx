import { Component, Suspense, useLayoutEffect, useRef, useState } from 'react';
import { Canvas, useFrame, useLoader, useThree } from '@react-three/fiber';
import { PerformanceMonitor } from '@react-three/drei';
import {
  BufferAttribute, BufferGeometry, CanvasTexture, Color, DynamicDrawUsage, EquirectangularReflectionMapping, Group,
  InstancedMesh, LinearFilter, Mesh, MeshBasicMaterial, MeshPhysicalMaterial, MeshStandardMaterial, Object3D, PCFShadowMap,
  Plane, PlaneGeometry, Raycaster, ShadowMaterial, Sphere, SphereGeometry, SRGBColorSpace, TorusGeometry,
  TextureLoader, Vector2, Vector3,
} from 'three';
import { blast, defaultPhysics, makeWorld, poleHeight, randomSource, resizeWorld, shoulderHeight, shoulderRadius, shoulderSides, sides, stepTime, stepWorld, worldIsMoving, worldWidth } from './physics';
import { makeCrumbMesh, makePotatoShreds, posePotatoShreds } from './potatoShreds';
import { HeroLens } from './HeroLens';
import { makeLatkeDebug } from './LatkeDebug';
import { defaultCamera } from './LatkeControls';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';

const tau = Math.PI * 2;
const bubbleNormalAxis = new Vector3(0, 0, 1);
const texturePath = import.meta.env.BASE_URL + 'latke.webp';
const environmentPath = import.meta.env.BASE_URL + 'kiara-interior.hdr';
// Keep the rendered edge smooth independently of the number of physics points.
const rimSegments = 72;
const stackScale = 10;
const stackDropDuration = 0.95;
const stackDropStagger = 0.24;
const profile = [
  [0.22, 0.62, 1], [0.46, 0.6, 1], [0.69, 0.57, 1], [0.88, 0.52, 1],
  [0.965, 0.37, 0.96], [1, 0.11, 0.77], [0.985, -0.22, 0.56], [0.945, -0.4, 0.61],
  [0.86, -0.49, 0.76], [0.61, -0.55, 0.78], [0.31, -0.59, 0.78],
];
const last = 1 + profile.length * rimSegments;

function makeCyclorama(floor, height) {
  const width = 36;
  const radius = 3;
  const frontZ = 14;
  const curveStart = -10.5;
  const path = [{ y: floor, z: frontZ }, { y: floor, z: curveStart }];
  for (let i = 1; i <= 24; i++) {
    const angle = i / 24 * Math.PI * 0.5;
    path.push({ y: floor + radius * (1 - Math.cos(angle)), z: curveStart - radius * Math.sin(angle) });
  }
  path.push({ y: floor + radius + height + 12, z: curveStart - radius });

  const geometry = new BufferGeometry();
  const positions = [];
  const colors = [];
  const indices = [];
  const front = new Color('#f7cda2');
  const back = new Color('#c8b9ea');
  path.forEach(({ y, z }, row) => {
    const gradient = row === 0 ? 0 : row === 1 ? 0.34
      : 0.34 + ((row - 1) / (path.length - 2)) * 0.66;
    const shade = front.clone().lerp(back, gradient);
    positions.push(-width / 2, y, z, width / 2, y, z);
    colors.push(shade.r, shade.g, shade.b, shade.r, shade.g, shade.b);
    if (row === 0) return;
    const a = (row - 1) * 2;
    const b = a + 1;
    const c = row * 2;
    const d = c + 1;
    indices.push(a, b, c, b, d, c);
  });
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
  geometry.setAttribute('color', new BufferAttribute(new Float32Array(colors), 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const backdrop = new Mesh(geometry, new MeshBasicMaterial({ vertexColors: true }));
  const shadowCatcher = new Mesh(new PlaneGeometry(width, frontZ - curveStart), new ShadowMaterial({
    color: '#443a30', opacity: 0.52, depthWrite: false,
  }));
  shadowCatcher.position.set(0, floor + 0.012, (frontZ + curveStart) * 0.5);
  shadowCatcher.rotation.x = -Math.PI / 2;
  shadowCatcher.receiveShadow = true;
  const stage = new Group();
  stage.add(backdrop, shadowCatcher);
  return stage;
}

function makeSkin(burn) {
  const geometry = new BufferGeometry();
  const indexes = [];
  const colors = new Float32Array((last + 1) * 3);
  colors.fill(1, 0, 3);
  colors.fill(0.78, last * 3);
  for (let i = 0; i < rimSegments; i++) {
    const next = (i + 1) % rimSegments;
    indexes.push(0, 1 + i, 1 + next);
    indexes.push(last, last - rimSegments + next, last - rimSegments + i);
  }
  for (let ring = 0; ring < profile.length; ring++) {
    for (let i = 0; i < rimSegments; i++) {
      const a = 1 + ring * rimSegments + i;
      const shade = profile[ring][2] * (0.955 + 0.045 * Math.cos(i * 4.13 + ring * 1.7));
      const edge = Math.max(0, Math.min(1, (profile[ring][0] - 0.74) / 0.26)) ** 1.35;
      const char = edge * burn;
      colors.set([shade * (1 - char * 0.2), shade * (1 - char * 0.45), shade * (1 - char * 0.62)], a * 3);
      if (!ring) continue;
      const b = 1 + ring * rimSegments + (i + 1) % rimSegments;
      indexes.push(a - rimSegments, a, b - rimSegments, b - rimSegments, a, b);
    }
  }
  geometry.setIndex(indexes);
  geometry.setAttribute('position', new BufferAttribute(new Float32Array((last + 1) * 3), 3).setUsage(DynamicDrawUsage));
  geometry.setAttribute('uv', new BufferAttribute(new Float32Array((last + 1) * 2), 2).setUsage(DynamicDrawUsage));
  geometry.setAttribute('color', new BufferAttribute(colors, 3));
  return geometry;
}

function makeSurface(source, renderer) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = source.image.width;
  const context = canvas.getContext('2d');
  context.drawImage(source.image, 0, 0, canvas.width, canvas.height);
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
  const contour = Array.from({ length: 384 }, (_, index) => {
    const angle = index / 384 * tau;
    for (let radius = 0.475; radius > 0.36; radius -= 0.006) {
      const x = Math.floor((0.5 + Math.cos(angle) * radius) * canvas.width);
      const y = Math.floor((0.5 - Math.sin(angle) * radius) * canvas.height);
      if (pixels[(y * canvas.width + x) * 4 + 3] > 246) return radius;
    }
    return 0.36;
  });
  context.globalCompositeOperation = 'destination-over';
  context.fillStyle = '#a95823';
  context.fillRect(0, 0, canvas.width, canvas.height);
  const map = new CanvasTexture(canvas);
  map.colorSpace = SRGBColorSpace;
  map.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  return { map, contour };
}

function makeShadowTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const context = canvas.getContext('2d');
  const gradient = context.createRadialGradient(32, 32, 0, 32, 32, 32);
  gradient.addColorStop(0, 'rgba(83,48,24,.66)');
  gradient.addColorStop(0.43, 'rgba(83,48,24,.35)');
  gradient.addColorStop(1, 'rgba(83,48,24,0)');
  context.fillStyle = gradient;
  context.fillRect(0, 0, 64, 64);
  const map = new CanvasTexture(canvas);
  map.colorSpace = SRGBColorSpace;
  map.minFilter = LinearFilter;
  return map;
}

function makeVisual(body, map, shadowTexture, shadowGeometry, bubbleGeometry, bubbleMaterial, contour, seed, detail) {
  const geometry = makeSkin(body.burn);
  geometry.boundingSphere = new Sphere(new Vector3(), body.rx * 1.42 + body.thickness);
  const material = new MeshStandardMaterial({
    map, color: new Color(body.shade, body.shade, body.shade), roughness: 0.84, vertexColors: true,
  });
  const mesh = new Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.castShadow = mesh.receiveShadow = true;
  const shadow = new Mesh(shadowGeometry, new MeshBasicMaterial({
    map: shadowTexture, transparent: true, depthWrite: false, opacity: 0.48,
  }));
  shadow.position.z = -3;
  const rim = Array.from({ length: rimSegments }, (_, i) => {
    const angle = i * tau / rimSegments + body.textureAngle;
    const sample = Math.floor((angle % tau) / tau * contour.length);
    const radius = (contour[sample] * 2 + 0.028) * (1 + 0.042 * Math.sin(i * 7.19 + angle));
    return { u: Math.cos(angle), v: Math.sin(angle), radius };
  });
  const shreds = makePotatoShreds(seed, detail);
  const random = randomSource(seed ^ 0x6ac19f37);
  const bubbleSpecs = Array.from({ length: Math.round(48 + detail * 48) }, () => {
    const angle = random() * tau;
    const radius = Math.sqrt(random()) * 0.92;
    return { angle, radius, size: 0.009 + random() ** 2 * 0.017 };
  });
  const bubbles = new InstancedMesh(bubbleGeometry, bubbleMaterial, bubbleSpecs.length);
  bubbles.frustumCulled = false;
  return {
    mesh, shadow, shreds, bubbles, bubbleSpecs, bubbleObject: new Object3D(),
    bubbleA: new Vector3(), bubbleB: new Vector3(), bubbleC: new Vector3(), bubbleD: new Vector3(),
    bubblePosition: new Vector3(), bubbleNormal: new Vector3(), crumbs: [], rim,
    normal: new Vector3(), radial: new Vector3(), tangent: new Vector3(), sectionNormal: new Vector3(),
  };
}

function measureSkin(body, shreds, normal) {
  const { hub, poles, shoulders, ring, thickness } = body;
  function scale(p, rim, radial, axial, sign) {
    const x = p.x - (hub.x + (rim.x - hub.x) * radial);
    const y = p.y - (hub.y + (rim.y - hub.y) * radial);
    const z = p.z - (hub.z + (rim.z - hub.z) * radial);
    return Math.max(0.46, Math.min(1.45, (x * normal.x + y * normal.y + z * normal.z) * sign / (thickness * axial)));
  }
  const polesScale = shreds.poleScale.value;
  polesScale.set(scale(poles[0], hub, 0, poleHeight, 1), scale(poles[1], hub, 0, poleHeight, -1));
  const { value: faceScale } = shreds.faceScale;
  for (let sector = 0; sector < sides; sector++) {
    const position = sector / (sides / shoulderSides);
    const start = Math.floor(position);
    const next = (start + 1) % shoulderSides;
    const along = position - start;
    const startRim = ring[shoulders[0][start].sector];
    const nextRim = ring[shoulders[0][next].sector];
    const upper = scale(shoulders[0][start], startRim, shoulderRadius, shoulderHeight, 1);
    const lower = scale(shoulders[1][start], startRim, shoulderRadius, shoulderHeight, -1);
    faceScale[sector].set(
      upper + (scale(shoulders[0][next], nextRim, shoulderRadius, shoulderHeight, 1) - upper) * along,
      lower + (scale(shoulders[1][next], nextRim, shoulderRadius, shoulderHeight, -1) - lower) * along,
    );
  }
}

function sampleSkinAttribute(attribute, lowerLayer, upperLayer, segment0, segment1, radialMix, angleMix, a, b, c, d, out) {
  const low0 = lowerLayer < 0 ? 0 : 1 + lowerLayer * rimSegments + segment0;
  const high0 = 1 + upperLayer * rimSegments + segment0;
  const low1 = lowerLayer < 0 ? 0 : 1 + lowerLayer * rimSegments + segment1;
  const high1 = 1 + upperLayer * rimSegments + segment1;
  a.fromBufferAttribute(attribute, low0).lerp(b.fromBufferAttribute(attribute, high0), radialMix);
  c.fromBufferAttribute(attribute, low1).lerp(d.fromBufferAttribute(attribute, high1), radialMix);
  out.copy(a).lerp(c, angleMix);
}

function showSkin(body, visual, index, floor, stack) {
  const { mesh, shadow, rim, normal, radial, tangent, sectionNormal } = visual;
  const { hub, ring, rx, thickness, basis } = body;
  const { position, uv } = mesh.geometry.attributes;
  normal.fromArray(basis.normal).normalize();
  measureSkin(body, visual.shreds, normal);
  const poleScale = visual.shreds.poleScale.value;
  const { value: faceScale } = visual.shreds.faceScale;
  let halfHeight = thickness * 0.67;
  const top = thickness * 0.63 * poleScale.x;
  const bottom = -thickness * 0.6 * poleScale.y;
  position.setXYZ(0, normal.x * top, normal.y * top, normal.z * top);
  position.setXYZ(last, normal.x * bottom, normal.y * bottom, normal.z * bottom);
  uv.setXY(0, 0.5, 0.5);
  uv.setXY(last, 0.5, 0.5);

  for (let i = 0; i < rimSegments; i++) {
    const sector = i * sides / rimSegments;
    const pIndex = Math.floor(sector);
    const p = ring[pIndex];
    const next = ring[(pIndex + 1) % sides];
    const fraction = sector - pIndex;
    const x = p.x + (next.x - p.x) * fraction - hub.x;
    const y = p.y + (next.y - p.y) * fraction - hub.y;
    const z = p.z + (next.z - p.z) * fraction - hub.z;
    const chipped = p.chip * (1 - fraction) + next.chip * fraction;
    const { u, v, radius } = rim[i];
    const a = faceScale[pIndex];
    const b = faceScale[(pIndex + 1) % sides];
    const upper = a.x + (b.x - a.x) * fraction;
    const lower = a.y + (b.y - a.y) * fraction;
    radial.set(x, y, z);
    tangent.set(next.x - p.x, next.y - p.y, next.z - p.z);
    sectionNormal.crossVectors(radial, tangent).normalize();
    halfHeight = Math.max(halfHeight, Math.abs(y) + thickness * 0.48);

    for (let layer = 0; layer < profile.length; layer++) {
      const [width, depth] = profile[layer];
      const t = width * radius - chipped * Math.max(0, (width - 0.59) / 0.41);
      const irregularity = Math.sin(i * 3.14 + layer * 1.35 + index) * 0.11
        + Math.cos(i * 1.8 + layer * 0.83) * 0.07;
      const scale = depth >= 0 ? poleScale.x + (upper - poleScale.x) * Math.min(1, width / shoulderRadius)
        : poleScale.y + (lower - poleScale.y) * Math.min(1, width / shoulderRadius);
      const h = (depth + irregularity * width) * thickness * scale;
      const id = 1 + layer * rimSegments + i;
      const bend = width * width * 0.82;
      position.setXYZ(id, x * t + (normal.x + (sectionNormal.x - normal.x) * bend) * h,
        y * t + (normal.y + (sectionNormal.y - normal.y) * bend) * h,
        z * t + (normal.z + (sectionNormal.z - normal.z) * bend) * h);
      const rimInset = layer === 5 ? 0.035 : layer === 6 ? 0.08 : layer === 7 ? 0.045 : 0;
      const sample = Math.min(t * 0.47, (radius - 0.13) * 0.49) - rimInset;
      const variation = rimInset * Math.sin(i * 2.3 + layer) * 0.18;
      uv.setXY(id, 0.5 + u * sample - v * variation, 0.5 + v * sample + u * variation);
    }
  }
  position.needsUpdate = uv.needsUpdate = true;
  mesh.geometry.computeVertexNormals();
  mesh.geometry.boundingSphere.radius = rx * 1.42 + thickness;
  mesh.position.set(hub.x, hub.y, hub.z);
  posePotatoShreds(visual.shreds, body, normal, mesh.position);
  const { bubbles, bubbleSpecs, bubbleObject, bubbleA, bubbleB, bubbleC, bubbleD, bubblePosition, bubbleNormal } = visual;
  const positions = mesh.geometry.attributes.position;
  const normals = mesh.geometry.attributes.normal;
  for (let i = 0; i < bubbleSpecs.length; i++) {
    const spec = bubbleSpecs[i];
    const upperLayer = Math.max(0, profile.findIndex(([width]) => width >= spec.radius));
    const lowerLayer = upperLayer - 1;
    const lowerWidth = lowerLayer < 0 ? 0 : profile[lowerLayer][0];
    const radialMix = Math.max(0, Math.min(1, (spec.radius - lowerWidth) / (profile[upperLayer][0] - lowerWidth)));
    const angleIndex = spec.angle / tau * rimSegments;
    const segment0 = Math.floor(angleIndex) % rimSegments;
    const segment1 = (segment0 + 1) % rimSegments;
    const angleMix = angleIndex - Math.floor(angleIndex);
    sampleSkinAttribute(positions, lowerLayer, upperLayer, segment0, segment1, radialMix, angleMix,
      bubbleA, bubbleB, bubbleC, bubbleD, bubblePosition);
    sampleSkinAttribute(normals, lowerLayer, upperLayer, segment0, segment1, radialMix, angleMix,
      bubbleA, bubbleB, bubbleC, bubbleD, bubbleNormal);
    bubbleNormal.normalize();
    bubbleObject.position.copy(bubblePosition).add(hub).addScaledVector(bubbleNormal, spec.size * 0.38);
    bubbleObject.quaternion.setFromUnitVectors(bubbleNormalAxis, bubbleNormal);
    bubbleObject.scale.set(spec.size, spec.size, spec.size * 0.56);
    bubbleObject.updateMatrix();
    bubbles.setMatrixAt(i, bubbleObject.matrix);
  }
  bubbles.instanceMatrix.needsUpdate = true;

  const height = Math.max(0, hub.y - halfHeight - floor);
  const blur = Math.min(1, height / 7);
  shadow.position.x = hub.x + 0.08 + 0.18 * blur;
  shadow.position.y = Math.max(floor - 0.04, hub.y - halfHeight * 0.83 - 0.2 * blur);
  shadow.scale.set(rx * (2.22 + blur * 0.46), Math.min(halfHeight, rx * 0.31) * (stack ? 2.45 : 2.82 + blur * 0.8), 1);
  shadow.material.opacity = (stack ? 0.33 : 0.28) * (1 - blur * 0.57);
}

function showCrumbs(group, body, visual) {
  for (const [crumbIndex, crumb] of body.crumbs.entries()) {
    let mesh = visual.crumbs[crumbIndex];
    if (!mesh) {
      mesh = makeCrumbMesh(crumb.seed, crumb.size);
      visual.crumbs.push(mesh);
      group.add(mesh);
    }
    mesh.visible = true;
    mesh.position.set(crumb.x, crumb.y, crumb.z);
    mesh.scale.setScalar(crumb.size);
    mesh.rotation.set(crumb.angle * 0.79, crumb.angle * 0.65, crumb.angle);
  }
}

function newPose(body) {
  return {
    ...body,
    hub: { ...body.hub },
    ring: body.ring.map((p) => ({ ...p })),
    shoulders: body.shoulders.map((ring) => ring.map((p) => ({ ...p }))),
    poles: body.poles.map((p) => ({ ...p })),
    basis: { x: [...body.basis.x], y: [...body.basis.y], normal: [...body.basis.normal] },
  };
}

function mixPose(target, previous, current, alpha) {
  target.rx = current.rx;
  target.thickness = current.thickness;
  function move(out, from, to) {
    out.x = from.x + (to.x - from.x) * alpha;
    out.y = from.y + (to.y - from.y) * alpha;
    out.z = from.z + (to.z - from.z) * alpha;
    out.chip = to.chip;
  }
  move(target.hub, previous.hub, current.hub);
  for (let i = 0; i < sides; i++) move(target.ring[i], previous.ring[i], current.ring[i]);
  for (let i = 0; i < 2; i++) {
    move(target.poles[i], previous.poles[i], current.poles[i]);
    for (let j = 0; j < shoulderSides; j++) {
      move(target.shoulders[i][j], previous.shoulders[i][j], current.shoulders[i][j]);
    }
  }
  for (const axis of ['x', 'y', 'normal']) {
    for (let i = 0; i < 3; i++) {
      const from = previous.basis[axis][i];
      target.basis[axis][i] = from + (current.basis[axis][i] - from) * alpha;
    }
  }
  return target;
}

function World({ stacks, reduced, debug, cameraSettings, physics, onReady, playHint }) {
  const { camera, size, gl, scene, invalidate } = useThree();
  const grab = useRef(null);
  const physicsRef = useRef(physics);
  const dimensions = useRef(size);
  const simulation = useRef(null);
  const seed = useRef(Math.floor(Math.random() * 0x100000000));
  const map = useLoader(TextureLoader, texturePath);
  const environment = useLoader(HDRLoader, environmentPath);
  const { fieldOfView, cameraHeight, downwardAngle } = cameraSettings;
  const stackHeight = stacks ? size.height * worldWidth / size.width : null;

  useLayoutEffect(() => {
    const previousEnvironment = scene.environment;
    const previousIntensity = scene.environmentIntensity;
    environment.mapping = EquirectangularReflectionMapping;
    scene.environment = environment;
    scene.environmentIntensity = 0.58;
    invalidate();
    return () => {
      scene.environment = previousEnvironment;
      scene.environmentIntensity = previousIntensity;
    };
  }, [environment, invalidate, scene]);

  useLayoutEffect(() => {
    physicsRef.current = physics;
    if (simulation.current) {
      simulation.current.world.settings = physics;
    }
    invalidate();
  }, [invalidate, physics]);

  useLayoutEffect(() => {
    if (simulation.current) simulation.current.dirty = true;
    invalidate();
  }, [debug, invalidate]);

  useLayoutEffect(() => {
    if (camera.isPerspectiveCamera) {
      const tilt = downwardAngle * Math.PI / 180;
      const tanFov = Math.tan(fieldOfView * Math.PI / 360);
      camera.fov = fieldOfView;
      camera.aspect = size.width / size.height;
      camera.position.z = worldWidth / (2 * camera.aspect * tanFov);
      const visibleHeight = size.height * worldWidth / size.width;
      const aim = -visibleHeight / 2 + cameraHeight;
      camera.position.y = aim + Math.tan(tilt) * camera.position.z;
      camera.rotation.x = -tilt;
      camera.far = Math.max(120, camera.position.z + 32);
      // Adjust the image plane to keep the layout centered while the lens aims at the pile.
      const centerY = -camera.position.y * Math.cos(tilt) + camera.position.z * Math.sin(tilt);
      const centerDepth = camera.position.y * Math.sin(tilt) + camera.position.z * Math.cos(tilt);
      const offsetY = -(centerY / centerDepth) * size.height / (2 * tanFov);
      camera.setViewOffset(size.width, size.height, 0, offsetY, size.width, size.height);
      camera.updateMatrixWorld();
    } else {
      camera.zoom = size.width / worldWidth;
    }
    camera.updateProjectionMatrix();
    invalidate();
  }, [camera, cameraHeight, downwardAngle, fieldOfView, invalidate, size.height, size.width]);

  useLayoutEffect(() => {
    const active = simulation.current;
    const previous = dimensions.current;
    dimensions.current = size;
    if (!active || stacks || !size.width || !size.height || (size.width === previous.width && size.height === previous.height)) return;
    const height = size.height * worldWidth / size.width;
    resizeWorld(active.world, height, previous.width / size.width, grab.current);
    if (active.floorMesh) active.floorMesh.position.y = active.world.floor - 0.02;
    if (reduced && !grab.current) {
      for (let i = 0; i < 14; i++) stepWorld(active.world);
    }
    active.world.bodies.forEach((body, index) => {
      mixPose(active.previous[index], body, body, 1);
      mixPose(active.rendered[index], body, body, 1);
    });

    active.dirty = true;
    invalidate();
  }, [invalidate, reduced, size, stacks]);

  useLayoutEffect(() => {
    const { width, height: pixelHeight } = dimensions.current;
    if (!width || !pixelHeight) return;
    const height = stackHeight ?? pixelHeight * worldWidth / width;
    const world = makeWorld(height, stacks, seed.current, physicsRef.current);
    const shadowTexture = makeShadowTexture();
    const shadowGeometry = new PlaneGeometry(1, 1);
    const bubbleGeometry = new SphereGeometry(1, 8, 5);
    const bubbleMaterial = new MeshPhysicalMaterial({
      color: '#f5c66e', metalness: 0.01, roughness: 0.16, clearcoat: 1, clearcoatRoughness: 0.025, envMapIntensity: 2.25,
    });
    const dragMarker = new Group();
    const markerRing = new Mesh(new TorusGeometry(0.15, 0.026, 8, 28), new MeshBasicMaterial({
      color: '#d58a24', depthTest: false, depthWrite: false,
    }));
    const markerCore = new Mesh(new SphereGeometry(0.052, 12, 8), new MeshBasicMaterial({
      color: '#fff8e8', depthTest: false, depthWrite: false,
    }));
    markerRing.renderOrder = markerCore.renderOrder = 50;
    dragMarker.add(markerRing, markerCore);
    dragMarker.visible = false;
    const group = new Group();
    group.add(dragMarker);
    const surface = makeSurface(map, gl);
    const heroDetail = Math.min(0.90, 0.45 + width / 2950);
    const drops = [];
    const visuals = world.bodies.map((body, index) => {
      const seed = 1463 + index * 7763 + (stacks ? 7047 : 0);
      const depthDetail = body.depth > 0.05 ? 1 : body.depth > -0.57 ? 0.82 : 0.67;
      const detail = stacks ? 0.38 : heroDetail * depthDetail;
      const visual = makeVisual(body, surface.map, shadowTexture, shadowGeometry, bubbleGeometry, bubbleMaterial, surface.contour, seed, detail);
      if (stacks) {
        showSkin(body, visual, index, world.floor, true);
        const pivot = new Group();
        const model = new Group();
        const { x, y } = body.hub;
        model.position.set(-x, -y, 0);
        model.add(visual.mesh, visual.shreds.mesh, visual.bubbles);
        pivot.add(model);
        pivot.position.set(x, y, 0);
        pivot.visible = reduced;
        group.add(pivot);
        drops.push({ pivot, y, twist: index % 2 ? -0.52 : 0.52 });
      } else {
        group.add(visual.shadow, visual.mesh, visual.shreds.mesh, visual.bubbles);
        if (!reduced) showSkin(body, visual, index, world.floor, false);
      }
      return visual;
    });
    if (stacks) {
      const [left, right] = stacks;
      let order = 0;
      for (let level = 0; level < Math.max(left, right); level++) {
        if (level < left) drops[level].delay = order++ * stackDropStagger;
        if (level < right) drops[left + level].delay = order++ * stackDropStagger;
      }
    } else {
      const warmup = reduced ? 1290 : 39;
      for (let i = 0; i < warmup && worldIsMoving(world); i++) stepWorld(world);
    }
    const debugTools = stacks ? null : makeLatkeDebug(world.bodies, visuals);
    const floorMesh = stacks ? null : makeCyclorama(world.floor, height);
    const rootGroup = new Group();
    rootGroup.add(group);
    if (floorMesh) rootGroup.add(floorMesh);
    if (debugTools) rootGroup.add(debugTools.group);
    simulation.current = {
      world, rootGroup, group, visuals, debugTools, floorMesh, dragMarker, debug: false,
      drops, stackElapsed: 0, stackStarted: false,
      previous: world.bodies.map(newPose),
      rendered: world.bodies.map(newPose),
      debt: 0, dirty: true,
    };
    invalidate();
    return () => {
      simulation.current = null;
      const pointerId = grab.current?.id;
      grab.current = null;
      delete gl.domElement.dataset.dragging;
      if (pointerId !== undefined && gl.domElement.hasPointerCapture(pointerId)) {
        gl.domElement.releasePointerCapture(pointerId);
      }
      debugTools?.dispose();
      floorMesh?.traverse((object) => {
        object.geometry?.dispose();
        if (Array.isArray(object.material)) object.material.forEach((material) => material.dispose());
        else object.material?.dispose();
      });
      visuals.forEach(({ mesh, shadow, shreds, bubbles, crumbs }) => {
        mesh.geometry.dispose();
        mesh.material.dispose();
        shadow.material.dispose();
        bubbles.dispose();
        shreds.mesh.geometry.dispose();
        shreds.mesh.material.dispose();
        shreds.mesh.customDepthMaterial.dispose();
        crumbs.forEach((crumb) => crumb.geometry.dispose());
      });
      surface.map.dispose();
      shadowTexture.dispose();
      shadowGeometry.dispose();
      bubbleGeometry.dispose();
      bubbleMaterial.dispose();
      markerRing.geometry.dispose();
      markerRing.material.dispose();
      markerCore.geometry.dispose();
      markerCore.material.dispose();
    };
  }, [gl, invalidate, map, reduced, stacks, stackHeight]);

  useLayoutEffect(() => {
    if (stacks) return;
    const canvas = gl.domElement;
    const raycaster = new Raycaster();
    const mouse = new Vector2();
    const plane = new Plane(new Vector3(0, 0, 1));
    const hitPoint = new Vector3();
    let press = null;
    let cancelDemo;
    function aim(event) {
      const rect = canvas.getBoundingClientRect();
      mouse.set((event.clientX - rect.left) / rect.width * 2 - 1, 1 - (event.clientY - rect.top) / rect.height * 2);
      raycaster.setFromCamera(mouse, camera);
    }
    function kick() {
      invalidate();
    }
    function grabLatke(event) {
      if (event.button !== 0 || !event.isPrimary || grab.current || !simulation.current) return;
      aim(event);
      const { visuals, world } = simulation.current;
      const hit = raycaster.intersectObjects(visuals.map((visual) => visual.mesh), false)[0];
      if (!hit) {
        // Empty space: nothing to grab, but a tap here still sets off a blast on release.
        plane.constant = 0;
        if (!raycaster.ray.intersectPlane(plane, hitPoint)) return;
        press = {
          body: null, id: event.pointerId, planeZ: 0,
          startX: event.clientX, startY: event.clientY, x: hitPoint.x, y: hitPoint.y,
        };
        if (event.pointerId >= 0) canvas.setPointerCapture(event.pointerId);
        return;
      }
      const bodyIndex = visuals.findIndex((visual) => visual.mesh === hit.object);
      const body = world.bodies[bodyIndex];
      // Pick the nearest physical point so a grip near the rim can lift that edge.
      let index = -1;
      let handle = body.hub;
      let distance = hit.point.distanceToSquared(handle);
      body.ring.forEach((point, sector) => {
        const candidate = hit.point.distanceToSquared(point);
        if (candidate < distance) {
          index = sector;
          handle = point;
          distance = candidate;
        }
      });
      plane.constant = -hit.point.z;
      press = {
        body, index, id: event.pointerId, planeZ: hit.point.z,
        startX: event.clientX, startY: event.clientY,
        x: hit.point.x, y: hit.point.y,
        offsetX: hit.point.x - handle.x, offsetY: hit.point.y - handle.y,
      };
      if (event.pointerId >= 0) canvas.setPointerCapture(event.pointerId);
    }
    function move(event) {
      if (grab.current) {
        if (grab.current.id !== event.pointerId) return;
        aim(event);
        if (raycaster.ray.intersectPlane(plane, hitPoint)) {
          grab.current.x = hitPoint.x;
          grab.current.y = hitPoint.y;
          kick();
        }
        return;
      }
      if (!press || press.id !== event.pointerId) return;
      const dx = event.clientX - press.startX;
      const dy = event.clientY - press.startY;
      if (dx * dx + dy * dy < 25) return;
      if (!press.body) {
        // A drag across empty space isn't a tap.
        press = null;
        return;
      }
      plane.constant = -press.planeZ;
      aim(event);
      if (!raycaster.ray.intersectPlane(plane, hitPoint)) return;
      grab.current = { ...press, x: hitPoint.x, y: hitPoint.y };
      press = null;
      if (simulation.current?.dragMarker) simulation.current.dragMarker.visible = true;
      canvas.dataset.dragging = '';
      kick();
    }
    function release(event) {
      if (press?.id === event.pointerId) {
        // Released before dragging far enough to grab: treat it as a tap.
        if (event.type === 'pointerup' && simulation.current) {
          blast(simulation.current.world, press.x, press.y, press.planeZ);
          if (reduced) simulation.current.releasing = true;
          kick();
        }
        press = null;
      }
      if (!grab.current || grab.current.id !== event.pointerId) {
        if (event.pointerId >= 0 && canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
        return;
      }
      grab.current = null;
      if (simulation.current?.dragMarker) simulation.current.dragMarker.visible = false;
      if (reduced && simulation.current) {
        simulation.current.releasing = true;
      }
      if (event.pointerId >= 0 && canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
      delete canvas.dataset.dragging;
      kick();
    }
    function startDemo(cursor) {
      const active = simulation.current;
      if (!cursor || !active || grab.current || press) return;
      const rect = canvas.getBoundingClientRect();
      const hintRect = cursor.parentElement.getBoundingClientRect();
      const meshes = active.visuals.map(({ mesh }) => mesh);
      const candidates = active.world.bodies.map((body, index) => ({ body, mesh: meshes[index] }))
        .sort((a, b) => b.body.hub.y - a.body.hub.y);
      const screen = new Vector3();

      function visibleGrab({ body, mesh }) {
        for (const edge of [0.68, -0.68, 0.44, -0.44, 0]) {
          screen.set(body.hub.x + body.rx * edge, body.hub.y, body.hub.z).project(camera);
          const x = (screen.x + 1) * rect.width / 2;
          const y = (1 - screen.y) * rect.height / 2;
          if (x < rect.width * 0.18 || x > rect.width * 0.82 || y < rect.height * 0.44 || y > rect.height * 0.92) continue;
          aim({ clientX: x + rect.left, clientY: y + rect.top });
          if (raycaster.intersectObjects(meshes, false)[0]?.object === mesh) return { x, y };
        }
        return null;
      }

      let start;
      for (const candidate of candidates) {
        start = visibleGrab(candidate);
        if (start) break;
      }
      if (!start) return;

      const pointerId = -1;
      const pressTime = 460;
      const liftTime = 640;
      const liftDuration = 640;
      const dragY = Math.min(264, rect.height * 0.34);
      const startTime = performance.now();
      let animationFrame;
      let pressed = false;
      let released = false;
      function place(x, y) {
        cursor.style.left = `${x + rect.left - hintRect.left}px`;
        cursor.style.top = `${y + rect.top - hintRect.top}px`;
        return { pointerId, clientX: x + rect.left, clientY: y + rect.top };
      }
      function stop() {
        cancelAnimationFrame(animationFrame);
        cursor.hidden = true;
        delete cursor.dataset.state;
        release({ pointerId, type: 'pointercancel' });
        cancelDemo = null;
      }
      function frame(now) {
        const elapsed = now - startTime;
        if (!pressed && elapsed >= pressTime) {
          grabLatke({ ...place(start.x, start.y), isPrimary: true, button: 0 });
          if (!press?.body) {
            stop();
            return;
          }
          pressed = true;
          cursor.dataset.state = 'pressed';
        }
        if (!released && elapsed >= liftTime) {
          const progress = Math.min(1, (elapsed - liftTime) / liftDuration);
          // Ease out of the initial grip while keeping upward motion at release.
          const pull = progress * progress * (1.5 - 0.5 * progress);
          move(place(start.x, start.y - dragY * pull));
          if (progress === 1) {
            release({ pointerId, type: 'pointercancel' });
            cursor.dataset.state = 'leaving';
            released = true;
          }
        }
        if (elapsed < liftTime + liftDuration + 280) animationFrame = requestAnimationFrame(frame);
        else stop();
      }
      cursor.hidden = false;
      cursor.dataset.state = 'arriving';
      place(start.x, start.y);
      cancelDemo = stop;
      animationFrame = requestAnimationFrame(frame);
      return stop;
    }

    if (playHint) playHint.current = startDemo;
    canvas.addEventListener('pointerdown', grabLatke);
    canvas.addEventListener('pointermove', move);
    canvas.addEventListener('pointerup', release);
    canvas.addEventListener('pointercancel', release);
    canvas.addEventListener('lostpointercapture', release);
    return () => {
      cancelDemo?.();
      if (playHint?.current === startDemo) playHint.current = null;
      const currentId = grab.current?.id ?? press?.id;
      grab.current = null;
      press = null;
      delete canvas.dataset.dragging;
      if (currentId !== undefined && canvas.hasPointerCapture(currentId)) canvas.releasePointerCapture(currentId);
      canvas.removeEventListener('pointerdown', grabLatke);
      canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('pointerup', release);
      canvas.removeEventListener('pointercancel', release);
      canvas.removeEventListener('lostpointercapture', release);
    };
  }, [camera, gl, invalidate, playHint, reduced, stacks]);

  const mount = useRef();
  useFrame((_, delta) => {
    const active = simulation.current;
    if (!active || !mount.current) return;
    if (!active.ready) {
      active.ready = true;
      onReady?.();
    }
    const { world, rootGroup, group, visuals, debugTools, previous, rendered } = active;
    if (rootGroup.parent !== mount.current) {
      mount.current.clear();
      mount.current.add(rootGroup);
    }
    if (stacks) {
      if (reduced) return;
      if (active.stackStarted) active.stackElapsed += Math.min(delta, 0.05);
      active.stackStarted = true;
      let ongoing = false;
      for (const { pivot, y, twist, delay } of active.drops) {
        const progress = (active.stackElapsed - delay) / stackDropDuration;
        if (progress < 0) {
          ongoing = true;
          continue;
        }
        const t = Math.min(progress, 1);
        const eased = t * t * (3 - 2 * t);
        pivot.visible = true;
        pivot.position.y = y + (world.height * 0.66 - y) * (1 - eased);
        pivot.rotation.y = twist * (1 - eased);
        pivot.rotation.z = twist * 0.22 * (1 - eased);
        ongoing ||= t < 1;
      }
      if (ongoing) invalidate();
      return;
    }
    if (debugTools && active.debug !== debug) {
      active.debug = debug;
      debugTools.group.visible = debug;
      if (active.floorMesh) active.floorMesh.visible = !debug;
      for (const { mesh, shreds, shadow, crumbs } of visuals) {
        mesh.visible = shreds.mesh.visible = shadow.visible = !debug;
        for (const crumb of crumbs) crumb.visible = !debug;
      }
      active.dirty = true;
    }
    const held = grab.current;
    if (active.dragMarker) {
      active.dragMarker.visible = Boolean(held);
      if (held) active.dragMarker.position.set(held.x, held.y, held.planeZ + 0.26);
    }
    const animate = Boolean(held) || ((!reduced || active.releasing) && worldIsMoving(world));
    if (!active.dirty && !animate) return;
    if (animate) {
      const elapsed = Math.min(0.045, delta);
      active.debt += elapsed;
      while (active.debt >= stepTime) {
        world.bodies.forEach((body, index) => {
          if (!body.sleeping || body === held?.body) mixPose(previous[index], body, body, 1);
        });
        stepWorld(world, held);
        active.debt -= stepTime;
      }
    }
    const alpha = animate ? active.debt / stepTime : 1;
    visuals.forEach((visual, index) => {
      const body = world.bodies[index];
      if (active.dirty || !visual.sleeping || !body.sleeping) {
        const pose = mixPose(rendered[index], previous[index], body, body.sleeping ? 1 : alpha);
        showSkin(pose, visual, index, world.floor, world.stack);
      }
      if (body.sleeping && !visual.sleeping) mixPose(previous[index], body, body, 1);
      visual.sleeping = body.sleeping;
      showCrumbs(group, body, visual);
      if (debug) for (const crumb of visual.crumbs) crumb.visible = false;
    });
    if (debug) debugTools?.update(held, world.floor);
    active.dirty = false;
    const moving = worldIsMoving(world);
    if (!moving) active.releasing = false;
    if (held || ((!reduced || active.releasing) && moving)) invalidate();
  });
  return <group ref={mount} />;
}

function StillLatkes({ stacks }) {
  const count = stacks ? stacks[0] + stacks[1] : 6;
  return <div className={stacks ? 'fallback-stack' : 'fallback-pile'}>
    {Array.from({ length: count }, (_, index) => {
      const lane = stacks && index >= stacks[0] ? 1 : 0;
      const level = lane ? index - stacks[0] : index;
      const style = stacks ? { left: lane ? '75%' : '25%', bottom: `calc(2% + ${level * 9.5}%)` }
        : { left: `${10 + index * 16}%`, bottom: index % 2 ? '6%' : '1%' };
      return <img src={texturePath} alt="" key={index} style={style} />;
    })}
  </div>;
}

function HeroKeyLight() {
  const { scene, size, invalidate } = useThree();
  const light = useRef(null);
  useLayoutEffect(() => {
    const key = light.current;
    const height = worldWidth * size.height / size.width;
    const focus = -height / 2 + Math.min(4, height * 0.48);
    key.position.set(-1.8, focus + 9, 4.2);
    key.target.position.set(0, focus, 0);
    scene.add(key.target);
    invalidate();
    return () => scene.remove(key.target);
  }, [invalidate, scene, size.height, size.width]);
  return <directionalLight ref={light} color="#fff4e2" intensity={3.25} castShadow
    shadow-mapSize={[1024, 1024]} shadow-camera-left={-7.8} shadow-camera-right={7.8}
    shadow-camera-top={8.6} shadow-camera-bottom={-8.6} shadow-camera-near={0.5}
    shadow-camera-far={45} shadow-bias={-0.0001} shadow-normalBias={0.002} shadow-radius={0.85} />;
}

class CanvasBoundary extends Component {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    this.props.onReady?.();
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

export function LatkeScene({
  stacks, reduced, softened = false, debug = false, cameraSettings = defaultCamera, physics = defaultPhysics, onReady, playHint,
}) {
  const [dpr, setDpr] = useState(() => {
    const mobile = typeof window !== 'undefined'
      && (window.innerWidth < 760 || window.matchMedia('(pointer: coarse)').matches);
    return Math.min(typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1, mobile ? 1.15 : 1.55);
  });
  const mobile = typeof window !== 'undefined'
    && (window.innerWidth < 760 || window.matchMedia('(pointer: coarse)').matches);
  const minDpr = mobile ? 0.6 : 0.8;
  const maxDpr = mobile ? 1.15 : 1.55;
  const deviceDpr = Math.min(typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1, maxDpr);
  const resolution = stacks ? 1 : physics.renderScale;
  const applyPerformance = ({ factor }) => {
    setDpr(Math.min(deviceDpr, minDpr + (maxDpr - minDpr) * factor));
  };
  const fallback = <StillLatkes stacks={stacks} />;
  return (
    <div className="latke-scene" aria-hidden="true">
      <CanvasBoundary fallback={fallback} onReady={onReady}>
        <Canvas
          orthographic={Boolean(stacks)}
          camera={stacks ? { position: [0, 0, 28], near: 0.1, far: 80 }
            : { position: [0, 0, 25], fov: 29, near: 0.5, far: 120 }}
          shadows={{ type: PCFShadowMap }}
          dpr={dpr * resolution}
          gl={{ alpha: true, antialias: true, powerPreference: 'high-performance' }}
          frameloop="demand"
          fallback={fallback}
        >
          <PerformanceMonitor
            factor={1}
            step={0.1}
            iterations={5}
            ms={300}
            bounds={(refreshRate) => refreshRate > 90 ? [50, 80] : [48, 58]}
            flipflops={4}
            onChange={applyPerformance}
            onFallback={() => setDpr(minDpr)}
          />
          <ambientLight intensity={stacks ? 0.75 : 0.28} />
          <hemisphereLight color="#fff6df" groundColor="#a56d46" intensity={stacks ? 0.92 : 0.7} />
          {stacks
            ? <directionalLight position={[-4, 7, 8]} color="#fff1dc" intensity={2.65} castShadow
              shadow-mapSize={[2048, 2048]} shadow-camera-left={-14} shadow-camera-right={14}
              shadow-camera-top={14} shadow-camera-bottom={-14} shadow-camera-far={60} shadow-bias={-0.0002} />
            : <HeroKeyLight />}
          <directionalLight position={[5, -3, 5]} color="#fff8ec" intensity={stacks ? 1.12 : 0.92} />
          <Suspense fallback={null}>
            <World stacks={stacks} reduced={reduced} debug={debug} cameraSettings={cameraSettings} physics={physics} onReady={onReady} playHint={playHint} />
            {!stacks && <HeroLens softened={softened} reduced={reduced} debug={debug} settings={cameraSettings} />}
          </Suspense>
        </Canvas>
      </CanvasBoundary>
    </div>
  );
}

export function getStackSizes(counts, total) {
  const votes = counts.reduce((sum, count) => sum + count, 0);
  if (!total || !votes) return counts.map(() => 0);
  const exact = counts.map((count) => count / votes * stackScale);
  const sizes = exact.map(Math.floor);
  let remaining = stackScale - sizes.reduce((sum, size) => sum + size, 0);
  const remainders = exact.map((size, index) => ({ index, fraction: size - sizes[index] }))
    .sort((a, b) => b.fraction - a.fraction);
  for (let i = 0; i < remaining; i++) sizes[remainders[i].index]++;
  return sizes;
}
