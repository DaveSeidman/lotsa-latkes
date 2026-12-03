import { Component, Suspense, useLayoutEffect, useRef } from 'react';
import { Canvas, useFrame, useLoader, useThree } from '@react-three/fiber';
import {
  BufferAttribute, BufferGeometry, CanvasTexture, Color, DynamicDrawUsage, Group,
  LinearFilter, Mesh, MeshBasicMaterial, MeshStandardMaterial, PCFShadowMap, Plane, PlaneGeometry, Raycaster, ShadowMaterial, Sphere, SRGBColorSpace,
  TextureLoader, Vector2, Vector3,
} from 'three';
import { defaultPhysics, makeWorld, poleHeight, resizeWorld, shoulderHeight, shoulderRadius, shoulderSides, sides, stepTime, stepWorld, worldWidth } from './physics';
import { makeCrumbMesh, makePotatoShreds, posePotatoShreds } from './potatoShreds';
import { HeroLens } from './HeroLens';
import { makeLatkeDebug } from './LatkeDebug';
import { defaultCamera } from './LatkeControls';

const tau = Math.PI * 2;
const texturePath = import.meta.env.BASE_URL + 'latke.webp';
const rimSegments = sides * 3;
const stackScale = 12;
const profile = [
  [0.22, 0.62, 1], [0.46, 0.6, 1], [0.69, 0.57, 1], [0.88, 0.52, 1],
  [0.965, 0.37, 0.96], [1, 0.11, 0.77], [0.985, -0.22, 0.56], [0.945, -0.4, 0.61],
  [0.86, -0.49, 0.76], [0.61, -0.55, 0.78], [0.31, -0.59, 0.78],
];
const last = 1 + profile.length * rimSegments;

