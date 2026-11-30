import * as THREE from 'three';
import { ROAD_TYPES, buildPath, buildWorld, nearestIndex, laneFrame, samplePath, resolveMarkings, mulberry32 } from './road.js';
import { CARS, STEER_RATIO, HOOD_TAPER, buildCockpit, hoodSightDistance, makeTrafficCar } from './car.js';
import { drawLaneMeter, drawReference, ZONE_COLORS } from './hud.js';

const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// ---------- Settings ----------
const DEFAULTS = {
  side: 'right', road: 'twoLane', car: 'sedan', feedback: 'coach', steering: 'keyboard',
  units: 'mph', traffic: 'on', wind: 'off', length: '3000', fov: '55',
};
const STORE_KEY = 'laneTrainer.settings.v1';
let settings = (() => {
  try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(STORE_KEY) || '{}') }; }
  catch { return { ...DEFAULTS }; }
})();
for (const el of document.querySelectorAll('[data-setting]')) {
  el.value = settings[el.dataset.setting];
  el.addEventListener('change', () => {
    settings[el.dataset.setting] = el.value;
    localStorage.setItem(STORE_KEY, JSON.stringify(settings));
  });
}

const START_S = 30;
const GREEN_ZONE = 0.25; // meters either side of lane center counts as "centered"
const SKY = 0xaecde8;

