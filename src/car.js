// The player's car: cockpit geometry seen from the driver's seat, mirrors,
// wipers, headlights and mirror dice; plus simple traffic car models.
// Car-local coordinates: origin = center of the car on the ground,
// +x = right, +y = up, forward = -z. All units are meters.
import * as THREE from 'three';

export const STEER_RATIO = 15;   // steering-wheel degrees per road-wheel degree
export const HOOD_TAPER = 0.1;   // hood is ~10% narrower at the front
export const WIPER_REST = 0.04;  // radians
export const WIPER_MAX = 1.72;

// seatX = how far the driver's eyes sit from the car's center line.
export const CARS = {
  compact: {
    label: 'Compact car', width: 1.75, length: 4.1, wheelbase: 2.6, seatX: 0.36, mass: 1250,
    eyeY: 1.17, eyeZ: 0.35, hoodRearY: 0.98, hoodFrontY: 0.8, hoodRearZ: -0.7, frontZ: -1.9, color: 0xb23a3a,
  },
  sedan: {
    label: 'Sedan', width: 1.85, length: 4.7, wheelbase: 2.8, seatX: 0.37, mass: 1500,
    eyeY: 1.22, eyeZ: 0.25, hoodRearY: 1.0, hoodFrontY: 0.82, hoodRearZ: -0.8, frontZ: -2.3, color: 0x2f5d8a,
  },
  suv: {
    label: 'SUV / pickup', width: 1.98, length: 4.9, wheelbase: 2.9, seatX: 0.4, mass: 2000,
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

/** A mirror: a camera looking backward renders into a texture shown (flipped) on the glass. */
function mirrorRig(g, w, h, pos, yaw, pitch, fov, res) {
  const rt = new THREE.WebGLRenderTarget(res[0], res[1]);
  rt.texture.repeat.x = -1;
  rt.texture.offset.x = 1;
  const glass = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: rt.texture, color: 0xdddddd }));
  glass.position.copy(pos);
  glass.layers.set(1); // only the driver's camera sees mirror glass (avoids feedback loops)
  g.add(glass);
  const cam = new THREE.PerspectiveCamera(fov, w / h, 0.1, 1300);
  cam.rotation.order = 'YXZ';
  cam.rotation.set(pitch, yaw, 0);
  cam.position.copy(pos);
  g.add(cam);
  return { rt, cam };
}

// ---------- Mirror dice ----------
const PIPS = {
  1: [[1, 1]], 2: [[0, 0], [2, 2]], 3: [[0, 0], [1, 1], [2, 2]],
  4: [[0, 0], [0, 2], [2, 0], [2, 2]], 5: [[0, 0], [0, 2], [1, 1], [2, 0], [2, 2]],
  6: [[0, 0], [0, 1], [0, 2], [2, 0], [2, 1], [2, 2]],
};