function makeSkin() {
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
      colors.set([shade, shade, shade], a * 3);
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

function makeVisual(body, map, shadowTexture, shadowGeometry, contour, seed, detail) {
  const geometry = makeSkin();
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
  return { mesh, shadow, shreds, crumbs: [], rim, normal: new Vector3(), radial: new Vector3(), tangent: new Vector3(), sectionNormal: new Vector3() };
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
    const pIndex = Math.floor(i / 3);
    const p = ring[pIndex];
    const next = ring[(pIndex + 1) % sides];
    const fraction = (i % 3) / 3;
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
    basis: { normal: [...body.basis.normal] },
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
  for (let i = 0; i < 3; i++) {
    const from = previous.basis.normal[i];
    target.basis.normal[i] = from + (current.basis.normal[i] - from) * alpha;
  }
  return target;
}

function World({ stacks, reduced, debug, cameraSettings, physics }) {
  const { camera, size, gl, invalidate } = useThree();
  const pointer = useRef(null);
  const grab = useRef(null);
  const physicsRef = useRef(physics);
  const dimensions = useRef(size);
  const simulation = useRef(null);
  const seed = useRef(Math.floor(Math.random() * 0x100000000));
  const map = useLoader(TextureLoader, texturePath);
  const { fieldOfView, cameraHeight, downwardAngle } = cameraSettings;

  useLayoutEffect(() => {
    physicsRef.current = physics;
    if (simulation.current) {
      simulation.current.world.settings = physics;
      simulation.current.remaining = Math.max(1.5, simulation.current.remaining);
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
    if (!active || !size.width || !size.height || (size.width === previous.width && size.height === previous.height)) return;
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
    active.remaining = Math.max(1.3, active.remaining);
    active.dirty = true;
    invalidate();
  }, [invalidate, reduced, size]);

  useLayoutEffect(() => {
    const { width, height: pixelHeight } = dimensions.current;
    if (!width || !pixelHeight) return;
    const height = pixelHeight * worldWidth / width;
    const world = makeWorld(height, stacks, seed.current, physicsRef.current);
    const shadowTexture = makeShadowTexture();
    const shadowGeometry = new PlaneGeometry(1, 1);
    const group = new Group();
    const surface = makeSurface(map, gl);
    const heroDetail = Math.min(0.90, 0.45 + width / 2950);
    const visuals = world.bodies.map((body, index) => {
      const seed = 1463 + index * 7763 + (stacks ? 7047 : 0);
      const depthDetail = body.depth > 0.05 ? 1 : body.depth > -0.57 ? 0.82 : 0.67;
      const detail = stacks ? 0.38 : heroDetail * depthDetail;
      const visual = makeVisual(body, surface.map, shadowTexture, shadowGeometry, surface.contour, seed, detail);
      group.add(visual.shadow, visual.mesh, visual.shreds.mesh);
      if (reduced) return visual;
      showSkin(body, visual, index, world.floor, world.stack);
      return visual;
    });
    const warmup = reduced ? (stacks ? 950 : 1290) : stacks ? 0 : 39;
    for (let i = 0; i < warmup; i++) stepWorld(world);
    const debugTools = stacks ? null : makeLatkeDebug(world.bodies, visuals);
    const floorMesh = stacks ? null : new Mesh(new PlaneGeometry(36, 30), new ShadowMaterial({ color: '#3b2d25', opacity: 0.44, depthWrite: false }));
    if (floorMesh) {
      floorMesh.position.y = world.floor - 0.02;
      floorMesh.rotation.x = -Math.PI / 2;
      floorMesh.receiveShadow = true;
      group.add(floorMesh, debugTools.group);
    }
    simulation.current = {
      world, group, visuals, debugTools, floorMesh, debug: false,
      previous: world.bodies.map(newPose),
      rendered: world.bodies.map(newPose),
      debt: 0, remaining: Math.max(9, 6 + height / 4), dirty: true,
    };
    invalidate();
    return () => {
      simulation.current = null;
      const pointerId = grab.current?.id;
      grab.current = null;
      pointer.current = null;
      delete gl.domElement.dataset.dragging;
      if (pointerId !== undefined && gl.domElement.hasPointerCapture(pointerId)) {
        gl.domElement.releasePointerCapture(pointerId);
      }
      debugTools?.dispose();
      floorMesh?.geometry.dispose();
      floorMesh?.material.dispose();
      visuals.forEach(({ mesh, shadow, shreds, crumbs }) => {
        mesh.geometry.dispose();
        mesh.material.dispose();
        shadow.material.dispose();
        shreds.mesh.geometry.dispose();
        shreds.mesh.material.dispose();
        shreds.mesh.customDepthMaterial.dispose();
        crumbs.forEach((crumb) => crumb.geometry.dispose());
      });
      surface.map.dispose();
      shadowTexture.dispose();
      shadowGeometry.dispose();
    };
  }, [gl, invalidate, map, reduced, stacks]);

  useLayoutEffect(() => {
    if (stacks) return;
    const canvas = gl.domElement;
    const raycaster = new Raycaster();
    const mouse = new Vector2();
    const plane = new Plane(new Vector3(0, 0, 1));
    const hoverPlane = new Plane(new Vector3(0, 0, 1));
    const hitPoint = new Vector3();
    let last = null;
    function aim(event) {
      const rect = canvas.getBoundingClientRect();
      mouse.set((event.clientX - rect.left) / rect.width * 2 - 1, 1 - (event.clientY - rect.top) / rect.height * 2);
      raycaster.setFromCamera(mouse, camera);
    }
    function kick() {
      if (simulation.current) simulation.current.remaining = Math.max(1.7, simulation.current.remaining);
      invalidate();
    }
    function grabLatke(event) {
      if (event.button !== 0 || !event.isPrimary || grab.current || !simulation.current) return;
      aim(event);
      const { visuals, world, rendered } = simulation.current;
      const hit = raycaster.intersectObjects(visuals.map((visual) => visual.mesh), false)[0];
      if (!hit) return;
      const bodyIndex = visuals.findIndex((visual) => visual.mesh === hit.object);
      const body = world.bodies[bodyIndex];
      const visible = rendered[bodyIndex];
      const edge = visible.ring.reduce((closest, point, index) => {
        const distance = hit.point.distanceToSquared(point);
        return distance < closest.distance ? { index, distance } : closest;
      }, { index: -1, distance: Infinity });
      const index = edge.distance < hit.point.distanceToSquared(visible.hub) ? edge.index : -1;
      const handle = index < 0 ? body.hub : body.ring[index];
      plane.constant = -hit.point.z;
      grab.current = {
        body, index, id: event.pointerId, x: hit.point.x, y: hit.point.y,
        offsetX: hit.point.x - handle.x, offsetY: hit.point.y - handle.y,
      };
      canvas.setPointerCapture(event.pointerId);
      canvas.dataset.dragging = '';
      last = pointer.current = null;
      kick();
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
      if (reduced || event.pointerType === 'touch') return;
      aim(event);
      if (!raycaster.ray.intersectPlane(hoverPlane, hitPoint)) return;
      const next = { x: hitPoint.x, y: hitPoint.y };
      if (!last || event.timeStamp - last.time > 120) {
        last = { ...next, time: event.timeStamp };
        return;
      }
      const previous = pointer.current;
      pointer.current = {
        ...next,
        dx: next.x - last.x + (previous?.dx || 0),
        dy: next.y - last.y + (previous?.dy || 0),
        cameraZ: camera.position.z,
        depthX: raycaster.ray.direction.x / raycaster.ray.direction.z,
        depthY: raycaster.ray.direction.y / raycaster.ray.direction.z,
      };
      last = { ...next, time: event.timeStamp };
      kick();
    }
    function leave() {
      last = pointer.current = null;
    }
    function release(event) {
      if (!grab.current || grab.current.id !== event.pointerId) return;
      grab.current = null;
      if (reduced && simulation.current) {
        simulation.current.releasing = true;
        simulation.current.remaining = 1.7;
      }
      if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
      delete canvas.dataset.dragging;
      leave();
      kick();
    }
    canvas.addEventListener('pointerdown', grabLatke);
    canvas.addEventListener('pointermove', move);
    canvas.addEventListener('pointerleave', leave);
    canvas.addEventListener('pointerup', release);
    canvas.addEventListener('pointercancel', release);
    canvas.addEventListener('lostpointercapture', release);
    return () => {
      const currentId = grab.current?.id;
      grab.current = null;
      delete canvas.dataset.dragging;
      if (currentId !== undefined && canvas.hasPointerCapture(currentId)) canvas.releasePointerCapture(currentId);
      canvas.removeEventListener('pointerdown', grabLatke);
      canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('pointerleave', leave);
      canvas.removeEventListener('pointerup', release);
      canvas.removeEventListener('pointercancel', release);
      canvas.removeEventListener('lostpointercapture', release);
    };
  }, [camera, gl, invalidate, reduced, stacks]);

  const mount = useRef();
  useFrame((_, delta) => {
    const active = simulation.current;
    if (!active || !mount.current) return;
    const { world, group, visuals, debugTools, previous, rendered } = active;
    if (group.parent !== mount.current) {
      mount.current.clear();
      mount.current.add(group);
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
    function needsSimulation() {
      return active.remaining > 0 || world.bodies.some((body) =>
        !body.touching && body.hub.y - world.floor > body.thickness * 1.4);
    }
    const animate = (!reduced && needsSimulation()) || Boolean(held) || active.releasing;
    if (!active.dirty && !animate) return;
    if (animate) {
      const elapsed = Math.min(0.045, delta);
      active.remaining -= elapsed;
      active.debt += elapsed;
      while (active.debt >= stepTime) {
        world.bodies.forEach((body, index) => mixPose(previous[index], body, body, 1));
        stepWorld(world, pointer.current, held);
        pointer.current = null;
        active.debt -= stepTime;
      }
    }
    const alpha = animate ? active.debt / stepTime : 1;
    visuals.forEach((visual, index) => {
      const body = world.bodies[index];
      showSkin(mixPose(rendered[index], previous[index], body, alpha), visual, index, world.floor, world.stack);
      showCrumbs(group, body, visual);
      if (debug) for (const crumb of visual.crumbs) crumb.visible = false;
    });
    if (debug) debugTools?.update(held, world.floor);
    active.dirty = false;
    if (active.releasing && active.remaining <= 0) active.releasing = false;
    if ((!reduced && needsSimulation()) || held || active.releasing) invalidate();
  });
  return <group ref={mount} />;
}

function StillLatkes({ stacks }) {
  const count = stacks ? stacks[0] + stacks[1] : 6;
  return <div className={stacks ? 'fallback-stack' : 'fallback-pile'}>
    {Array.from({ length: count }, (_, index) => {
      const lane = stacks && index >= stacks[0] ? 1 : 0;
      const level = lane ? index - stacks[0] : index;
      const style = stacks ? { left: lane ? '75%' : '25%', bottom: `calc(3% + ${level * 7.55}%)` }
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
    key.position.set(-5, focus + 8, 4.2);
    key.target.position.set(0, focus, 0);
    scene.add(key.target);
    invalidate();
    return () => scene.remove(key.target);
  }, [invalidate, scene, size.height, size.width]);
  return <directionalLight ref={light} color="#fff4e2" intensity={2.62} castShadow
    shadow-mapSize={[1536, 1536]} shadow-camera-left={-7.8} shadow-camera-right={7.8}
    shadow-camera-top={8.6} shadow-camera-bottom={-8.6} shadow-camera-near={0.5}
    shadow-camera-far={35} shadow-bias={-0.00013} shadow-normalBias={0.0055} shadow-radius={2.15} />;
}

class CanvasBoundary extends Component {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

export function LatkeScene({
  stacks, reduced, softened = false, debug = false, cameraSettings = defaultCamera, physics = defaultPhysics,
}) {
  const fallback = <StillLatkes stacks={stacks} />;
  return (
    <div className="latke-scene" aria-hidden="true">
      <CanvasBoundary fallback={fallback}>
        <Canvas
          orthographic={Boolean(stacks)}
          camera={stacks ? { position: [0, 0, 28], near: 0.1, far: 80 }
            : { position: [0, 0, 25], fov: 29, near: 0.5, far: 120 }}
          shadows={stacks ? false : { type: PCFShadowMap }}
          dpr={[1, 1.55]}
          gl={{ alpha: true, antialias: true, powerPreference: 'high-performance' }}
          frameloop="demand"
          fallback={fallback}
        >
          <ambientLight intensity={stacks ? 0.78 : 0.31} />
          <hemisphereLight color="#fff6df" groundColor="#c09068" intensity={stacks ? 1.1 : 0.79} />
          {stacks ? <directionalLight position={[-4, 7, 8]} color="#fff1dc" intensity={2.0} /> : <HeroKeyLight />}
          <directionalLight position={[5, -3, 5]} color="#fff8ec" intensity={stacks ? 0.72 : 0.94} />
          <Suspense fallback={null}>
            <World stacks={stacks} reduced={reduced} debug={debug} cameraSettings={cameraSettings} physics={physics} />
            {!stacks && <HeroLens softened={softened} debug={debug} settings={cameraSettings} />}
          </Suspense>
        </Canvas>
      </CanvasBoundary>
    </div>
  );
}

export function getStackSizes(counts, total) {
  const first = Math.round(counts[0] / total * stackScale);
  return [first, stackScale - first];
}
