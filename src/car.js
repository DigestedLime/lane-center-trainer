// The player's car: cockpit geometry seen from the driver's seat.
// Car-local coordinates: origin = center of the car on the ground,
// +x = right, +y = up, forward = -z. All units are meters.
import * as THREE from 'three';

export const STEER_RATIO = 15;   // steering-wheel degrees per road-wheel degree
export const HOOD_TAPER = 0.1;   // hood is ~10% narrower at the front

// seatX = how far the driver's eyes sit from the car's center line.
export const CARS = {
  compact: {
    label: 'Compact car', width: 1.75, length: 4.1, wheelbase: 2.6, seatX: 0.36,
    eyeY: 1.17, eyeZ: 0.35, hoodRearY: 0.98, hoodFrontY: 0.8, hoodRearZ: -0.7, frontZ: -1.9, color: 0xb23a3a,
  },
  sedan: {
    label: 'Sedan', width: 1.85, length: 4.7, wheelbase: 2.8, seatX: 0.37,
    eyeY: 1.22, eyeZ: 0.25, hoodRearY: 1.0, hoodFrontY: 0.82, hoodRearZ: -0.8, frontZ: -2.3, color: 0x2f5d8a,
  },
  suv: {
    label: 'SUV / pickup', width: 1.98, length: 4.9, wheelbase: 2.9, seatX: 0.4,
    eyeY: 1.6, eyeZ: 0.2, hoodRearY: 1.32, hoodFrontY: 1.18, hoodRearZ: -0.85, frontZ: -2.4, color: 0x4a5a48,
  },
};

/** Ground distance (from the eye) at which the road first appears over the hood. */
export function hoodSightDistance(c) {
  return ((c.eyeZ - c.frontZ) * c.eyeY) / (c.eyeY - (c.hoodFrontY + 0.02));
}

function hoodGeometry(c) {
  const geo = new THREE.PlaneGeometry(1, 1, 12, 12);
  const p = geo.attributes.position;
  const slope = (c.hoodFrontY - c.hoodRearY) / (c.frontZ - c.hoodRearZ);
  const z0 = c.hoodRearZ + 0.4; // tucks under the dashboard
  for (let i = 0; i < p.count; i++) {
    const u = p.getX(i) + 0.5, t = p.getY(i) + 0.5; // t: 0 = rear, 1 = front
    const z = z0 + (c.frontZ - z0) * t;
    const xn = u * 2 - 1;
    const half = (c.width / 2) * (1 - HOOD_TAPER * t * t) - 0.02;
    const y = c.hoodRearY + slope * (z - c.hoodRearZ) + 0.03 * (1 - xn * xn) - 0.04 * Math.abs(xn) ** 8;
    p.setXYZ(i, xn * half, y, z);
  }
  geo.computeVertexNormals();
  return geo;
}

function beam(a, b, t, mat) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(t, t, a.distanceTo(b)), mat);
  m.position.copy(a).add(b).multiplyScalar(0.5);
  m.lookAt(b);
  return m;
}

function box(w, h, d, mat, x, y, z) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  return m;
}

/**
 * @param side +1 = drive on the right (driver sits on the left), -1 = drive on the left.
 */
