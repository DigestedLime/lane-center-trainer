// Road generation: a smooth random centerline (our lane's center), lane markings,
// scenery, and helpers for locating the car relative to the lane.
import * as THREE from 'three';

export function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const LINE_W = 0.15;          // paint width (m)
const DASH = 3, GAP = 9;      // US-style 10 ft dash / 30 ft gap
const WHITE = 0xf4f4ef;
const YELLOW = 0xf2b61d;

// All offsets are "side-normalized": positive = toward the curb side of our lane
// (right when driving on the right). They get multiplied by `side` (+1 / -1).
function twoLane(W, shoulder, minR, speed, label) {
  return {
    label, laneW: W, minR, speed,
    pavement: [-1.5 * W - shoulder, 0.5 * W + shoulder],
    markings: [
      { off: -0.5 * W, kind: 'center', dashed: true },
      { off: 0.5 * W, kind: 'edge' },
      { off: -1.5 * W, kind: 'edge' },
    ],
    traffic: [{ off: -W, dir: -1 }],
    oncoming: true,
  };
}

export const ROAD_TYPES = {
  twoLane: twoLane(3.5, 0.9, 170, { mph: 35, kmh: 50 }, 'Two-lane road'),
  narrow: twoLane(3.0, 0.3, 110, { mph: 25, kmh: 40 }, 'Narrow country road'),
  highway: {
    label: 'Highway (middle of 3 lanes)', laneW: 3.7, minR: 450, speed: { mph: 55, kmh: 90 },
    pavement: [-1.5 * 3.7 - 1.2, 1.5 * 3.7 + 2.5],
    markings: [
      { off: -1.85, kind: 'lane', dashed: true },
      { off: 1.85, kind: 'lane', dashed: true },
      { off: -5.55, kind: 'median' },
      { off: 5.55, kind: 'edge' },
    ],
    traffic: [{ off: -3.7, dir: 1 }, { off: 3.7, dir: 1 }],
    oncoming: false,
  },
};

/** Markings in world-right lateral coordinates (meters from our lane center). */
export function resolveMarkings(cfg, side) {
  return cfg.markings.map((m) => ({
    lat: m.off * side,
    dashed: !!m.dashed,
    color: (m.kind === 'center' || m.kind === 'median') && side === 1 ? YELLOW : WHITE,
  }));
}

/**
 * Heading convention: th = 0 points along -z; positive th turns right.
 * forward = (sin th, -cos th), right = (cos th, sin th) in (x, z).
 */
export function buildPath(length, rng, minR) {
  const ds = 1;
  const n = Math.ceil(length / ds) + 1;
  const target = new Float32Array(n);
  let i = 0;
  const fill = (len, k) => {
    const end = Math.min(n, i + Math.max(1, Math.round(len / ds)));
    for (; i < end; i++) target[i] = k;
  };
  fill(170, 0); // easy straight start
  let sign = rng() < 0.5 ? -1 : 1;
  while (i < n) {
    sign = rng() < 0.7 ? -sign : sign;
    fill(60 + rng() * 180, sign / (minR * (1 + rng() * 2.2)));
    if (rng() < 0.3) { // S-bend
      sign = -sign;
      fill(50 + rng() * 120, sign / (minR * (1 + rng() * 2)));
    }
    fill(50 + rng() * 220, 0);
  }
  // Smooth curvature so curves ease in/out (like real road transitions).
  const win = 30;
  const pre = new Float64Array(n + 1);
  for (let j = 0; j < n; j++) pre[j + 1] = pre[j] + target[j];
  const k = new Float64Array(n);
  for (let j = 0; j < n; j++) {
    const a = Math.max(0, j - win), b = Math.min(n, j + win + 1);
    k[j] = (pre[b] - pre[a]) / (b - a);
  }
  const x = new Float64Array(n), z = new Float64Array(n), th = new Float64Array(n);
  for (let j = 1; j < n; j++) {
    th[j] = th[j - 1] + k[j - 1] * ds;
    const m = 0.5 * (th[j - 1] + th[j]);
    x[j] = x[j - 1] + Math.sin(m) * ds;
    z[j] = z[j - 1] - Math.cos(m) * ds;
  }
  return { n, ds, x, z, th, k, length: (n - 1) * ds };
}