function diceTexture(n, hex, fuzzy) {
  const S = 128, cv = document.createElement('canvas');
  cv.width = cv.height = S;
  const g = cv.getContext('2d');
  g.fillStyle = hex; g.fillRect(0, 0, S, S);
  if (fuzzy) {
    for (let i = 0; i < 2500; i++) {
      g.strokeStyle = Math.random() < 0.5 ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.16)';
      const x = Math.random() * S, y = Math.random() * S, a = Math.random() * Math.PI;
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * 4, y + Math.sin(a) * 4); g.stroke();
    }
  } else {
    const grd = g.createRadialGradient(S / 2, S / 2, S * 0.3, S / 2, S / 2, S * 0.75);
    grd.addColorStop(0, 'rgba(255,255,255,0.08)'); grd.addColorStop(1, 'rgba(0,0,0,0.25)');
    g.fillStyle = grd; g.fillRect(0, 0, S, S);
  }
  const c = new THREE.Color(hex);
  const lum = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
  g.fillStyle = lum > 0.35 ? '#141414' : '#f6f6f6';
  for (const [r, col] of PIPS[n]) {
    g.beginPath(); g.arc(28 + col * 36, 28 + r * 36, fuzzy ? 12 : 11, 0, Math.PI * 2); g.fill();
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function furAlpha() {
  const S = 64, cv = document.createElement('canvas');
  cv.width = cv.height = S;
  const g = cv.getContext('2d');
  const img = g.createImageData(S, S);
  for (let i = 0; i < S * S; i++) {
    const v = Math.random() < 0.55 ? 255 : 0;
    img.data.set([v, v, v, 255], i * 4);
  }
  g.putImageData(img, 0, 0);
  return new THREE.CanvasTexture(cv);
}

function makeDice(style, hex) {
  if (style === 'none') return null;
  const fuzzy = style === 'fuzzy';
  const s = 0.045;
  // BoxGeometry face order: +x, -x, +y, -y, +z, -z (opposite faces add to 7)
  const mats = [3, 4, 1, 6, 2, 5].map((n) => new THREE.MeshStandardMaterial({ map: diceTexture(n, hex, fuzzy), roughness: fuzzy ? 1 : 0.3 }));
  const geo = new THREE.BoxGeometry(s, s, s);
  const shellMat = fuzzy ? new THREE.MeshStandardMaterial({ color: hex, alphaMap: furAlpha(), alphaTest: 0.5, roughness: 1 }) : null;
  const stringMat = new THREE.MeshStandardMaterial({ color: 0xeeeeee, roughness: 1 });
  const root = new THREE.Group();
  const dice = [];
  for (const [x, len, spin] of [[-0.02, 0.06, 0.4], [0.024, 0.085, -0.6]]) {
    const pivot = new THREE.Group();
    pivot.position.x = x;
    root.add(pivot);
    const str = new THREE.Mesh(new THREE.CylinderGeometry(0.0015, 0.0015, len, 4), stringMat);
    str.position.y = -len / 2;
    pivot.add(str);
    const die = new THREE.Mesh(geo, mats);
    die.position.y = -len - s / 2 + 0.004;
    die.rotation.set(0.35, spin, 0.2);
    if (shellMat) die.add(new THREE.Mesh(new THREE.BoxGeometry(s * 1.12, s * 1.12, s * 1.12), shellMat));
    pivot.add(die);
    dice.push({ pivot, die, len: len + s / 2, az: 0, ax: 0, vz: 0, vx: 0, spin: 0 });
  }
  // Pendulum physics: dice swing with the car's acceleration (accX forward, accY rightward).
  const update = (dt, accX, accY, bump) => {
    const n = 4, h = dt / n, g = 9.81, damp = 0.8;
    for (const d of dice) {
      d.vz += (Math.random() - 0.5) * bump;
      d.vx += (Math.random() - 0.5) * bump;
      for (let k = 0; k < n; k++) {
        d.vz += ((-g * Math.sin(d.az) - accY * Math.cos(d.az)) / d.len - damp * d.vz) * h;
        d.az += d.vz * h;
        d.vx += ((-g * Math.sin(d.ax) - accX * Math.cos(d.ax)) / d.len - damp * d.vx) * h;
        d.ax += d.vx * h;
      }
      d.pivot.rotation.set(d.ax, 0, d.az);
      d.die.rotation.y += d.vz * dt * 0.6;
    }
  };
  return { root, update };
}

// ---------- Wipers ----------
function makeWipers(c, side, bottom, top) {
  const g = new THREE.Group();
  const dy = top.y - bottom.y, dz = top.z - bottom.z;
  g.position.copy(bottom);
  g.rotation.x = Math.atan2(dz, dy); // local +y runs up the windshield, local -z points outside
  const mat = new THREE.MeshStandardMaterial({ color: 0x111214, roughness: 0.5 });
  const sgn = side; // wipers park pointing toward the passenger side
  const arms = [];
  for (const [px, L] of [[-0.52 * sgn, 0.62], [0.08 * sgn, 0.56]]) {
    const pivot = new THREE.Group();
    pivot.position.set(px, 0.035, -0.02);
    pivot.add(box(L, 0.012, 0.012, mat, L / 2, 0, 0));
    pivot.add(box(L * 0.72, 0.022, 0.016, mat, L * 0.62, 0, -0.008));
    g.add(pivot);
    arms.push({ pivot, x: px, y: 0.035, len: L, angle: WIPER_REST, prev: WIPER_REST });
  }
  const set = (phi) => {
    for (const a of arms) {
      a.prev = a.angle;
      a.angle = phi;
      a.pivot.rotation.z = sgn > 0 ? phi : Math.PI - phi;
    }
  };
  set(WIPER_REST);
  return { group: g, arms, sgn, set, glassLen: Math.hypot(dy, dz), halfW: c.width / 2 - 0.15 };
}

/**
 * @param side +1 = drive on the right (driver sits on the left), -1 = drive on the left.
 */
export function buildCockpit(c, side, camera, opts = {}) {
  const g = new THREE.Group();
  const eyeX = -side * c.seatX;
  const hw = c.width / 2;
  const mirrors = [];

  const body = new THREE.MeshStandardMaterial({ color: c.color, roughness: 0.25, metalness: 0.5 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x1e2024, roughness: 0.85 });
  const trim = new THREE.MeshStandardMaterial({ color: 0x2d3036, roughness: 0.7 });
  const headliner = new THREE.MeshStandardMaterial({ color: 0xa9a49a, roughness: 1 });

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
    // Door panel + window sill (inside), body side (outside, seen in the side mirrors)
    g.add(box(0.1, c.eyeY - 0.38 - 0.45, c.eyeZ + 0.6 - dashFront, trim, sx * (hw - 0.05), (c.eyeY - 0.38 + 0.45) / 2, (c.eyeZ + 0.6 + dashFront) / 2));
    g.add(box(0.04, c.eyeY - 0.42 - 0.3, c.length / 2 - dashFront, body, sx * (hw - 0.02), (c.eyeY - 0.42 + 0.3) / 2, (c.length / 2 + dashFront) / 2));
    // Side mirror
    const mx = sx * (hw + 0.1), my = c.eyeY - 0.22, mz = dashFront + 0.3;
    g.add(box(0.22, 0.14, 0.08, body, mx, my, mz));
    mirrors.push(mirrorRig(g, 0.19, 0.11, new THREE.Vector3(mx, my, mz + 0.041), Math.PI + sx * 0.2, -0.06, 20, [320, 186]));
  }

  // Rear-view mirror
  g.add(box(0.24, 0.072, 0.025, dark, 0, roofY - 0.07, headerZ + 0.05));
  g.add(box(0.025, 0.05, 0.025, dark, 0, roofY - 0.025, headerZ + 0.05));
  mirrors.push(mirrorRig(g, 0.22, 0.058, new THREE.Vector3(0, roofY - 0.07, headerZ + 0.0635), Math.PI, -0.03, 13, [560, 148]));

  // Dice hanging from the rear-view mirror
  const dice = makeDice(opts.dice || 'none', opts.diceColor || '#e0262f');
  if (dice) {
    dice.root.position.set(0, roofY - 0.106, headerZ + 0.06);
    g.add(dice.root);
  }

  // Wipers
  const wipers = makeWipers(c, side, new THREE.Vector3(0, dashY + 0.01, dashFront + 0.02), new THREE.Vector3(0, roofY, headerZ));
  g.add(wipers.group);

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

  // Headlights
  const heads = [];
  for (const sx of [-1, 1]) {
    const L = new THREE.SpotLight(0xfff1d6, 0, 150, 0.42, 0.6, 1.6);
    L.position.set(sx * 0.62, 0.7, c.frontZ + 0.05);
    L.target.position.set(sx * 0.9, 0, c.frontZ - 30);
    g.add(L, L.target);
    heads.push({ L, sx });
  }
  const setHeadlights = (mode) => {
    for (const { L, sx } of heads) {
      if (mode === 'high') {
        L.intensity = 700; L.distance = 320; L.angle = 0.5;
        L.target.position.set(sx * 1.2, 0.5, c.frontZ - 80);
      } else {
        L.intensity = mode === 'low' ? 260 : 0; L.distance = 150; L.angle = 0.42;
        L.target.position.set(sx * 0.9 + side * 0.6, 0, c.frontZ - 30); // low beams aim slightly toward the curb
      }
    }
  };

  camera.position.set(eyeX, c.eyeY, c.eyeZ);
  camera.rotation.order = 'YXZ';
  camera.rotation.set(-0.045, 0, 0);
  camera.layers.enable(1);
  g.add(camera);

  g.traverse((o) => { if (o.isMesh && o.layers.mask === 1) { o.castShadow = true; o.receiveShadow = true; } });

  return { group: g, wheel, eyeX, mirrors, dice, wipers, setHeadlights };
}

