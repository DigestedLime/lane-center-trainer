// Time of day, weather, sky dome, stars and rain (falling streaks + drops on the windshield).
import * as THREE from 'three';
import { WIPER_REST } from './car.js';

const TIMES = {
  day: {
    top: 0x5d95d6, horizon: 0xdde8f0, fogNear: 140, fogFar: 900,
    hemi: [0xe4f1ff, 0x4d6b3c, 1.1], sun: [0xfff4e0, 2.6], sunPos: [60, 150, 30],
    exposure: 1.0, headlights: false, stars: false, env: 0.5, emissive: 0, shadows: true,
  },
  dusk: {
    top: 0x2b3d6b, horizon: 0xf0a46a, fogNear: 100, fogFar: 650,
    hemi: [0x9fa8d8, 0x3a3a2a, 0.45], sun: [0xffa860, 1.3], sunPos: [200, 28, -150],
    exposure: 1.05, headlights: true, stars: false, env: 0.2, emissive: 0.04, shadows: true,
  },
  night: {
    top: 0x02040c, horizon: 0x0a1120, fogNear: 25, fogFar: 320,
    hemi: [0x3a4a70, 0x0a0c10, 0.1], sun: [0x9fb4ff, 0.1], sunPos: [-60, 120, 40],
    exposure: 1.2, headlights: true, stars: true, env: 0.02, emissive: 0.07, shadows: false,
  },
};

export function lookFor(time, weather) {
  const t = TIMES[time] || TIMES.day;
  const l = { ...t, top: new THREE.Color(t.top), horizon: new THREE.Color(t.horizon), wet: false };
  if (weather === 'rain') {
    const grey = new THREE.Color(time === 'night' ? 0x0c0f14 : 0x7c848e);
    l.top.lerp(grey, 0.75);
    l.horizon.lerp(grey, 0.65);
    l.fogNear *= 0.35; l.fogFar *= 0.45;
    l.sun = [l.sun[0], l.sun[1] * 0.35];
    l.hemi = [l.hemi[0], l.hemi[1], l.hemi[2] * 0.6];
    l.exposure *= 0.85;
    l.env *= 0.35;
    l.shadows = false; l.stars = false; l.wet = true;
    l.headlights = l.headlights || time !== 'day';
  }
  return l;
}