export function samplePath(path, s) {
  const f = Math.max(0, Math.min(path.n - 1.001, s / path.ds));
  const i = Math.floor(f), t = f - i;
  return {
    x: path.x[i] + (path.x[i + 1] - path.x[i]) * t,
    z: path.z[i] + (path.z[i + 1] - path.z[i]) * t,
    th: path.th[i] + (path.th[i + 1] - path.th[i]) * t,
  };
}

export function nearestIndex(path, px, pz, hint) {
  let best = hint, bestD = Infinity;
  const lo = Math.max(0, hint - 10), hi = Math.min(path.n - 1, hint + 40);
  for (let i = lo; i <= hi; i++) {
    const dx = path.x[i] - px, dz = path.z[i] - pz, d = dx * dx + dz * dz;
    if (d < bestD) { bestD = d; best = i; }
  }
  return best;
}

/** Distance along the road and lateral offset (positive = right of lane center). */
export function laneFrame(path, i, px, pz) {
  const c = Math.cos(path.th[i]), s = Math.sin(path.th[i]);
  const dx = px - path.x[i], dz = pz - path.z[i];
  return { s: i * path.ds + (dx * s - dz * c), lat: dx * c + dz * s };
}

function offsetPoint(path, i, lat) {
  return [path.x[i] + Math.cos(path.th[i]) * lat, path.z[i] + Math.sin(path.th[i]) * lat];
}