// ---------- Traffic ----------
let glowTex = null;
function glowTexture() {
  if (glowTex) return glowTex;
  const S = 64, cv = document.createElement('canvas');
  cv.width = cv.height = S;
  const g = cv.getContext('2d');
  const grd = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.25, 'rgba(255,255,255,0.55)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd; g.fillRect(0, 0, S, S);
  glowTex = new THREE.CanvasTexture(cv);
  return glowTex;
}

export function makeTrafficCar(color) {
  const g = new THREE.Group();
  g.add(box(1.8, 0.75, 4.4, new THREE.MeshStandardMaterial({ color, roughness: 0.3, metalness: 0.4 }), 0, 0.6, 0));
  g.add(box(1.6, 0.55, 2.3, new THREE.MeshStandardMaterial({ color: 0x1b2633, roughness: 0.15, metalness: 0.6 }), 0, 1.24, 0.25));
  const head = new THREE.MeshBasicMaterial({ color: 0xfff6d8 });
  const tail = new THREE.MeshBasicMaterial({ color: 0xc0182a });
  const tire = new THREE.MeshStandardMaterial({ color: 0x111111 });
  const glows = [];
  for (const sx of [-1, 1]) {
    g.add(box(0.32, 0.12, 0.05, head, sx * 0.6, 0.68, -2.21));
    g.add(box(0.32, 0.12, 0.05, tail, sx * 0.6, 0.72, 2.21));
    for (const [z, col, sc] of [[-2.35, 0xfff3d6, 1.6], [2.35, 0xff2030, 0.7]]) {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), color: col, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
      s.position.set(sx * 0.6, 0.7, z);
      s.scale.setScalar(sc);
      s.visible = false;
      g.add(s);
      glows.push(s);
    }
    for (const sz of [-1, 1]) {
      const w = new THREE.Mesh(new THREE.CylinderGeometry(0.33, 0.33, 0.22, 14), tire);
      w.rotation.z = Math.PI / 2;
      w.position.set(sx * 0.85, 0.33, sz * 1.4);
      g.add(w);
    }
  }
  g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  g.userData.setLights = (on) => glows.forEach((s) => (s.visible = on));
  return g;
}