export function buildCockpit(c, side, camera) {
  const g = new THREE.Group();
  const eyeX = -side * c.seatX;
  const hw = c.width / 2;

  const body = new THREE.MeshStandardMaterial({ color: c.color, roughness: 0.35, metalness: 0.4 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x1e2024, roughness: 0.85 });
  const trim = new THREE.MeshStandardMaterial({ color: 0x2d3036, roughness: 0.7 });
  const headliner = new THREE.MeshStandardMaterial({ color: 0xa9a49a, roughness: 1 });
  const glass = new THREE.MeshStandardMaterial({ color: 0x9fb4c8, roughness: 0.1, metalness: 0.8 });

  g.add(new THREE.Mesh(hoodGeometry(c), body));
  // Solid body under the hood so you can't see the road through the gap below its rear edge.
  const under = new THREE.MeshStandardMaterial({ color: new THREE.Color(c.color).multiplyScalar(0.55), roughness: 0.6 });
  const zr = c.hoodRearZ + 0.4;
  g.add(box(c.width - 0.12, c.hoodFrontY - 0.45, zr - c.frontZ - 0.05, under, 0, (c.hoodFrontY + 0.44) / 2 - 0.01, (zr + c.frontZ) / 2 + 0.025));

  // Dashboard
  const dashY = c.hoodRearY - 0.05;
  const dashFront = c.hoodRearZ, dashRear = c.eyeZ - 0.48;
  g.add(box(c.width - 0.08, 0.35, dashRear - dashFront, dark, 0, dashY - 0.175, (dashFront + dashRear) / 2));

  // Roof, windshield header, A-pillars
  const roofY = c.eyeY + 0.2;
  const headerZ = c.eyeZ - 0.6;
  g.add(box(c.width - 0.2, 0.08, 0.1, trim, 0, roofY, headerZ));
  g.add(box(c.width - 0.1, 0.03, 1.3, headliner, 0, roofY + 0.04, headerZ + 0.65));
  for (const sx of [-1, 1]) {
    const a = new THREE.Vector3(sx * (hw - 0.06), dashY, dashFront + 0.02);
    const b = new THREE.Vector3(sx * (hw - 0.15), roofY, headerZ);
    g.add(beam(a, b, 0.07, trim));
    // Door panel + window sill
    g.add(box(0.1, c.eyeY - 0.38 - 0.45, c.eyeZ + 0.6 - dashFront, trim, sx * (hw - 0.05), (c.eyeY - 0.38 + 0.45) / 2, (c.eyeZ + 0.6 + dashFront) / 2));
    // Side mirror housing
    const mx = sx * (hw + 0.1), my = c.eyeY - 0.22, mz = dashFront + 0.3;
    g.add(box(0.22, 0.14, 0.08, body, mx, my, mz));
    g.add(box(0.19, 0.11, 0.01, glass, mx, my, mz + 0.045));
  }

  // Rear-view mirror
  g.add(box(0.22, 0.06, 0.025, dark, 0, roofY - 0.07, headerZ + 0.05));
  g.add(box(0.025, 0.05, 0.025, dark, 0, roofY - 0.025, headerZ + 0.05));

  // Steering wheel
  const mount = new THREE.Group();
  mount.position.set(eyeX, c.eyeY - 0.36, c.eyeZ - 0.42);
  mount.rotation.x = -0.35;
  const wheel = new THREE.Group();
  mount.add(wheel);
  const wheelMat = new THREE.MeshStandardMaterial({ color: 0x15161a, roughness: 0.6 });
  wheel.add(new THREE.Mesh(new THREE.TorusGeometry(0.19, 0.022, 12, 48), wheelMat));
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.04, 20), wheelMat);
  hub.rotation.x = Math.PI / 2;
  wheel.add(hub);
  wheel.add(box(0.34, 0.03, 0.015, wheelMat, 0, -0.02, 0));
  wheel.add(box(0.03, 0.16, 0.015, wheelMat, 0, -0.09, 0));
  wheel.add(box(0.04, 0.03, 0.03, new THREE.MeshStandardMaterial({ color: 0xd9822b }), 0, 0.19, 0)); // top-center marker
  g.add(mount);

  camera.position.set(eyeX, c.eyeY, c.eyeZ);
  camera.rotation.set(-0.045, 0, 0);
  g.add(camera);

  return { group: g, wheel, eyeX };
}

export function makeTrafficCar(color) {
  const g = new THREE.Group();
  g.add(box(1.8, 0.75, 4.4, new THREE.MeshStandardMaterial({ color, roughness: 0.4, metalness: 0.3 }), 0, 0.6, 0));
  g.add(box(1.6, 0.55, 2.3, new THREE.MeshStandardMaterial({ color: 0x1b2633, roughness: 0.2, metalness: 0.5 }), 0, 1.24, 0.25));
  const head = new THREE.MeshBasicMaterial({ color: 0xfff6d8 });
  const tail = new THREE.MeshBasicMaterial({ color: 0xc0182a });
  const tire = new THREE.MeshStandardMaterial({ color: 0x111111 });
  for (const sx of [-1, 1]) {
    g.add(box(0.32, 0.12, 0.05, head, sx * 0.6, 0.68, -2.21));
    g.add(box(0.32, 0.12, 0.05, tail, sx * 0.6, 0.72, 2.21));
    for (const sz of [-1, 1]) {
      const w = new THREE.Mesh(new THREE.CylinderGeometry(0.33, 0.33, 0.22, 14), tire);
      w.rotation.z = Math.PI / 2;
      w.position.set(sx * 0.85, 0.33, sz * 1.4);
      g.add(w);
    }
  }
  return g;
}