function ribbonGeometry(path, a, b, y, filter = null, vScale = 4) {
  const n = path.n;
  const pos = new Float32Array(n * 6), nor = new Float32Array(n * 6), uv = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    const c = Math.cos(path.th[i]), s = Math.sin(path.th[i]);
    pos.set([path.x[i] + c * a, y, path.z[i] + s * a, path.x[i] + c * b, y, path.z[i] + s * b], i * 6);
    nor.set([0, 1, 0, 0, 1, 0], i * 6);
    const v = (i * path.ds) / vScale;
    uv.set([0, v, 1, v], i * 4);
  }
  const idx = [];
  for (let i = 0; i < n - 1; i++) {
    if (filter && !filter(i)) continue;
    const A = 2 * i, B = A + 1, C = A + 2, D = A + 3;
    idx.push(A, B, C, B, D, C);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

function noiseTexture(rgb, variance, blotches = false) {
  const size = 256;
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  const g = cv.getContext('2d');
  const img = g.createImageData(size, size);
  for (let p = 0; p < size * size; p++) {
    const n = (Math.random() - 0.5) * variance;
    img.data[p * 4] = rgb[0] + n;
    img.data[p * 4 + 1] = rgb[1] + n;
    img.data[p * 4 + 2] = rgb[2] + n;
    img.data[p * 4 + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  if (blotches) {
    for (let b = 0; b < 40; b++) {
      g.fillStyle = `rgba(${Math.random() < 0.5 ? '40,70,30' : '120,150,70'},0.12)`;
      g.beginPath();
      g.arc(Math.random() * size, Math.random() * size, 8 + Math.random() * 30, 0, Math.PI * 2);
      g.fill();
    }
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function canvasTexture(w, h, draw) {
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  draw(cv.getContext('2d'), w, h);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

export function buildWorld(path, cfg, side, rng, { courseEnd, emissive = 0, wet = false }) {
  const group = new THREE.Group();
  const pav = cfg.pavement.map((o) => o * side).sort((a, b) => a - b);
  const pavW = pav[1] - pav[0];

  // Asphalt
  const asphalt = noiseTexture([66, 68, 72], 24);
  asphalt.repeat.set(pavW / 4, 1);
  const road = new THREE.Mesh(
    ribbonGeometry(path, pav[0], pav[1], 0, null, 4),
    new THREE.MeshStandardMaterial({ map: asphalt, roughness: wet ? 0.38 : 0.95, metalness: wet ? 0.15 : 0, color: wet ? 0x9a9a9a : 0xffffff }),
  );
  road.receiveShadow = true;
  group.add(road);

  // Worn tire tracks in every lane (slightly darker; shinier when wet)
  const trackMat = new THREE.MeshStandardMaterial({ color: 0x232427, transparent: true, opacity: wet ? 0.35 : 0.22, roughness: wet ? 0.2 : 0.9, depthWrite: false });
  for (const laneOff of [0, ...cfg.traffic.map((t) => t.off * side)]) {
    for (const t of [-0.8, 0.8]) {
      const m = new THREE.Mesh(ribbonGeometry(path, laneOff + t - 0.3, laneOff + t + 0.3, 0.006), trackMat);
      m.receiveShadow = true;
      group.add(m);
    }
  }

  // Lane markings
  const mats = {};
  for (const m of resolveMarkings(cfg, side)) {
    // Emissive at night stands in for retroreflective paint catching your headlights.
    const mat = (mats[m.color] ??= new THREE.MeshStandardMaterial({ color: m.color, roughness: wet ? 0.35 : 0.6, emissive: m.color, emissiveIntensity: emissive }));
    const filter = m.dashed ? (i) => i % (DASH + GAP) < DASH : null;
    const mesh = new THREE.Mesh(ribbonGeometry(path, m.lat - LINE_W / 2, m.lat + LINE_W / 2, 0.012, filter), mat);
    mesh.receiveShadow = true;
    group.add(mesh);
  }

  // Optional lane-center guide ("training wheels")
  const guide = new THREE.Mesh(
    ribbonGeometry(path, -0.06, 0.06, 0.02, (i) => i % 4 < 2),
    new THREE.MeshBasicMaterial({ color: 0x3ddc84, transparent: true, opacity: 0.75, depthWrite: false }),
  );
  group.add(guide);

  // Grass ground
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let j = 0; j < path.n; j += 10) {
    minX = Math.min(minX, path.x[j]); maxX = Math.max(maxX, path.x[j]);
    minZ = Math.min(minZ, path.z[j]); maxZ = Math.max(maxZ, path.z[j]);
  }
  const pad = 1500, sx = maxX - minX + 2 * pad, sz = maxZ - minZ + 2 * pad;
  const grass = noiseTexture([80, 122, 58], 36, true);
  grass.repeat.set(sx / 14, sz / 14);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(sx, sz), new THREE.MeshStandardMaterial({ map: grass, roughness: 1 }));
  ground.rotation.x = -Math.PI / 2;
  ground.position.set((minX + maxX) / 2, -0.03, (minZ + maxZ) / 2);
  ground.receiveShadow = true;
  group.add(ground);

  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const v = new THREE.Vector3();
  const sc = new THREE.Vector3();

  // Roadside delineator posts (help with depth & speed perception)
  const spacing = 25;
  const postCount = Math.ceil(path.n / spacing) * 2;
  const posts = new THREE.InstancedMesh(new THREE.BoxGeometry(0.1, 1.0, 0.1), new THREE.MeshStandardMaterial({ color: 0xf0f0f0 }), postCount);
  const reflectors = new THREE.InstancedMesh(new THREE.BoxGeometry(0.075, 0.16, 0.075),
    new THREE.MeshStandardMaterial({ color: 0xffd9a0, emissive: 0xffc070, emissiveIntensity: emissive * 12 }), postCount);
  let c = 0;
  for (let j = 0; j < path.n; j += spacing) {
    for (const lat of [pav[0] - 0.6, pav[1] + 0.6]) {
      const [px, pz] = offsetPoint(path, j, lat);
      m4.makeTranslation(px, 0.5, pz);
      posts.setMatrixAt(c, m4);
      m4.makeTranslation(px, 0.86, pz);
      reflectors.setMatrixAt(c++, m4);
    }
  }
  posts.count = reflectors.count = c;
  posts.castShadow = true;
  group.add(posts, reflectors);

  // Trees
  const trunkGeo = new THREE.CylinderGeometry(0.15, 0.22, 2.4, 6); trunkGeo.translate(0, 1.2, 0);
  const crownGeo = new THREE.ConeGeometry(1.7, 5, 7); crownGeo.translate(0, 4.6, 0);
  const N = Math.floor(path.n / 5);
  const trunks = new THREE.InstancedMesh(trunkGeo, new THREE.MeshStandardMaterial({ color: 0x5b4030 }), N);
  const crowns = new THREE.InstancedMesh(crownGeo, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 }), N);
  const col = new THREE.Color();
  c = 0;
  for (let tries = 0; tries < N * 3 && c < N; tries++) {
    const j = Math.floor(rng() * path.n);
    const lat = rng() < 0.5 ? pav[0] - (4 + rng() * 50) : pav[1] + (4 + rng() * 50);
    const [px, pz] = offsetPoint(path, j, lat);
    // Reject trees that would land on another part of the road.
    let ok = true;
    for (let t = Math.max(0, j - 200); t < Math.min(path.n, j + 200); t += 2) {
      const dx = path.x[t] - px, dz = path.z[t] - pz;
      if (dx * dx + dz * dz < (Math.abs(lat) - 0.5) ** 2) { ok = false; break; }
    }
    if (!ok) continue;
    const s0 = 0.7 + rng() * 0.9;
    q.setFromAxisAngle(v.set(0, 1, 0), rng() * Math.PI * 2);
    m4.compose(v.set(px, 0, pz), q, sc.set(s0, s0 * (0.8 + rng() * 0.5), s0));
    trunks.setMatrixAt(c, m4);
    crowns.setMatrixAt(c, m4);
    crowns.setColorAt(c, col.setHSL(0.26 + rng() * 0.08, 0.45 + rng() * 0.2, 0.2 + rng() * 0.12));
    c++;
  }
  trunks.count = crowns.count = c;
  trunks.castShadow = crowns.castShadow = true;
  group.add(trunks, crowns);

  // Finish line + banner
  const iEnd = Math.min(path.n - 4, Math.round(courseEnd / path.ds));
  const checker = canvasTexture(64, 64, (g) => {
    g.fillStyle = '#fff'; g.fillRect(0, 0, 64, 64);
    g.fillStyle = '#111'; g.fillRect(0, 0, 32, 32); g.fillRect(32, 32, 32, 32);
  });
  checker.repeat.set(pavW, 1);
  group.add(new THREE.Mesh(
    ribbonGeometry(path, pav[0], pav[1], 0.014, (i) => i >= iEnd && i < iEnd + 2, 1),
    new THREE.MeshStandardMaterial({ map: checker, roughness: 0.8 }),
  ));
  const banner = new THREE.Group();
  banner.position.set(path.x[iEnd], 0, path.z[iEnd]);
  banner.rotation.y = -path.th[iEnd];
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x888888 });
  for (const lx of [pav[0] - 0.8, pav[1] + 0.8]) {
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 5.4, 8), poleMat);
    pole.position.set(lx, 2.7, 0);
    banner.add(pole);
  }
  const bw = pavW + 1.6;
  const textTex = canvasTexture(1024, 128, (g, w, h) => {
    g.fillStyle = '#1b5e20'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#fff'; g.font = 'bold 84px system-ui, sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('FINISH', w / 2, h / 2 + 4);
  });
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(bw, 1.1), new THREE.MeshBasicMaterial({ map: textTex, side: THREE.DoubleSide }));
  sign.position.set((pav[0] + pav[1]) / 2, 4.8, 0);
  banner.add(sign);
  group.add(banner);

  return { group, guide };
}