export function makeSky(look) {
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false,
    uniforms: { top: { value: look.top }, horizon: { value: look.horizon } },
    vertexShader: 'varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `uniform vec3 top; uniform vec3 horizon; varying vec3 vP;
      void main(){ float h = clamp(normalize(vP).y, 0.0, 1.0);
        gl_FragColor = vec4(mix(horizon, top, pow(h, 0.55)), 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(1200, 32, 16), mat);
  sky.renderOrder = -1;
  sky.frustumCulled = false;
  return sky;
}

export function makeStars() {
  const N = 1800, pos = new Float32Array(N * 3);
  for (let i = 0; i < N; i++) {
    const u = Math.random() * Math.PI * 2, y = 0.04 + Math.random() * 0.96, r = Math.sqrt(1 - y * y);
    pos.set([Math.cos(u) * r * 1100, y * 1100, Math.sin(u) * r * 1100], i * 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const pts = new THREE.Points(g, new THREE.PointsMaterial({ color: 0xffffff, size: 1.6, sizeAttenuation: false, fog: false, transparent: true, opacity: 0.85, depthWrite: false }));
  pts.frustumCulled = false;
  return pts;
}

export class Rain {
  constructor(cockpit, c) {
    this.w = cockpit.wipers;
    this.c = c;
    // Drops on the windshield, in the wiper plane's local coordinates.
    const N = (this.N = 500);
    this.drops = new THREE.InstancedMesh(
      new THREE.CircleGeometry(1, 10),
      new THREE.MeshStandardMaterial({ color: 0xeef4fa, emissive: 0x8090a0, emissiveIntensity: 0.25, transparent: true, opacity: 0.55, roughness: 0.05, metalness: 0.2, depthWrite: false }),
      N,
    );
    this.drops.position.z = -0.006;
    this.drops.frustumCulled = false;
    this.w.group.add(this.drops);
    this.d = Array.from({ length: N }, () => ({ x: 0, y: -10, r: 0 }));
    this.next = 0;
    this.acc = 0;
    // Falling streaks, in car-local coordinates.
    const S = (this.S = 1500);
    this.p = new Float32Array(S * 3);
    for (let k = 0; k < S; k++) this.respawn(k, true);
    this.seg = new Float32Array(S * 6);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.seg, 3));
    this.lines = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: 0xd0dae4, transparent: true, opacity: 0.5 }));
    this.lines.frustumCulled = false;
    cockpit.group.add(this.lines);
    this.m4 = new THREE.Matrix4();
    this.q = new THREE.Quaternion();
    this.v3 = new THREE.Vector3();
    this.s3 = new THREE.Vector3();
  }

  respawn(k, anyHeight) {
    this.p[k * 3] = (Math.random() * 2 - 1) * 22;
    this.p[k * 3 + 1] = anyHeight ? Math.random() * 14 : 14;
    this.p[k * 3 + 2] = -45 + Math.random() * 50;
  }

  update(dt, v) {
    const w = this.w;
    // New drops land on the glass.
    this.acc += dt * (22 + v * 2.2);
    while (this.acc > 1) {
      this.acc--;
      const d = this.d[this.next];
      this.next = (this.next + 1) % this.N;
      d.x = (Math.random() * 2 - 1) * w.halfW;
      d.y = Math.random() * w.glassLen;
      d.r = 0.005 + Math.random() ** 2 * 0.012;
    }
    // Wiper blades clear what they sweep over.
    for (const a of w.arms) {
      const a0 = Math.min(a.prev, a.angle) - 0.02, a1 = Math.max(a.prev, a.angle) + 0.02;
      if (a1 - a0 < 0.041 && a.angle <= WIPER_REST + 0.001) continue;
      for (const d of this.d) {
        if (d.y < -1) continue;
        const dx = (d.x - a.x) * w.sgn, dy = d.y - a.y, r = Math.hypot(dx, dy);
        if (r < a.len * 0.25 || r > a.len) continue;
        const ang = Math.atan2(dy, dx);
        if (ang >= a0 && ang <= a1) d.y = -10;
      }
    }
    // Big drops run down; at speed the airflow pushes them up.
    for (let i = 0; i < this.N; i++) {
      const d = this.d[i];
      if (d.y < -1) {
        this.m4.makeScale(0, 0, 0);
      } else {
        if (d.r > 0.011) d.y -= dt * 0.03;
        if (v > 14) d.y += dt * (v - 14) * 0.003;
        if (d.y > w.glassLen) d.y = -10;
        this.m4.compose(this.v3.set(d.x, d.y, 0), this.q, this.s3.set(d.r, d.r * 1.15, 1));
      }
      this.drops.setMatrixAt(i, this.m4);
    }
    this.drops.instanceMatrix.needsUpdate = true;

    // Streaks: fall at ~9 m/s and stream toward the car as it drives forward.
    const c = this.c, hw = c.width / 2 + 0.15, roofY = c.eyeY + 0.3;
    const len = 0.8 / Math.hypot(9, v);
    for (let k = 0; k < this.S; k++) {
      const i = k * 3;
      this.p[i + 1] -= 9 * dt;
      this.p[i + 2] += v * dt;
      if (this.p[i + 1] < 0) this.respawn(k, false);
      else if (this.p[i + 2] > 6) { this.respawn(k, true); this.p[i + 2] = -45 + Math.random() * 5; }
      const x = this.p[i], y = this.p[i + 1], z = this.p[i + 2];
      const inside = Math.abs(x) < hw && z > c.hoodRearZ - 0.2 && z < c.length / 2 && y < roofY;
      const o = k * 6;
      if (inside) { this.seg.fill(-50, o, o + 6); continue; }
      this.seg[o] = x; this.seg[o + 1] = y; this.seg[o + 2] = z;
      this.seg[o + 3] = x; this.seg[o + 4] = y + 9 * len; this.seg[o + 5] = z - v * len;
    }
    this.lines.geometry.attributes.position.needsUpdate = true;
  }
}