// ---------- Renderer ----------
const renderer = new THREE.WebGLRenderer({ canvas: $('gl'), antialias: true, logarithmicDepthBuffer: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
const overlay = $('overlay');
const octx = overlay.getContext('2d');
let vw = innerWidth, vh = innerHeight, dpr = 1;
function resize() {
  vw = innerWidth; vh = innerHeight; dpr = Math.min(devicePixelRatio, 2);
  renderer.setSize(vw, vh);
  overlay.width = vw * dpr; overlay.height = vh * dpr;
  overlay.style.width = vw + 'px'; overlay.style.height = vh + 'px';
  if (camera) { camera.aspect = vw / vh; camera.updateProjectionMatrix(); }
}
addEventListener('resize', resize);

// ---------- Game state ----------
let scene = null, camera = null, world = null, cockpit = null, path = null;
let roadCfg, carCfg, side, courseLen, lines;
let mode = 'menu'; // menu | driving | paused | reference | finished
let targetSpeed = 35; // in display units
let showMeter = true, showGuide = true;
let simTime = 0, revealUntil = -1, shake = 0;
let refSaved = null;
let traffic = [];
let stats = null;
const car = { x: 0, z: 0, th: 0, v: 0, wheelDeg: 0, idx: 0, s: 0, e: 0, headErr: 0 };
const input = { left: false, right: false, holdT: 0, mouseN: 0, padX: null, padPrev: [] };

const toMS = (u) => u / (settings.units === 'mph' ? 2.23694 : 3.6);
const fromMS = (v) => v * (settings.units === 'mph' ? 2.23694 : 3.6);
const fmtLen = (m) => (settings.units === 'mph' ? `${Math.round(Math.abs(m) * 39.37)} in` : `${Math.round(Math.abs(m) * 100)} cm`);
const lr = (e) => (e < 0 ? 'left' : 'right');

function isTouching(e, hysteresis = 0) {
  return Math.abs(e) + carCfg.width / 2 > roadCfg.laneW / 2 - 0.075 - hysteresis;
}
function zoneOf(e) {
  if (Math.abs(e) <= GREEN_ZONE) return 'green';
  return isTouching(e) ? 'red' : 'yellow';
}
/** Describe which way an offset points in plain words, e.g. "left (toward the center line)". */
function towardWords(e) {
  if (!roadCfg.oncoming) return lr(e);
  const towardCenter = Math.sign(e) === -side;
  return `${lr(e)} (toward the ${towardCenter ? 'center line' : 'road edge'})`;
}

function disposeScene() {
  if (!scene) return;
  scene.traverse((o) => {
    o.geometry?.dispose();
    for (const m of [].concat(o.material || [])) { m.map?.dispose(); m.dispose(); }
  });
  scene = null;
}

function newDrive() {
  disposeScene();
  side = settings.side === 'right' ? 1 : -1;
  roadCfg = ROAD_TYPES[settings.road];
  carCfg = CARS[settings.car];
  courseLen = Number(settings.length);
  lines = resolveMarkings(roadCfg, side);
  const rng = mulberry32((Math.random() * 2 ** 32) >>> 0);
  path = buildPath(courseLen + 800, rng, roadCfg.minR);

  scene = new THREE.Scene();
  scene.background = new THREE.Color(SKY);
  scene.fog = new THREE.Fog(SKY, 140, 900);
  scene.add(new THREE.HemisphereLight(0xe4f1ff, 0x4d6b3c, 1.6));
  const sun = new THREE.DirectionalLight(0xfff4e0, 2.2);
  sun.position.set(80, 200, 40);
  scene.add(sun);

  world = buildWorld(path, roadCfg, side, rng, { courseEnd: START_S + courseLen });
  scene.add(world.group);

  camera = new THREE.PerspectiveCamera(Number(settings.fov), vw / vh, 0.05, 1400);
  cockpit = buildCockpit(carCfg, side, camera);
  scene.add(cockpit.group);

  const i0 = START_S / path.ds;
  Object.assign(car, { x: path.x[i0], z: path.z[i0], th: path.th[i0], wheelDeg: 0, idx: i0 });
  targetSpeed = roadCfg.speed[settings.units === 'mph' ? 'mph' : 'kmh'];
  car.v = toMS(targetSpeed);

  traffic = [];
  if (settings.traffic === 'on') {
    const colors = [0xd8d8d8, 0x222222, 0x8a1c1c, 0x1f4e79, 0xc9b27c, 0x2e6b3f, 0x6d6d6d];
    for (const lane of roadCfg.traffic) {
      const count = lane.dir < 0 ? 5 : 3;
      for (let k = 0; k < count; k++) {
        const t = {
          s: START_S + 120 + k * (lane.dir < 0 ? 110 : 150) + rng() * 40,
          lat: lane.off * side, dir: lane.dir,
          speed: toMS(targetSpeed) * (lane.dir < 0 ? 0.9 + rng() * 0.2 : 0.82 + rng() * 0.1),
          mesh: makeTrafficCar(colors[Math.floor(rng() * colors.length)]),
        };
        scene.add(t.mesh);
        traffic.push(t);
      }
    }
  }

  stats = {
    dist: 0, time: 0, green: 0, yellow: 0, red: 0, sumAbs: 0, sumE: 0,
    cat: { straight: { d: 0, sum: 0 }, left: { d: 0, sum: 0 }, right: { d: 0, sum: 0 } },
    touches: 0, offLane: 0, collisions: 0, checks: [], touching: false,
  };
  showMeter = settings.feedback !== 'blind';
  showGuide = settings.feedback === 'coach';
  world.guide.visible = showGuide;
  simTime = 0; revealUntil = -1;
  resize();
  updateLane();
  setPanel(null);
  $('hud').hidden = false;
  $('keys').textContent = (settings.steering === 'mouse' ? 'Mouse ← → steer' : settings.steering === 'gamepad' ? 'Left stick steer' : '← → / A D steer')
    + ' · ↑ ↓ speed · Space "am I centered?" · R what centered looks like · H meter · G guide · P pause';
  mode = 'driving';
  if (settings.feedback === 'blind') toast('Blind mode: no meter. Press Space whenever you think you are centered.', 'info', 4000);
}

// ---------- Simulation ----------
function updateSteering(h) {
  let m = settings.steering;
  if (m === 'gamepad' && input.padX === null) m = 'keyboard';
  if (m === 'keyboard') {
    const dir = (input.right ? 1 : 0) - (input.left ? 1 : 0);
    if (dir !== 0) {
      input.holdT += h;
      const rate = 50 + 170 * Math.min(1, input.holdT / 0.7); // gentle taps, faster when held
      const back = Math.sign(car.wheelDeg) === -dir ? 1.6 : 1;
      car.wheelDeg += dir * rate * back * h;
    } else {
      input.holdT = 0;
      car.wheelDeg *= Math.exp(-1.4 * h); // wheel self-centers when released
    }
  } else {
    const n = m === 'mouse' ? input.mouseN : input.padX;
    const target = Math.sign(n) * Math.abs(n) ** 1.6 * 200;
    const step = 720 * h;
    car.wheelDeg += clamp(target - car.wheelDeg, -step, step);
  }
  car.wheelDeg = clamp(car.wheelDeg, -360, 360);
}

function disturbance(t) {
  // Road crown (gentle push toward the road edge) + slowly varying crosswind.
  return side * 0.003 + 0.01 * Math.sin(0.31 * t) * Math.sin(0.13 * t + 1.7) + 0.004 * Math.sin(1.1 * t + 0.4);
}

function stepCar(h) {
  const delta = THREE.MathUtils.degToRad(car.wheelDeg / STEER_RATIO);
  let yaw = (car.v / carCfg.wheelbase) * Math.tan(delta);
  if (settings.wind === 'on') yaw += disturbance(simTime) * Math.min(1, car.v / 10);
  car.th += yaw * h;
  car.x += Math.sin(car.th) * car.v * h;
  car.z -= Math.cos(car.th) * car.v * h;
  const tv = toMS(targetSpeed);
  car.v = car.v < tv ? Math.min(tv, car.v + 2.2 * h) : Math.max(tv, car.v - 4.5 * h);
  simTime += h;
}

function updateLane() {
  car.idx = nearestIndex(path, car.x, car.z, car.idx);
  const f = laneFrame(path, car.idx, car.x, car.z);
  car.s = f.s;
  car.e = f.lat;
  car.headErr = Math.atan2(Math.sin(car.th - path.th[car.idx]), Math.cos(car.th - path.th[car.idx]));
}

function resetToLane(msg) {
  const i = car.idx;
  Object.assign(car, { x: path.x[i], z: path.z[i], th: path.th[i], wheelDeg: 0 });
  updateLane();
  toast(msg, 'bad', 2600);
}

function updateTraffic(dt) {
  for (const t of traffic) {
    t.s += t.dir * t.speed * dt;
    const rel = t.s - car.s;
    if (rel < -70 || rel > 650) {
      let s = car.s + 260 + Math.random() * 280;
      for (const o of traffic) if (o !== t && o.lat === t.lat && Math.abs(o.s - s) < 45) s += 60;
      t.s = s;
    }
    const p = samplePath(path, t.s);
    t.mesh.position.set(p.x + Math.cos(p.th) * t.lat, 0, p.z + Math.sin(p.th) * t.lat);
    t.mesh.rotation.y = -(p.th + (t.dir < 0 ? Math.PI : 0));
    if (Math.abs(t.s - car.s) < carCfg.length / 2 + 2.2 && Math.abs(t.lat - car.e) < carCfg.width / 2 + 0.9) {
      stats.collisions++;
      t.s = car.s + 320;
      resetToLane('Collision! Stay in your own lane — reset to the lane center.');
    }
  }
}

function updateStats(dt) {
  const d = car.v * dt;
  if (d <= 0) return;
  stats.dist += d;
  stats.time += dt;
  stats[zoneOf(car.e)] += d;
  stats.sumAbs += Math.abs(car.e) * d;
  stats.sumE += car.e * d;
  const k = path.k[car.idx];
  const c = k > 1 / 1500 ? 'right' : k < -1 / 1500 ? 'left' : 'straight';
  stats.cat[c].d += d;
  stats.cat[c].sum += car.e * d;
}

function checkEvents() {
  const touching = stats.touching ? isTouching(car.e, 0.05) : isTouching(car.e);
  if (touching && !stats.touching) {
    stats.touches++;
    toast(`Touching the ${lr(car.e)} line`, 'bad', 1400);
  }
  stats.touching = touching;
  if (Math.abs(car.e) > roadCfg.laneW * 1.05 + 0.3) {
    stats.offLane++;
    resetToLane('You left your lane — reset to the lane center.');
  }
  if (car.s >= START_S + courseLen) finish();
}

function checkCentered() {
  if (mode !== 'driving') return;
  stats.checks.push(car.e);
  revealUntil = simTime + 2.5;
  const a = Math.abs(car.e);
  const z = zoneOf(car.e);
  const msg = a < 0.08 ? 'Dead center! 🎯' : `${fmtLen(a)} ${towardWords(car.e)} of center`;
  toast(msg, z === 'green' ? 'good' : z === 'yellow' ? 'warn' : 'bad', 2500);
}

// ---------- Reference view ----------
function hoodFractions() {
  const c = carCfg, W = roadCfg.laneW, ex = cockpit.eyeX;
  const dH = hoodSightDistance(c), dc = c.eyeZ - c.frontZ;
  const hw = (c.width / 2) * (1 - HOOD_TAPER) - 0.02;
  const uL = (-hw - ex) / dc, uR = (hw - ex) / dc;
  const frac = (x) => ((x - ex) / dH - uL) / (uR - uL);
  return { left: frac(-W / 2), right: frac(W / 2), center: frac(0), you: frac(ex), dH };
}

function enterReference() {
  if (mode !== 'driving') return;
  refSaved = { ...car };
  const i = car.idx;
  Object.assign(car, { x: path.x[i], z: path.z[i], th: path.th[i], wheelDeg: 0 });
  updateLane();
  mode = 'reference';
  const f = hoodFractions();
  const seat = fmtLen(carCfg.seatX);
  const seatSide = side === 1 ? 'left' : 'right';
  const other = side === 1 ? 'right' : 'left';
  const pct = (x) => `${Math.round(clamp(x, -0.2, 1.2) * 100)}%`;
  $('refText').innerHTML = `
    <p>You sit about <b>${seat} ${seatSide}</b> of your car's center. So when the <b>car</b> is centered,
    the middle of the lane is <b>not</b> straight in front of your eyes &mdash; up close it sits a little to your ${other}.
    Far down the road the gap shrinks, which is why instructors say <i>"look far ahead."</i></p>
    <p>If you put <i>yourself</i> in the middle of the lane, the car ends up about <b>${seat}</b> too far ${other}.</p>
    <p><b>Your reference points</b> (where things meet the front edge of the hood, measured from the hood's left corner):</p>`;
  const marks = [
    { f: f.left, cls: 'm-line', label: 'Left line' },
    { f: f.you, cls: 'm-you', label: 'Straight ahead of you' },
    { f: f.center, cls: 'm-center', label: 'Lane center' },
    { f: f.right, cls: 'm-line', label: 'Right line' },
  ];
  $('hoodBar').innerHTML = '<div class="hood"></div>' + marks.map((m, k) =>
    `<div class="mark ${m.cls} ${k % 2 ? 'low' : ''}" style="left:${clamp(m.f, -0.08, 1.08) * 100}%"><span>${m.label}<br><b>${pct(m.f)}</b></span></div>`).join('');
  $('refPanel').classList.toggle('left', side === -1);
  setPanel('refPanel');
}

function exitReference() {
  Object.assign(car, refSaved);
  updateLane();
  mode = 'driving';
  setPanel(null);
}

function toScreen(v) {
  const p = v.clone().project(camera);
  if (p.z > 1 || p.z < -1 || Math.abs(p.x) > 1.5 || Math.abs(p.y) > 1.5) return null;
  return [((p.x + 1) / 2) * vw, ((1 - p.y) / 2) * vh];
}

function referenceAnnotations() {
  scene.updateMatrixWorld();
  const W = roadCfg.laneW;
  const ahead = hoodSightDistance(carCfg) - carCfg.eyeZ + 0.4; // from car center
  const P = (d, lat) => {
    const p = samplePath(path, car.s + d);
    return toScreen(new THREE.Vector3(p.x + Math.cos(p.th) * lat, 0.02, p.z + Math.sin(p.th) * lat));
  };
  const L = (x, d) => toScreen(cockpit.group.localToWorld(new THREE.Vector3(x, 0.02, -d)));
  const lane = [], carLine = [], eye = [];
  for (let d = ahead; d <= ahead + 80; d += 2) {
    lane.push(P(d, 0));
    carLine.push(L(0, d));
    eye.push(L(cockpit.eyeX, d));
  }
  const drv = cockpit.eyeX < 0 ? -1 : 1; // driver's side (world-right sign)
  const lineLabel = (lat) => (Math.sign(lat) === drv ? { dx: drv * 150, dy: 70 } : { dx: -drv * 60, dy: 110 });
  return {
    lines: [
      { pts: lane, color: ZONE_COLORS.green, width: 5 },
      { pts: carLine, color: '#ffffff', width: 2, dash: [8, 8] },
      { pts: eye, color: '#ff9f43', width: 3, dash: [4, 6] },
    ],
    labels: [
      { at: P(ahead, -W / 2), text: 'Left lane line', color: '#ffd166', ...lineLabel(-1) },
      { at: P(ahead, W / 2), text: 'Right lane line', color: '#ffd166', ...lineLabel(1) },
      { at: P(ahead + 4, 0), text: 'Lane center (car center goes here)', color: ZONE_COLORS.green, dx: drv * 60, dy: 150 },
      { at: L(cockpit.eyeX, ahead + 30), text: 'Straight ahead of your eyes', color: '#ff9f43', dx: drv * 200, dy: -90 },
    ],
  };
}

// ---------- Finish & summary ----------
function finish() {
  mode = 'finished';
  const st = stats, d = Math.max(1, st.dist);
  const pct = (v) => Math.round((100 * v) / d);
  const bias = st.sumE / d;
  const catMean = (c) => (st.cat[c].d > 60 ? st.cat[c].sum / st.cat[c].d : null);
  const tips = [];
  const passengerSide = -Math.sign(cockpit.eyeX); // world-right sign of the passenger side

  if (Math.abs(bias) < 0.08) {
    tips.push(`<b>No consistent drift.</b> On average you were within ${fmtLen(bias)} of center — your sense of "middle" is well calibrated.`);
  } else if (Math.sign(bias) === passengerSide) {
    tips.push(`<b>You drift ${fmtLen(bias)} ${towardWords(bias)}</b> — toward the passenger side. This is the classic seat-offset mistake: centering <i>yourself</i> in the lane pushes the car over. Let the lane center appear slightly to your ${lr(passengerSide)}. Press <kbd>R</kbd> while driving to see your hood reference points.`);
  } else {
    tips.push(`<b>You drift ${fmtLen(bias)} ${towardWords(bias)}</b> — toward the driver's side. This often comes from watching the line closest to you, or lining the middle of the hood up with the lane up close. Look further down the road and press <kbd>R</kbd> to see where the lines should meet your hood.`);
  }
  const r = catMean('right'), l = catMean('left');
  if (r !== null && Math.abs(r) > 0.15) tips.push(`On <b>right-hand curves</b> you ${r > 0 ? 'cut toward the inside' : 'ran wide toward the outside'} by about ${fmtLen(r)}. ${r > 0 ? 'Turn in a bit later and hold a steady wheel.' : 'Start turning a little earlier and look through the curve.'}`);
  if (l !== null && Math.abs(l) > 0.15) tips.push(`On <b>left-hand curves</b> you ${l < 0 ? 'cut toward the inside' : 'ran wide toward the outside'} by about ${fmtLen(l)}. ${l < 0 ? 'Turn in a bit later and hold a steady wheel.' : 'Start turning a little earlier and look through the curve.'}`);
  if (st.touches > 0) tips.push(`You touched a lane line <b>${st.touches}×</b>. Make small, early corrections and keep your eyes 3–4 seconds ahead instead of right over the hood.`);
  if (st.checks.length) {
    const avg = st.checks.reduce((a, b) => a + Math.abs(b), 0) / st.checks.length;
    tips.push(`Your ${st.checks.length} "am I centered?" checks were off by <b>${fmtLen(avg)}</b> on average.`);
  }
  if (settings.feedback !== 'blind' && pct(st.green) >= 70) tips.push('Nice! Try <b>Blind mode</b> next to see if your sense of center holds without the meter.');

  const cell = (label, value) => `<div class="stat"><div class="v">${value}</div><div class="l">${label}</div></div>`;
  $('summaryBody').innerHTML = `
    <div class="stats">
      ${cell('time centered', pct(st.green) + '%')}
      ${cell('average offset', fmtLen(st.sumAbs / d))}
      ${cell('line touches', st.touches)}
      ${cell('lane exits / collisions', `${st.offLane} / ${st.collisions}`)}
    </div>
    <div class="zonebar">
      <div style="width:${pct(st.green)}%;background:${ZONE_COLORS.green}"></div>
      <div style="width:${pct(st.yellow)}%;background:${ZONE_COLORS.yellow}"></div>
      <div style="width:${pct(st.red)}%;background:${ZONE_COLORS.red}"></div>
    </div>
    <p class="small">Green = within ${fmtLen(GREEN_ZONE)} of center · Yellow = in lane · Red = on a line</p>
    <h3>Coaching</h3><ul>${tips.map((t) => `<li>${t}</li>`).join('')}</ul>`;
  setPanel('summary');
}

// ---------- UI helpers ----------
function setPanel(id) {
  for (const p of ['menu', 'pause', 'summary', 'refPanel']) $(p).hidden = p !== id;
}
let toastTimer = 0;
function toast(msg, cls = 'info', ms = 1800) {
  const t = $('toast');
  t.textContent = msg;
  t.className = 'show ' + cls;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.className = ''), ms);
}
function togglePause() {
  if (mode === 'driving') { mode = 'paused'; setPanel('pause'); }
  else if (mode === 'paused') { mode = 'driving'; setPanel(null); }
}
function toMenu() {
  mode = 'menu';
  $('hud').hidden = true;
  setPanel('menu');
}
function changeSpeed(dir) {
  if (mode !== 'driving') return;
  const step = 5, max = settings.units === 'mph' ? 75 : 120;
  targetSpeed = clamp(targetSpeed + dir * step, 0, max);
}

