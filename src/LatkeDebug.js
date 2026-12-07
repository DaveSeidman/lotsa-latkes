import {
  BufferAttribute, BufferGeometry, Color, DynamicDrawUsage, Group, LineBasicMaterial, LineSegments, Mesh, MeshBasicMaterial,
} from 'three';
import { wallOverhang, worldWidth } from './physics';

export function makeLatkeDebug(bodies, visuals) {
  const count = bodies.reduce((sum, body) => sum + body.connections.length + 3, 0) + 2;
  const positions = new Float32Array(count * 6);
  const colors = new Float32Array(count * 6);
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(positions, 3).setUsage(DynamicDrawUsage));
  geometry.setAttribute('color', new BufferAttribute(colors, 3));
  const lines = new LineSegments(geometry, new LineBasicMaterial({ vertexColors: true, depthTest: false, depthWrite: false }));
  const skin = new MeshBasicMaterial({
    color: '#35566d', wireframe: true, transparent: true, opacity: 0.45, depthTest: false, depthWrite: false,
  });
  const wireframes = visuals.map(({ mesh }) => {
    const wireframe = new Mesh(mesh.geometry, skin);
    wireframe.frustumCulled = false;
    wireframe.renderOrder = 11;
    return wireframe;
  });
  lines.frustumCulled = false;
  lines.renderOrder = 12;
  const group = new Group();
  group.add(...wireframes, lines);
  group.visible = false;
  const physics = new Color('#007f78');
  const velocity = new Color('#c04b17');
  const ground = new Color('#577283');
  const grabColor = new Color('#5e43cc');

  function setColor(i, color) {
    colors.set([color.r, color.g, color.b, color.r, color.g, color.b], i * 6);
  }

  let colorIndex = 0;
  for (const body of bodies) {
    for (const link of body.connections) {
      setColor(colorIndex++, physics);
    }
    for (let i = 0; i < 3; i++) setColor(colorIndex++, velocity);
  }
  setColor(colorIndex++, ground);
  setColor(colorIndex, grabColor);

  function update(grab, floor) {
    let offset = 0;
    function line(aX, aY, aZ, bX, bY, bZ) {
      positions[offset++] = aX;
      positions[offset++] = aY;
      positions[offset++] = aZ;
      positions[offset++] = bX;
      positions[offset++] = bY;
      positions[offset++] = bZ;
    }
    bodies.forEach((body, index) => {
      wireframes[index].position.copy(visuals[index].mesh.position);
      for (const { a, b } of body.connections) line(a.x, a.y, a.z, b.x, b.y, b.z);
      const { x, y, z, px, py, pz } = body.hub;
      const dx = (x - px) * 11;
      const dy = (y - py) * 11;
      const dz = (z - pz) * 11;
      const tipX = x + dx;
      const tipY = y + dy;
      const tipZ = z + dz;
      const length = Math.hypot(dx, dy);
      const back = length < 0.0001 ? 0 : Math.min(length * 0.5, 0.18) / length;
      line(x, y, z, tipX, tipY, tipZ);
      line(tipX, tipY, tipZ, tipX - dx * back + dy * back * .52, tipY - dy * back - dx * back * .52, tipZ - dz * back);
      line(tipX, tipY, tipZ, tipX - dx * back - dy * back * .52, tipY - dy * back + dx * back * .52, tipZ - dz * back);
    });
    const wall = worldWidth / 2 + wallOverhang;
    line(-wall, floor, 0, wall, floor, 0);
    if (grab) {
      const p = grab.index < 0 ? grab.body.hub : grab.body.ring[grab.index];
      line(p.x + grab.offsetX, p.y + grab.offsetY, p.z, grab.x, grab.y, p.z);
    } else {
      line(0, floor, 0, 0, floor, 0);
    }
    geometry.attributes.position.needsUpdate = true;
  }

  return {
    group,
    update,
    dispose() {
      geometry.dispose();
      lines.material.dispose();
      skin.dispose();
    },
  };
}