$('startBtn').onclick = newDrive;
$('againBtn').onclick = newDrive;
$('restartBtn').onclick = newDrive;
$('resumeBtn').onclick = togglePause;
$('menuBtn').onclick = toMenu;
$('menuBtn2').onclick = toMenu;
$('refBack').onclick = exitReference;

// ---------- Input ----------
addEventListener('keydown', (e) => {
  if (mode === 'menu') return;
  switch (e.code) {
    case 'ArrowLeft': case 'KeyA': input.left = true; break;
    case 'ArrowRight': case 'KeyD': input.right = true; break;
    case 'ArrowUp': case 'KeyW': changeSpeed(1); break;
    case 'ArrowDown': case 'KeyS': changeSpeed(-1); break;
    case 'Space': if (!e.repeat) checkCentered(); break;
    case 'KeyR': if (!e.repeat) (mode === 'reference' ? exitReference() : enterReference()); break;
    case 'KeyH': if (mode === 'driving') { showMeter = !showMeter; toast(showMeter ? 'Lane meter on' : 'Lane meter off'); } break;
    case 'KeyG': if (mode === 'driving') { showGuide = !showGuide; world.guide.visible = showGuide; toast(showGuide ? 'Center guide line on' : 'Center guide line off'); } break;
    case 'Escape': case 'KeyP': if (mode === 'reference') exitReference(); else togglePause(); break;
    default: return;
  }
  e.preventDefault();
});
addEventListener('keyup', (e) => {
  if (e.code === 'ArrowLeft' || e.code === 'KeyA') input.left = false;
  if (e.code === 'ArrowRight' || e.code === 'KeyD') input.right = false;
});
addEventListener('blur', () => { input.left = input.right = false; });
addEventListener('mousemove', (e) => { input.mouseN = clamp((e.clientX - vw / 2) / (vw / 2), -1, 1); });

function pollGamepad() {
  const pad = navigator.getGamepads?.()[0];
  if (!pad) { input.padX = null; return; }
  const x = pad.axes[0] || 0;
  input.padX = Math.abs(x) < 0.04 ? 0 : x;
  const pressed = (i) => pad.buttons[i]?.pressed && !input.padPrev[i];
  if (pressed(0)) checkCentered();                                       // A / Cross
  if (pressed(3)) (mode === 'reference' ? exitReference() : enterReference()); // Y / Triangle
  if (pressed(9)) togglePause();                                         // Start
  if (pressed(12)) changeSpeed(1);                                       // D-pad up
  if (pressed(13)) changeSpeed(-1);                                      // D-pad down
  input.padPrev = pad.buttons.map((b) => b.pressed);
}

// ---------- Main loop ----------
let last = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  pollGamepad();

  if (mode === 'driving') {
    const steps = Math.ceil(dt / (1 / 120));
    for (let k = 0; k < steps; k++) { updateSteering(dt / steps); stepCar(dt / steps); }
    updateLane();
    updateTraffic(dt);
    updateStats(dt);
    checkEvents();
  }

  if (scene) {
    cockpit.group.position.set(car.x, 0, car.z);
    cockpit.group.rotation.y = -car.th;
    cockpit.wheel.rotation.z = -THREE.MathUtils.degToRad(car.wheelDeg);
    // Rumble when your tires are on the paint.
    shake = mode === 'driving' && stats.touching ? 0.006 : 0;
    camera.position.y = carCfg.eyeY + (Math.random() - 0.5) * shake;
    renderer.render(scene, camera);
  }
  drawOverlay();
  updateHud();
}

function drawOverlay() {
  octx.setTransform(dpr, 0, 0, dpr, 0, 0);
  octx.clearRect(0, 0, vw, vh);
  if (!scene || mode === 'menu') return;
  if (mode === 'reference') { drawReference(octx, referenceAnnotations(), vw, vh); return; }
  if (!(showMeter || simTime < revealUntil)) return;
  const z = zoneOf(car.e);
  drawLaneMeter(octx, {
    cx: vw / 2, bottom: vh - 16, e: car.e, headErr: car.headErr, laneW: roadCfg.laneW,
    carW: carCfg.width, carL: carCfg.length, eyeX: cockpit.eyeX, green: GREEN_ZONE,
    lines, s: car.s, zone: z,
    label: Math.abs(car.e) < 0.08 ? 'Centered ✓' : `${fmtLen(car.e)} ${lr(car.e)} of center`,
  });
}

function updateHud() {
  if (!scene || mode === 'menu') return;
  $('speed').textContent = Math.round(fromMS(car.v));
  $('speedUnit').textContent = settings.units === 'mph' ? 'mph' : 'km/h';
  $('target').textContent = `cruise ${targetSpeed}`;
  $('progressBar').style.width = `${clamp((car.s - START_S) / courseLen, 0, 1) * 100}%`;
  if (settings.feedback === 'blind' && !showMeter) {
    $('zonePct').textContent = 'Blind mode';
  } else {
    $('zonePct').innerHTML = `<b>${Math.round((100 * stats.green) / Math.max(1, stats.dist))}%</b> centered`;
  }
  $('touches').textContent = `${stats.touches} line touch${stats.touches === 1 ? '' : 'es'}`;
}

resize();
setPanel('menu');
requestAnimationFrame(frame);

// Dev convenience: index.html?autostart (and &ref to open the reference view)
const qs = new URLSearchParams(location.search);
if (qs.has('autostart')) {
  newDrive();
  if (qs.has('ref')) setTimeout(enterReference, 300);
}
