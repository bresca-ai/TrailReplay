// eslint-disable-next-line @typescript-eslint/ban-ts-comment -- Procedural model in the same pen-and-ink style as the other markers.
// @ts-nocheck
/* eslint-disable */
// Snow sports markers: alpine ski, snowboard, ski mountaineering (race / alpinist), freeride touring and splitboard.
// One shared rig; every variant differs only in clothing, gear and pose, so the cast stays consistent.
import * as THREE from 'three';

function buildModel(canvas: HTMLCanvasElement | null, variant: string) {
const INK = 0x1B2A20, ORANGE = 0xC1652F, PAPER = 0xffffff, CREAM = 0xF8F6F0, CANVAS = 0xF8F6F0;
const BOIL = { value: 0 };   // changes ~8 times a second: makes every line "re-drawn"

/* ---------- pen-and-ink materials ---------- */
// fill: flat colour, pen hatching where it turns away from the light, slightly wobbly strokes
const fill = (color, hatch = 0.85) => new THREE.ShaderMaterial({
  uniforms: { col: { value: new THREE.Color(color) }, ink: { value: new THREE.Color(INK) }, boil: BOIL, hatch: { value: hatch } },
  vertexShader: `varying vec3 vN; varying vec3 vP;
    void main(){ vN = normalize(normalMatrix * normal); vec4 mv = modelViewMatrix * vec4(position,1.0); vP = mv.xyz; gl_Position = projectionMatrix * mv; }`,
  fragmentShader: `uniform vec3 col; uniform vec3 ink; uniform float boil; uniform float hatch; varying vec3 vN; varying vec3 vP;
    void main(){
      vec3 L = normalize(vec3(-0.45, 0.75, 0.55));
      float d = dot(normalize(vN), L);
      vec2 f = gl_FragCoord.xy;
      float wob = sin(f.y * 0.09 + boil * 2.3) * 1.6 + sin(f.x * 0.05 + boil) * 1.2;
      float s1 = abs(fract((f.x + f.y + wob) / 7.0) - 0.5);
      float s2 = abs(fract((f.x - f.y - wob) / 7.0) - 0.5);
      float a = 0.0;
      if (d < -0.02) a = max(a, smoothstep(0.17, 0.08, s1));
      if (d < -0.38) a = max(a, smoothstep(0.17, 0.08, s2));
      // a few loose strokes break up the edge of the shadow like a pen would
      float edge = smoothstep(0.12, 0.05, s1) * step(0.05, d) * step(d, 0.14) * step(0.5, fract(sin(floor((f.x+f.y)/7.0)*12.9898 + boil)*43758.5));
      a = max(a, edge);
      gl_FragColor = vec4(mix(col, ink, a * hatch), 1.0);
      #include <colorspace_fragment>
    }`
});
// outline: inverted hull, thickness varies along the stroke and "boils"
const outline = (w) => new THREE.ShaderMaterial({
  uniforms: { w: { value: w }, c: { value: new THREE.Color(INK) }, boil: BOIL }, side: THREE.BackSide,
  vertexShader: `uniform float w; uniform float boil;
    float h(vec3 p){ return fract(sin(dot(p, vec3(12.9898,78.233,37.719)) + boil * 1.7) * 43758.5453); }
    void main(){
      vec3 q = floor(position * 9.0);
      float n = mix(h(q), h(q + 1.0), 0.5);
      float k = 0.72 + 0.6 * n;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position + normal * w * k, 1.0);
    }`,
  fragmentShader: `uniform vec3 c; void main(){ gl_FragColor = vec4(c,1.0);
      #include <colorspace_fragment>
    }`
});
const M = { paper: fill(PAPER, 0), orange: fill(ORANGE, 0), ink: fill(INK, 0), green: fill(0x2E4A36, 0), cream: fill(CREAM, 0) };
const OUT = outline(0.05), OUT_T = outline(0.032);
const isLine = (m) => m === OUT || m === OUT_T;
function part(geo, mat, out = OUT) { const g = new THREE.Group(); const m = new THREE.Mesh(geo, mat); m.castShadow = true; g.add(m); if (out) g.add(new THREE.Mesh(geo, out)); return g; }
function bone(len, r, mat = M.paper, out = OUT) { const geo = new THREE.CapsuleGeometry(r, len, 6, 16); geo.translate(0, -len / 2, 0); return part(geo, mat, out); }
const taper = (len, r0, r1, mat, out = OUT, y0 = 0) => { const g = new THREE.CylinderGeometry(r0, r1, len, 20, 1, false); g.translate(0, y0 - len / 2, 0); return part(g, mat, out); };
/* ---------- small helpers ---------- */
const V = (x, y, z = 0) => new THREE.Vector3(x, y, z);
function seg(a, b, r, mat, out = OUT) {
  const d = b.clone().sub(a), len = d.length();
  const p = part(new THREE.CapsuleGeometry(r, len, 6, 14), mat, out); p.position.copy(a).addScaledVector(d, 0.5);
  p.quaternion.setFromUnitVectors(V(0, 1, 0), d.normalize()); return p;
}
const LENS = new THREE.MeshBasicMaterial({ color: 0xDCE8EC });
// GPS watch on the forearm group
function watch(el) {
  const band = new THREE.Mesh(new THREE.TorusGeometry(0.085, 0.024, 8, 22), M.ink); band.rotation.x = Math.PI / 2; band.position.y = -0.24; el.add(band);
  const face = part(new THREE.CylinderGeometry(0.05, 0.05, 0.03, 18), M.ink, OUT_T); face.rotation.x = Math.PI / 2; face.position.set(0, -0.24, 0.1); el.add(face);
  const glass = new THREE.Mesh(new THREE.CircleGeometry(0.036, 18), new THREE.MeshBasicMaterial({ color: 0xE9B44C })); glass.position.set(0, -0.24, 0.117); el.add(glass);
}

/* ---------- variants: what each athlete wears and carries ---------- */
// gear: ski | board | split ; down: descending (goggles on, helmet on, poles stowed for boards); look: wardrobe
const VARIANTS = {
  ski:          { gear: 'ski',   down: true,  look: 'resort' },
  snowboard:    { gear: 'board', down: true,  look: 'rider' },
  'skimo-up':   { gear: 'ski',   down: false, look: 'race' },
  'skimo-down': { gear: 'ski',   down: true,  look: 'race' },
  'split-up':   { gear: 'split', down: false, look: 'tour' },
  'split-down': { gear: 'board', down: true,  look: 'tour', split: true },
  'alpine-up':  { gear: 'ski',   down: false, look: 'alpinist' },
  'alpine-down':{ gear: 'ski',   down: true,  look: 'alpinist' },
  'free-up':    { gear: 'ski',   down: false, look: 'freeride' },
  'free-down':  { gear: 'ski',   down: true,  look: 'freeride' },
  'ski-lift':   { gear: 'ski',   down: true,  look: 'resort', lift: true },
  'snowboard-lift': { gear: 'board', down: true, look: 'rider', lift: true },
}[variant] || { gear: 'ski', down: true, look: 'resort' };

const LOOKS = {
  // everyday resort skier: fitted jacket, dark green pants, white helmet, hard alpine boots
  resort:   { jacket: 1.0, hem: 0.12, pants: 0.0, pantsCol: 0x2E4A36, helmet: 0xffffff, boot: 'alpine', bootCol: 0x1B2A20, glove: 1.0, poleL: 1.2, ski: [2.3, 0.17], skiCol: 0xF8F6F0 },
  // snowboarder: long baggy jacket, very baggy olive pants over the boots, beanie, mitts
  rider:    { jacket: 1.14, hem: 0.34, pants: 0.1, pantsCol: 0x8A8458, boot: 'soft', bootCol: 0x5A4332, glove: 1.25 },
  // skimo racer: skin-tight race suit in the track colour, slim light kit
  race:     { jacket: 0.94, hem: -0.02, pants: -0.02, pantsCol: null, helmet: 0xF8F6F0, boot: 'race', bootCol: 0xF8F6F0, glove: 0.78, poleL: 1.34, ski: [2.15, 0.1], skiCol: 0x1B2A20 },
  // touring snowboarder: shell jacket, softshell pants, big pack with avalanche kit
  tour:     { jacket: 1.06, hem: 0.2, pants: 0.04, pantsCol: 0x3B4650, helmet: 0x3B4650, boot: 'soft', bootCol: 0x2B2A28, glove: 1.1, poleL: 1.3 },
  // ski mountaineer: hardshell, slim dark pants, harness, rope, ice axe, climbing helmet
  alpinist: { jacket: 1.02, hem: 0.1, pants: 0.0, pantsCol: 0x26332B, helmet: 0xF8F6F0, boot: 'alpine', bootCol: 0x1B2A20, glove: 1.12, poleL: 1.3, ski: [2.25, 0.14], skiCol: 0x2E4A36 },
  // freerider: roomy shell, wide charcoal pants, big helmet and goggles, airbag pack, fat skis
  freeride: { jacket: 1.1, hem: 0.24, pants: 0.06, pantsCol: 0x4A4F55, helmet: 0x1B2A20, boot: 'alpine', bootCol: 0x1B2A20, glove: 1.18, poleL: 1.28, ski: [2.4, 0.22], skiCol: 0xF8F6F0 },
}[VARIANTS.look];

const LENS_CLEAR = new THREE.MeshBasicMaterial({ color: 0xBFE3EF, transparent: true, opacity: 0.55, depthWrite: false });
const LENS_SUN = new THREE.MeshBasicMaterial({ color: 0xE9B44C, transparent: true, opacity: 0.55, depthWrite: false });

/* ---------- extruded shapes (skis, board, goggles) ---------- */
function outlinePoly(pts, depth, bevel = 0.008) {
  const s = new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y)));
  const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2, curveSegments: 10 });
  g.translate(0, 0, -depth / 2); return g;
}
// plan view of a ski / board with a pointed upturned nose (+x) and a rounded tail
// rocker: tip (and optionally tail) curl smoothly upwards
const rockerY = (x, L, nose, tail, noseLen = 0.45, tailLen = 0.34) => {
  let y = 0; const xn = L / 2 - noseLen, xt = -L / 2 + tailLen;
  if (x > xn) y += nose * Math.pow((x - xn) / noseLen, 2.0);
  if (x < xt) y += tail * Math.pow((xt - x) / tailLen, 2.0);
  return y;
};
// plan view between x0 and x1: waisted, with a fully rounded nose and tail
function skiPlan(L, W, x0 = -L / 2, x1 = L / 2) {
  const half = (x) => {
    const t = (x + L / 2) / L; const w = (W / 2) * (1 + 0.09 * Math.cos((t - 0.5) * Math.PI));
    const nt = (L / 2 - x) / 0.17, tt = (x + L / 2) / 0.13; let e = 1;
    if (nt < 1) e = Math.sqrt(Math.max(0, 1 - Math.pow(1 - nt, 2)));
    if (tt < 1) e = Math.min(e, Math.sqrt(Math.max(0, 1 - Math.pow(1 - tt, 2))));
    return w * Math.max(0.04, e);
  };
  const n = 44, xs = [];
  for (let i = 0; i <= n; i++) xs.push(x0 + (x1 - x0) * (0.5 - 0.5 * Math.cos((Math.PI * i) / n)));
  const pts = []; for (const x of xs) pts.push([x, half(x)]); for (let i = xs.length - 1; i >= 0; i--) pts.push([xs[i], -half(xs[i])]);
  return pts;
}
function slabGeo(L, W, x0, x1, depth, nose, tail, lift = 0) {
  const g = outlinePoly(skiPlan(L, W, x0, x1), depth, 0.006); g.rotateX(-Math.PI / 2);
  const pos = g.attributes.position; for (let i = 0; i < pos.count; i++) pos.setY(i, pos.getY(i) + lift + rockerY(pos.getX(i), L, nose, tail));
  g.computeVertexNormals(); return g;
}
function makeSki(L, W, topMat, { skin = false, nose = M.orange, deco = true, twin = false } = {}) {
  const g = new THREE.Group();
  const NR = 0.17, TR = twin ? 0.17 : 0.035;
  g.add(part(slabGeo(L, W * 1.0, -L / 2, L / 2, 0.03, NR, TR, -0.03), M.ink, null));                  // dark base + sidewall
  g.add(part(slabGeo(L, W * 0.97, -L / 2, L / 2, 0.045, NR, TR), topMat, OUT));
  g.add(part(slabGeo(L, W * 0.97, L / 2 - 0.42, L / 2, 0.047, NR, TR, 0.003), nose, null));                 // coloured nose
  if (twin) g.add(part(slabGeo(L, W * 0.97, -L / 2, -L / 2 + 0.3, 0.047, NR, TR, 0.003), nose, null));      // twin-tip: tail curls up too
  if (deco) {
    const st = slab(L * 0.42, 0.008, W * 0.2, M.ink, null); st.position.set(-L * 0.02, 0.055, 0); g.add(st);
    for (const k of [-1, 0, 1]) { const ch = slab(0.07, 0.008, W * 0.7, M.orange, null); ch.position.set(L * 0.2 + k * 0.1, 0.055, 0); ch.rotation.y = 0.5; g.add(ch); }
    if (!twin) { const tl = slab(0.2, 0.008, W * 0.78, M.orange, null); tl.position.set(-L / 2 + 0.2, 0.055, 0); g.add(tl); }
  }
  if (skin) {
    g.add(part(slabGeo(L * 0.94, W * 0.9, -L * 0.47, L * 0.47, 0.02, NR * 0.97, TR * 0.9, -0.03), M.ink, null));
    const loop = new THREE.Mesh(new THREE.TorusGeometry(0.04, 0.011, 6, 12), M.ink); loop.rotation.y = Math.PI / 2; loop.position.set(L / 2 - 0.03, rockerY(L / 2 - 0.03, L, NR, TR) + 0.02, 0); g.add(loop);
  }
  return g;
}
function makeBoard(L, W, topMat, split = false, disc2 = M.orange) {
  const g = new THREE.Group();
  g.add(part(slabGeo(L, W, -L / 2, L / 2, 0.03, 0.14, 0.14, -0.03), M.ink, null));
  g.add(part(slabGeo(L, W * 0.97, -L / 2, L / 2, 0.055, 0.14, 0.14, 0.0), topMat, OUT));
  g.add(part(slabGeo(L, W * 0.97, L / 2 - 0.36, L / 2, 0.057, 0.14, 0.14, 0.003), M.orange, null));
  g.add(part(slabGeo(L, W * 0.97, -L / 2, -L / 2 + 0.36, 0.057, 0.14, 0.14, 0.003), M.orange, null));
  const disc = new THREE.Mesh(new THREE.CircleGeometry(W * 0.36, 28), disc2); disc.rotation.x = -Math.PI / 2; disc.position.set(0.08, 0.052, 0); g.add(disc);
  const ring = new THREE.Mesh(new THREE.RingGeometry(W * 0.36, W * 0.4, 28), M.ink); ring.rotation.x = -Math.PI / 2; ring.position.set(0.08, 0.053, 0); g.add(ring);
  for (const sx of [-1, 1]) for (const k of [0, 1]) { const ch = slab(0.07, 0.006, W * 0.62, M.ink, null); ch.position.set(sx * (0.3 + k * 0.1), 0.052, 0); ch.rotation.y = sx * 0.55; g.add(ch); }
  if (split) {
    const seam = new THREE.Mesh(new THREE.BoxGeometry(L * 0.7, 0.012, 0.012), M.ink); seam.position.y = 0.054; g.add(seam);
    for (const x of [-L * 0.28, 0, L * 0.28]) { const c = part(new THREE.BoxGeometry(0.06, 0.02, 0.07), M.paper, OUT_T); c.position.set(x, 0.06, 0); g.add(c); }
  }
  return g;
}
const slab = (w, h, d, mat, out = OUT_T) => part(new THREE.BoxGeometry(w, h, d), mat, out);

/* ---------- parts shared by every athlete ---------- */
function ensureNotNull() {}
function makePole(L, basket, tipLen = 0.07, mat = M.orange) {
  const pole = new THREE.Group();
  pole.add(seg(V(0, 0.06), V(0, -L * 0.5), 0.026, mat, OUT_T));
  pole.add(seg(V(0, -L * 0.5), V(0, -L + 0.06), 0.02, M.paper, OUT_T));
  const grip = part(new THREE.CapsuleGeometry(0.047, 0.17, 4, 10), M.ink, OUT_T); grip.position.y = -0.02; pole.add(grip);
  const b = part(new THREE.CylinderGeometry(basket, basket, 0.015, 16), M.ink, null); b.position.y = -L + 0.12; pole.add(b);
  const tipC = new THREE.Mesh(new THREE.ConeGeometry(0.02, tipLen, 8), M.ink); tipC.rotation.z = Math.PI; tipC.position.y = -L + 0.03; pole.add(tipC);
  const strapW = new THREE.Mesh(new THREE.TorusGeometry(0.06, 0.01, 6, 16, Math.PI * 1.3), M.ink); strapW.position.set(-0.03, 0.06, 0); pole.add(strapW);
  return pole;
}

/* ---------- the athlete (faces +X, skis/board point +X) ---------- */
function makeAthlete() {
  const root = new THREE.Group();
  const sway = new THREE.Group(); root.add(sway);            // whole body + board roll and yaw together
  const rig = new THREE.Group(); sway.add(rig);
  const V0 = VARIANTS, K = LOOKS;
  const isBoard = V0.gear === 'board';
  const LIFT_Y = 0.9;                       // hip height when sitting on the chairlift
  const isTour = !V0.down && !isBoard;                      // climbing on skins
  const suit = V0.look === 'race';
  const JACKET = fill(ORANGE, 0.8); JACKET.uniforms.col = M.orange.uniforms.col;   // shaded like the other markers, same user colour
  let skirtG = null;
  const PANTS = suit ? JACKET : fill(K.pantsCol, 0.85);
  const BOOT = fill(K.bootCol, 0.5);
  const hips = new THREE.Group(); rig.add(hips);
  const upper = new THREE.Group(); hips.add(upper);

  /* --- trousers: waistband and waist cover --- */
  const wb = 1 + K.pants;
  const waist = part(new THREE.CylinderGeometry(0.25 * wb, 0.265 * wb, 0.2, 24), PANTS); waist.position.y = 0.02; waist.scale.set(1, 1, 0.84); hips.add(waist);

  /* --- jacket / race suit: lathe shell, collar, zip, pockets --- */
  const j = K.jacket, hem = K.hem;
  const body0 = hem;
  const shellPts = [[0.0, -0.02 - body0], [0.29 * j, -0.02 - body0], [0.3 * j, 0.06 - body0 * 0.4], [0.29 * j, 0.3], [0.31 * j, 0.56], [0.27 * j, 0.72], [0.14, 0.8], [0.0, 0.8]];
  const shellG = new THREE.LatheGeometry(shellPts.map(([x, y]) => new THREE.Vector2(x, y)), 28);
  const shell = part(shellG, JACKET); shell.scale.set(1, 1, 0.9); shell.position.y = 0.08; upper.add(shell);
  for (let i = 1; i < shellPts.length - 2; i++) upper.add(seg(V(shellPts[i][0] + 0.008, shellPts[i][1] + 0.08), V(shellPts[i + 1][0] + 0.008, shellPts[i + 1][1] + 0.08), 0.011, M.ink, null));   // front zip follows the shell
  // tall collar (jacket) that reaches up to the goggles / helmet
  const coll = part(new THREE.CylinderGeometry(0.15, 0.2 * (suit ? 0.95 : 1.05), 0.17, 22, 1, true), JACKET, OUT_T); coll.position.y = 0.9; upper.add(coll);
  const neckW = taper(0.16, 0.075, 0.085, M.paper, OUT_T); neckW.position.y = 1.0; upper.add(neckW);
  if (suit) {
    // race suit: ink side panels, chest pockets holding the spare skins, short rear pocket
    for (const s of [1, -1]) upper.add(seg(V(0.0, 0.1, 0.283 * s), V(0.0, 0.7, 0.287 * s), 0.018, M.ink, OUT_T));
    for (const s of [1, -1]) { const pk = slab(0.02, 0.17, 0.16, M.ink); pk.position.set(0.295, 0.58, 0.11 * s); upper.add(pk); const sk = slab(0.025, 0.1, 0.12, M.paper, null); sk.position.set(0.305, 0.63, 0.11 * s); upper.add(sk); }
    // racing graphics: white piping next to the ink panels, collar stripe, number plate on the thigh
    for (const s of [1, -1]) upper.add(seg(V(0.0, 0.1, 0.262 * s), V(0.0, 0.7, 0.268 * s), 0.01, M.paper, null));
    const rc = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.03, 8, 24), M.ink); rc.rotation.x = Math.PI / 2; rc.position.y = 0.83; upper.add(rc);
    const wst = new THREE.Mesh(new THREE.TorusGeometry(0.288, 0.016, 8, 32), M.paper); wst.rotation.x = Math.PI / 2; wst.position.y = 0.2; wst.scale.set(1, 0.9, 1); upper.add(wst);
  } else {
    // chest pocket, a ski-pass patch on the sleeve is added with the arm
    const pocket = slab(0.012, 0.13, 0.14, M.ink, null); pocket.position.set(0.305 * j, 0.52, -0.13 * j); upper.add(pocket);
  }

  if (V0.look === 'resort') {
    // colour-blocked ski jacket: white chest band over an ink lower band, rolled hood at the neck, zip pulls
    const b1 = part(new THREE.TorusGeometry(0.298 * j, 0.034, 8, 34), M.paper, OUT_T); b1.rotation.x = Math.PI / 2; b1.position.y = 0.56; b1.scale.set(1, 0.9, 1); upper.add(b1);
    const b2 = new THREE.Mesh(new THREE.TorusGeometry(0.296 * j, 0.018, 8, 34), M.ink); b2.rotation.x = Math.PI / 2; b2.position.y = 0.46; b2.scale.set(1, 0.9, 1); upper.add(b2);
    const hood = part(new THREE.TorusGeometry(0.16, 0.075, 10, 26), JACKET, OUT_T); hood.rotation.x = Math.PI / 2; hood.position.set(-0.07, 0.93, 0); upper.add(hood);
    const zp = slab(0.02, 0.07, 0.02, M.paper, null); zp.position.set(0.312, 0.86, 0.0); upper.add(zp);
    for (const z of [0.15, -0.15]) { const pk = slab(0.02, 0.016, 0.16, M.ink, null); pk.position.set(0.31, 0.4, z); pk.rotation.z = -0.3; upper.add(pk); }
  }

  if (V0.look === 'rider') {
    // oversized colour-blocked shell: cream yoke, dark lower band, big rolled hood, drawcords, slanted zip pockets
    const y1 = part(new THREE.TorusGeometry(0.312 * j, 0.06, 8, 34), M.cream, OUT_T); y1.rotation.x = Math.PI / 2; y1.position.y = 0.66; y1.scale.set(1, 0.9, 1); upper.add(y1);
    const y2 = new THREE.Mesh(new THREE.TorusGeometry(0.31 * j, 0.022, 8, 34), M.ink); y2.rotation.x = Math.PI / 2; y2.position.y = 0.52; y2.scale.set(1, 0.9, 1); upper.add(y2);
    const hood = part(new THREE.TorusGeometry(0.19, 0.09, 10, 26), JACKET, OUT_T); hood.rotation.x = Math.PI / 2; hood.position.set(-0.09, 0.95, 0); upper.add(hood);
    for (const z of [0.05, -0.05]) upper.add(seg(V(0.325, 0.82, z), V(0.335, 0.62, z * 1.4), 0.009, M.ink, null));
    for (const z of [0.17, -0.17]) { const pk = slab(0.025, 0.02, 0.2, M.ink, null); pk.position.set(0.335, 0.3 - 0.0, z); pk.rotation.z = -0.35; upper.add(pk); }
    const hm = new THREE.Mesh(new THREE.TorusGeometry(0.33 * j, 0.016, 6, 34), M.ink); hm.rotation.x = Math.PI / 2; hm.position.y = 0.0; hm.scale.set(1, 0.9, 1); upper.add(hm);
    const zp = slab(0.02, 0.07, 0.02, M.paper, null); zp.position.set(0.322, 0.86, 0.0); upper.add(zp);
  }

  if (V0.look === 'tour' || V0.look === 'alpinist' || V0.look === 'freeride') {
    // shell jacket: ink shoulder yoke, cream chest stripe, pit-zip line, big pocket flaps, hem drawcord
    const yk = part(new THREE.TorusGeometry(0.296 * j, 0.05, 8, 34), V0.look === 'alpinist' ? M.ink : M.cream, OUT_T); yk.rotation.x = Math.PI / 2; yk.position.y = 0.66; yk.scale.set(1, 0.9, 1); upper.add(yk);
    const yk2 = new THREE.Mesh(new THREE.TorusGeometry(0.3 * j, 0.018, 8, 34), M.ink); yk2.rotation.x = Math.PI / 2; yk2.position.y = 0.5; yk2.scale.set(1, 0.9, 1); upper.add(yk2);
    const hood = part(new THREE.TorusGeometry(0.17, 0.08, 10, 26), JACKET, OUT_T); hood.rotation.x = Math.PI / 2; hood.position.set(-0.08, 0.93, 0); upper.add(hood);
    for (const z of [0.15, -0.15]) { const pk = slab(0.02, 0.02, 0.17, M.ink, null); pk.position.set(0.31 * j, 0.36, z); pk.rotation.z = -0.3; upper.add(pk); }
    const zp = slab(0.02, 0.07, 0.02, M.paper, null); zp.position.set(0.312 * j, 0.86, 0.0); upper.add(zp);
  }

  /* --- head: icon face, headgear --- */
  const head = new THREE.Group(); head.position.y = 1.3; upper.add(head);
  head.add(part(new THREE.SphereGeometry(0.42, 36, 26), M.paper));
  const HR = 0.42;
  const onHead = (obj, yaw, pitch, lift = 0) => { const y = THREE.MathUtils.degToRad(yaw), p = THREE.MathUtils.degToRad(pitch); const d = new THREE.Vector3(Math.cos(p) * Math.cos(y), Math.sin(p), Math.cos(p) * Math.sin(y)); obj.position.copy(d).multiplyScalar(HR + lift); obj.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), d); head.add(obj); return obj; };
  const WHITE = new THREE.MeshBasicMaterial({ color: PAPER });
  const eyes = [];
  const gogOn = true;            // goggles / sunglasses sit over the eyes: draw the eyes on the lens
  for (const s of [1, -1]) {
    const eye = new THREE.Group();
    const ball = new THREE.Mesh(new THREE.SphereGeometry(1, 28, 20), M.ink); ball.scale.set(0.085, 0.12, 0.034); eye.add(ball);
    const slit = new THREE.Mesh(new THREE.CircleGeometry(1, 20), WHITE); slit.scale.set(0.014, 0.036, 1); slit.position.set(0.012 * s, 0.01, 0.036); eye.add(slit);
    onHead(eye, 26 * s, 1, gogOn ? 0.052 : -0.008); eyes.push(eye);
  }
  for (const s of [1, -1]) { const b = new THREE.Mesh(new THREE.CapsuleGeometry(0.016, 0.09, 4, 8), M.ink); const h = new THREE.Group(); b.rotation.z = Math.PI / 2 + 0.28 * s; h.add(b); onHead(h, 27 * s, gogOn ? 15 : 13, gogOn ? 0.062 : 0.0); }
  const smile = new THREE.Mesh(new THREE.TorusGeometry(0.08, 0.018, 8, 24, 1.6), M.ink);
  const sm = new THREE.Group(); smile.rotation.z = Math.PI + (Math.PI - 1.6) / 2 + 0.2; smile.position.y = 0.07; sm.add(smile); onHead(sm, 10, -20, -0.004);

  // helmet: shell sitting above the brows, ear pads, vents, chin strap
  const helmet = (col, big = 1) => {
    const h = new THREE.Group(); head.add(h);
    const hm = fill(col, 0);
    const R = 0.475 * big;
    const dome = part(new THREE.SphereGeometry(R, 40, 24, 0, Math.PI * 2, 0, 1.12), hm); dome.rotation.z = 0.06; h.add(dome);
    // colour ridge over the top, front to back, plus a thin ink brim line all the way round
    const ridge = new THREE.Mesh(new THREE.TorusGeometry(R + 0.004, 0.03, 8, 36, Math.PI - 0.92), M.orange); ridge.rotation.z = 0.46 + 0.06; ridge.scale.set(1, 1, 1); ridge.rotation.y = 0; h.add(ridge);
    const rimY = R * Math.cos(1.12), rimR = R * Math.sin(1.12);
    const rim = part(new THREE.TorusGeometry(rimR, 0.026, 8, 40), M.ink, OUT_T); rim.rotation.x = Math.PI / 2; rim.position.y = rimY; rim.rotation.z = 0.0; h.add(rim);
    // snug ear pads, back-of-head skirt, vent slots, goggle clip at the back
    for (const s of [1, -1]) { const ear = part(new THREE.CylinderGeometry(0.115, 0.115, 0.07, 16), M.ink, OUT_T); ear.rotation.x = Math.PI / 2; ear.position.set(-0.03, -0.01, 0.41 * s); h.add(ear); }
    const nape = part(new THREE.SphereGeometry(R * 0.99, 30, 14, Math.PI * 0.62, Math.PI * 0.76, 1.15, 0.4), hm, OUT_T); nape.rotation.z = 0.06; h.add(nape);
    for (const s of [1, -1]) for (const k of [0, 1]) { const v = slab(0.15, 0.014, 0.04, M.ink, null); v.position.set(-0.04 - k * 0.13, R * 0.97 - k * 0.07, 0.1 * s); v.rotation.z = 0.0 + k * 0.4; v.rotation.x = 0.0; h.add(v); }
    for (const s of [1, -1]) head.add(seg(V(-0.02, -0.02, 0.4 * s), V(0.1, -0.36, 0.17 * s), 0.012, M.ink, null));
    const chin = part(new THREE.BoxGeometry(0.03, 0.03, 0.09), M.paper, OUT_T); chin.position.set(0.08, -0.4, 0.0); h.add(chin);
    return h;
  };
  // knit beanie with a folded cuff and pom
  const beanie = (col, pom) => {
    const h = new THREE.Group(); head.add(h);
    const bm = fill(col, 0);
    h.add(part(new THREE.SphereGeometry(0.455, 32, 18, 0, Math.PI * 2, 0, 1.2), bm));
    const cuff = part(new THREE.CylinderGeometry(0.46, 0.468, 0.14, 32, 1, true), M.cream, OUT_T); cuff.position.y = 0.245; h.add(cuff);
    const p = part(new THREE.SphereGeometry(0.1, 14, 12), pom, OUT_T); p.position.y = 0.45; h.add(p);
    return h;
  };
  // goggles: dark frame with a tinted lens and the eyes still readable through it; strap goes around the helmet
  const goggles = (lens, onFace = true) => {
    const g = new THREE.Group();
    const R = 0.47;
    // classic ski-goggle outline: wide squarish frame, narrower at the cheeks, a notch for the nose, slightly arched brow
    const outl = (a, b, notch, N = 56) => {
      const pts = [];
      for (let i = 0; i < N; i++) {
        const t = (i / N) * Math.PI * 2; const c = Math.cos(t), s = Math.sin(t);
        const k = (v, p) => Math.sign(v) * Math.pow(Math.abs(v), p);
        let u = a * k(c, 0.42), v = b * k(s, 0.5);
        if (v < 0) { u *= 1 + 0.16 * (v / b); v += notch * Math.exp(-Math.pow(u / 0.085, 2)) * (-v / b); }
        else v += 0.03 * (1 - Math.pow(u / a, 2));           // arched top
        pts.push(new THREE.Vector2(u, v));
      }
      return pts;
    };
    const frame = outl(0.375, 0.135, 0.065), hole = outl(0.335, 0.108, 0.05);
    const sh = new THREE.Shape(frame);
    sh.holes.push(new THREE.Path(hole));
    const geo = new THREE.ExtrudeGeometry(sh, { depth: 0.06, bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.01, bevelSegments: 2, curveSegments: 10 });
    const bend = (geo, zOff = 0) => { const pos = geo.attributes.position; for (let i = 0; i < pos.count; i++) { const u = pos.getX(i); pos.setZ(i, pos.getZ(i) + zOff - (R - Math.sqrt(R * R - u * u))); } geo.computeVertexNormals(); };
    bend(geo);
    g.add(part(geo, M.ink, null));
    // thicker, lighter foam rim in the track colour all round the lens, like the coloured frames on real goggles
    const lg = new THREE.ShapeGeometry(new THREE.Shape(hole), 10); bend(lg, 0.058);
    g.add(new THREE.Mesh(lg, lens));
    // lens highlight stripes
    const hl = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.75, depthWrite: false });
    for (const [x, y, w] of [[-0.2, 0.045, 0.11], [-0.07, 0.045, 0.04]]) { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, 0.02), hl); m.position.set(x, y, 0.062 - (R - Math.sqrt(R * R - x * x))); m.rotation.z = -0.55; g.add(m); }
    // brand plates on both temples
    for (const sd of [1, -1]) { const pl = slab(0.03, 0.07, 0.045, M.orange, OUT_T); g.add(pl); pl.position.set(sd * 0.395, 0.0, 0.0 - (R - Math.sqrt(R * R - 0.395 * 0.395)) + 0.02); pl.rotation.y = sd * 0.9; }
    return g;
  };
  const strap = (col = 0x1B2A20, y = 0.04) => {
    // wide elastic goggle band round the head, with a colour stripe and a logo plate at the back
    const band = part(new THREE.CylinderGeometry(0.452, 0.452, 0.1, 44, 1, true), fill(col, 0), OUT_T); band.position.y = y; head.add(band);
    const st = new THREE.Mesh(new THREE.CylinderGeometry(0.456, 0.456, 0.024, 44, 1, true), M.orange); st.position.y = y; head.add(st);
    const lp = slab(0.02, 0.07, 0.13, M.paper, OUT_T); lp.position.set(-0.458, y, 0); head.add(lp);
    const buckle = slab(0.02, 0.05, 0.05, M.ink, null); buckle.position.set(-0.462, y, 0.11); head.add(buckle);
  };
  const wearsGoggles = V0.down;                      // down: goggles on; up: helmet/beanie only + sun lenses
  const putOn = (G, lens, pitch = 3) => { const goggle = goggles(lens); onHead(goggle, 0, pitch, 0.018); };
  if (V0.look !== 'resort' && V0.look !== 'rider' && V0.look !== 'race') { /* straps are added by each look below */ }
  if (V0.look === 'resort') { if (!globalThis.__NOHELM) helmet(K.helmet); if (!globalThis.__NOHELM) strap(0x1B2A20); if (!globalThis.__NOGOG) putOn(goggles, LENS_CLEAR); }
  if (V0.look === 'rider') { beanie(0x2E4A36, M.orange); strap(0x1B2A20); putOn(goggles, LENS_CLEAR); const gaiter = part(new THREE.CylinderGeometry(0.2, 0.23, 0.17, 20, 1, true), M.cream, OUT_T); gaiter.position.set(0.02, -0.5, 0); head.add(gaiter); }
  if (V0.look === 'race') { helmet(K.helmet); strap(0x1B2A20); if (V0.down) putOn(goggles, LENS_CLEAR); else putOn(goggles, LENS_SUN); }
  if (V0.look === 'tour') { if (V0.down) { helmet(K.helmet); strap(0x1B2A20); putOn(goggles, LENS_CLEAR); } else { beanie(0xF8F6F0, M.orange); strap(0x1B2A20); putOn(goggles, LENS_SUN); } }
  if (V0.look === 'alpinist') { helmet(K.helmet); strap(0x1B2A20); const hl = part(new THREE.CylinderGeometry(0.06, 0.06, 0.05, 14), M.ink, OUT_T); hl.rotation.z = Math.PI / 2; hl.position.set(0.42, 0.3, 0); head.add(hl); if (V0.down) putOn(goggles, LENS_CLEAR); else putOn(goggles, LENS_SUN); }
  if (V0.look === 'freeride') { if (V0.down) { helmet(K.helmet, 1.04); strap(0x1B2A20); const gg = goggles(LENS_CLEAR); gg.scale.set(1.12, 1.18, 1); onHead(gg, 0, 5, 0.025); } else { beanie(0x4A4F55, M.orange); strap(0x1B2A20); putOn(goggles, LENS_SUN); } }

  /* --- backpack --- */
  const PACK = suit ? fill(0x2B3A44, 0) : M.green;
  const pack = new THREE.Group(); upper.add(pack);
  const packBody = (r, len, px, py, sx = 0.72) => { const b = part(new THREE.CapsuleGeometry(r, len, 8, 18), PACK); b.position.set(px, py, 0); b.scale.set(sx, 1, 1.12); pack.add(b); return b; };
  if (V0.look === 'race') {
    // slim race pack hugging the back: slate body, orange back panel, criss-cross bungee, ski-carry straps, reflective band
    const RP = fill(0x2B3A44, 0);
    const rb = part(new THREE.CapsuleGeometry(0.15, 0.46, 8, 18), RP); rb.position.set(-0.34, 0.46, 0); rb.scale.set(0.5, 1, 1.2); pack.add(rb);
    const rt = part(new THREE.SphereGeometry(0.17, 18, 10, 0, Math.PI * 2, 0, Math.PI / 2), RP, OUT_T); rt.position.set(-0.34, 0.76, 0); rt.scale.set(0.55, 0.5, 1.22); pack.add(rt);
    const panel = slab(0.012, 0.42, 0.21, M.orange, null); panel.position.set(-0.418, 0.5, 0); pack.add(panel);
    for (const sg of [1, -1]) pack.add(seg(V(-0.43, 0.74, 0.15 * sg), V(-0.43, 0.26, -0.15 * sg), 0.01, M.paper, null));
    const refl = slab(0.014, 0.035, 0.3, M.paper, null); refl.position.set(-0.425, 0.24, 0); pack.add(refl);
    for (const y of [0.34, 0.62]) { const st = slab(0.02, 0.04, 0.36, M.ink, null); st.position.set(-0.425, y, 0); pack.add(st); const bk = slab(0.026, 0.045, 0.055, M.orange, null); bk.position.set(-0.44, y, 0.13); pack.add(bk); }
    const tl = slab(0.03, 0.1, 0.04, M.ink, OUT_T); tl.position.set(-0.34, 0.9, 0); pack.add(tl);
    // soft flasks on the chest straps, the way racers carry them
    for (const sg of [1, -1]) { const fk = part(new THREE.CapsuleGeometry(0.04, 0.16, 5, 10), M.paper, OUT_T); fk.position.set(0.34, 0.6, 0.16 * sg); fk.rotation.z = -0.12; upper.add(fk); const cp = part(new THREE.CylinderGeometry(0.03, 0.03, 0.04, 10), M.orange, OUT_T); cp.position.set(0.335, 0.73, 0.16 * sg); upper.add(cp); }
  }
  if (V0.look === 'tour') {
    packBody(0.23, 0.48, -0.47, 0.5, 0.78);
    const lid = part(new THREE.SphereGeometry(0.24, 22, 12, 0, Math.PI * 2, 0, Math.PI * 0.5), PACK, OUT_T); lid.position.set(-0.47, 0.8, 0); lid.scale.set(0.82, 0.55, 1.15); pack.add(lid);
    const shovel = slab(0.05, 0.3, 0.05, M.ink); shovel.position.set(-0.66, 0.84, 0.06); shovel.rotation.z = -0.15; pack.add(shovel);   // shovel handle
    const probe = seg(V(-0.62, 0.3, -0.16), V(-0.62, 0.92, -0.16), 0.018, M.orange, OUT_T); pack.add(probe);
    if (V0.down) { for (const dz of [0.2, 0.26]) pack.add(seg(V(-0.52, 0.12, dz), V(-0.52, 0.98, dz), 0.022, M.orange, OUT_T)); const sb = new THREE.Mesh(new THREE.TorusGeometry(0.03, 0.01, 6, 12), M.ink); sb.position.set(-0.52, 0.5, 0.23); pack.add(sb); }
    const fl = part(new THREE.CapsuleGeometry(0.13, 0.18, 6, 14), M.orange, OUT_T); fl.position.set(-0.66, 0.42, 0); fl.scale.set(0.5, 1, 1.1); pack.add(fl);
    if (V0.down === false) { /* climbing: nothing lashed, board is on the feet */ } else { const bd = makeBoard(0.01, 0.01, M.ink); }
  }
  if (V0.look === 'alpinist') {
    packBody(0.22, 0.46, -0.46, 0.5, 0.76);
    const lid = part(new THREE.SphereGeometry(0.23, 22, 12, 0, Math.PI * 2, 0, Math.PI * 0.5), PACK, OUT_T); lid.position.set(-0.46, 0.76, 0); lid.scale.set(0.8, 0.55, 1.12); pack.add(lid);
    // coiled rope on top of the lid, with ink bands
    const rope = part(new THREE.TorusGeometry(0.2, 0.05, 8, 24), M.cream, OUT_T); rope.rotation.y = Math.PI / 2; rope.position.set(-0.46, 0.92, 0); rope.scale.set(1, 0.8, 1); pack.add(rope);
    for (const z of [-0.12, 0.12]) { const bd = new THREE.Mesh(new THREE.TorusGeometry(0.205, 0.016, 6, 24, Math.PI), M.orange); bd.rotation.y = Math.PI / 2; bd.position.set(-0.46, 0.92, z); pack.add(bd); }
    // ice axe lashed along the side, pick at the top
    pack.add(seg(V(-0.7, 0.1, 0.2), V(-0.6, 0.88, 0.2), 0.022, M.ink, OUT_T));
    const pick = part(new THREE.ConeGeometry(0.03, 0.2, 6), M.paper, OUT_T); pick.position.set(-0.57, 0.95, 0.2); pick.rotation.z = Math.PI / 2 - 0.3; pack.add(pick);
    const adze = slab(0.12, 0.03, 0.05, M.paper); adze.position.set(-0.63, 0.88, 0.2); pack.add(adze);
    // crampons strapped on the front lid pocket
    const cr = part(new THREE.BoxGeometry(0.06, 0.2, 0.22), M.paper, OUT_T); cr.position.set(-0.66, 0.4, 0); pack.add(cr);
    for (let k = 0; k < 5; k++) { const sp = new THREE.Mesh(new THREE.ConeGeometry(0.018, 0.07, 5), M.ink); sp.rotation.z = Math.PI / 2; sp.position.set(-0.72, 0.3 + k * 0.04, 0.0); pack.add(sp); }
    // gear sling across the chest with carabiners and ice screws
    upper.add(seg(V(0.2, 0.84, 0.2), V(0.34, 0.36, -0.14), 0.022, M.cream, OUT_T));
    for (const [x, y, z] of [[0.32, 0.5, -0.04], [0.33, 0.42, -0.09], [0.34, 0.6, 0.02]]) { const c = part(new THREE.TorusGeometry(0.05, 0.015, 6, 14), M.paper, OUT_T); c.position.set(x, y, z); c.rotation.y = Math.PI / 2; upper.add(c); }
    const scr = seg(V(0.36, 0.52, 0.12), V(0.36, 0.34, 0.12), 0.016, M.orange, OUT_T); upper.add(scr);
    // harness: waist belt, leg loops, gear loops with carabiners
    const belt = part(new THREE.TorusGeometry(0.29, 0.04, 8, 36), M.cream, OUT_T); belt.rotation.x = Math.PI / 2; belt.position.y = 0.1; belt.scale.set(1, 0.92, 1); hips.add(belt);
    const bk = part(new THREE.BoxGeometry(0.05, 0.07, 0.1), M.ink, null); bk.position.set(0.31, 0.1, 0); hips.add(bk);
    for (const z of [0.2, -0.2]) { const car = new THREE.Mesh(new THREE.TorusGeometry(0.045, 0.014, 6, 14), M.paper); car.position.set(0.12, 0.08, 0.28 * Math.sign(z)); car.rotation.y = Math.PI / 2; hips.add(car); const car2 = new THREE.Mesh(new THREE.TorusGeometry(0.04, 0.013, 6, 14), M.orange); car2.position.set(0.0, 0.07, 0.3 * Math.sign(z)); car2.rotation.y = Math.PI / 2; hips.add(car2); }
  }
  if (V0.look === 'freeride') {
    packBody(0.22, 0.44, -0.46, 0.48, 0.78);
    const lid = part(new THREE.SphereGeometry(0.23, 22, 12, 0, Math.PI * 2, 0, Math.PI * 0.5), PACK, OUT_T); lid.position.set(-0.46, 0.76, 0); lid.scale.set(0.8, 0.55, 1.12); pack.add(lid);
    upper.add(seg(V(0.12, 0.78, -0.2), V(0.26, 0.55, -0.22), 0.016, M.orange, null)); const pull = part(new THREE.SphereGeometry(0.045, 12, 10), M.orange, OUT_T); pull.position.set(0.27, 0.54, -0.22); upper.add(pull);
    const air = part(new THREE.CapsuleGeometry(0.1, 0.34, 6, 12), M.orange, OUT_T); air.position.set(-0.66, 0.48, 0); air.scale.set(0.45, 1, 1.4); pack.add(air);   // airbag compartment
    const sh = slab(0.05, 0.32, 0.05, M.ink); sh.position.set(-0.64, 0.9, -0.08); sh.rotation.z = -0.12; pack.add(sh);     // shovel handle
    if (!V0.down) { const hc = part(new THREE.SphereGeometry(0.24, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.55), fill(K.helmet, 0), OUT_T); hc.position.set(-0.7, 0.45, 0); hc.rotation.z = Math.PI / 2 + 0.2; hc.scale.set(0.9, 1, 1); pack.add(hc); const hs = new THREE.Mesh(new THREE.TorusGeometry(0.1, 0.01, 6, 14), M.ink); hs.position.set(-0.66, 0.46, 0); pack.add(hs); }
  }
  // shoulder straps and chest strap (avalanche beacon harness on the touring styles)
  if (V0.look !== 'resort' && V0.look !== 'rider') {
    for (const s of [1, -1]) {
      upper.add(seg(V(-0.2, 0.82, 0.17 * s), V(0.06, 0.86, 0.18 * s), 0.05, PACK, OUT_T));
      upper.add(seg(V(0.06, 0.86, 0.18 * s), V(0.3, 0.58, 0.19 * s), 0.05, PACK, OUT_T));
      upper.add(seg(V(0.3, 0.58, 0.19 * s), V(0.27, 0.26, 0.22 * s), 0.03, M.ink, null));
    }
    upper.add(seg(V(0.33, 0.55, 0.19), V(0.33, 0.55, -0.19), 0.016, M.ink, null));
    if (V0.look === 'tour' || V0.look === 'alpinist' || V0.look === 'freeride') { const dva = part(new THREE.BoxGeometry(0.03, 0.12, 0.09), M.orange, OUT_T); dva.position.set(0.335, 0.46, 0.06); upper.add(dva); }
  }

  /* --- legs --- */
  const legs = [], arms = [];
  const gap = isBoard ? 0.16 : 0.15;
  const pr = 0.17 * (1 + K.pants), pr2 = 0.15 * (1 + K.pants);
  for (const side of [1, -1]) {
    const hip = new THREE.Group(); hip.position.set(0, -0.04, gap * side); hips.add(hip);
    if (isBoard) hip.rotation.x = -side * 0.17;
    hip.add(bone(0.5, 0.105));
    hip.add(taper(0.56, pr, pr2, PANTS, OUT, 0.06));
    if (suit) { hip.add(seg(V(0, 0.0, 0.17 * side), V(0, -0.52, 0.152 * side), 0.016, M.ink, OUT_T)); hip.add(seg(V(0.0, 0.0, 0.155 * side), V(0.0, -0.52, 0.14 * side), 0.008, M.paper, null)); if (side === -1) { const np = slab(0.19, 0.012, 0.01, M.paper, OUT_T); const pl = part(new THREE.BoxGeometry(0.02, 0.15, 0.17), M.paper, OUT_T); pl.position.set(0.15, -0.2, 0.0); pl.rotation.y = 0; hip.add(pl); const nm = slab(0.022, 0.06, 0.07, M.ink, null); nm.position.set(0.162, -0.2, 0.0); hip.add(nm); } }
    else if (K.pants > 0.05) { const cargo = part(new THREE.BoxGeometry(0.16, 0.16, 0.03), PANTS, OUT_T); cargo.position.set(0, -0.2, (pr + 0.0) * side); hip.add(cargo); }
    if (V0.look === 'alpinist') { const ll = part(new THREE.TorusGeometry(0.17, 0.03, 8, 22), M.cream, OUT_T); ll.rotation.x = Math.PI / 2; ll.position.y = -0.14; ll.scale.set(1, 0.92, 1); hip.add(ll); }
    const knee = new THREE.Group(); knee.position.y = -0.5; hip.add(knee);
    knee.add(bone(0.47, 0.095));
    knee.add(taper(0.46, pr2 + 0.0, 0.135 * (1 + K.pants * 1.5), PANTS, OUT, 0.02));
    const kneeCap = part(new THREE.SphereGeometry(pr2 * 1.02, 20, 14), PANTS, OUT); kneeCap.scale.set(1, 0.95, 1); knee.add(kneeCap);
    if (V0.look === 'resort' || V0.look === 'rider') { const pad = part(new THREE.SphereGeometry(pr2 * 0.85, 16, 12, 0, Math.PI), M.ink, OUT_T); pad.rotation.y = -Math.PI / 2 + 0; pad.position.set(0.04, -0.12, 0); pad.scale.set(0.7, 1.3, 1); knee.add(pad); }
    if (suit) knee.add(seg(V(0, 0.0, 0.15 * side), V(0, -0.42, 0.14 * side), 0.016, M.ink, OUT_T));
    // pant cuff over the boot top: snow gaiter (ink band)
    const cuff = part(new THREE.TorusGeometry(0.135 * (1 + K.pants * 1.5), 0.028, 8, 22), M.ink, OUT_T); cuff.rotation.x = Math.PI / 2; cuff.position.y = -0.44; knee.add(cuff);
    const ankle = new THREE.Group(); ankle.position.y = -0.48; knee.add(ankle);
    if (isBoard) ankle.rotation.x = side * 0.17;
    const foot = new THREE.Group(); ankle.add(foot);                // the boot: hinges at the toe on touring bindings (free heel)
    const skiG = new THREE.Group(); ankle.add(skiG);                // ski + binding stay flat on the snow
    // boot
    const tall = K.boot === 'race' ? 0.15 : 0.18;
    const shaft = part(new THREE.CylinderGeometry(0.118, 0.112, tall + 0.04, 18), BOOT); shaft.position.set(0, 0.07, 0); foot.add(shaft);
    const upG = new THREE.CapsuleGeometry(0.11, 0.2, 6, 14); upG.rotateZ(Math.PI / 2); upG.translate(0.1, -0.04, 0);
    foot.add(part(upG, BOOT));
    const toe = part(new THREE.SphereGeometry(0.09, 14, 10), M.ink, OUT_T); toe.scale.set(0.85, 0.7, 1.15); toe.position.set(0.27, -0.08, 0); foot.add(toe);
    const soleG = new THREE.CapsuleGeometry(0.06, 0.36, 4, 14); soleG.rotateZ(Math.PI / 2); soleG.scale(1, 0.8, 1.6); soleG.translate(0.11, -0.14, 0);
    foot.add(part(soleG, M.ink, OUT_T));
    // buckles / laces
    if (K.boot === 'alpine' || K.boot === 'race') {
      // hard-shell boot: the cuff belongs to the shin (it follows the leg, not the flat foot) and is tucked inside the trouser leg
      const kk = new THREE.Group(); kk.position.y = -0.48; knee.add(kk);
      const cuffH = K.boot === 'race' ? 0.22 : 0.27;
      const cuffM = fill(K.boot === 'race' ? 0x1B2A20 : 0xF8F6F0, 0);
      const cuffB = part(new THREE.CylinderGeometry(0.126, 0.12, cuffH, 22), cuffM); cuffB.position.set(0.0, 0.05 + cuffH / 2, 0); kk.add(cuffB);
      for (let k = 0; k < 2; k++) { const bu = slab(0.035, 0.034, 0.2, M.orange, OUT_T); bu.position.set(0.12, 0.09 + k * 0.1, 0.0); kk.add(bu); }
      const cf = part(new THREE.TorusGeometry(0.128, 0.022, 8, 22), M.ink, OUT_T); cf.rotation.x = Math.PI / 2; cf.position.y = 0.05 + cuffH - 0.02; kk.add(cf);
      const heel = slab(0.16, 0.09, 0.2, M.ink); heel.position.set(-0.17, -0.12, 0); foot.add(heel);
      for (let k = 0; k < 2; k++) { const bf = slab(0.03, 0.03, 0.17, M.orange, null); bf.position.set(0.17 + k * 0.05, -0.0 - k * 0.03, 0.0); bf.rotation.z = 0.7; foot.add(bf); }
    } else { for (let k = 0; k < 4; k++) { const lc = new THREE.Mesh(new THREE.CapsuleGeometry(0.011, 0.09, 3, 6), M.orange); lc.rotation.x = Math.PI / 2; lc.position.set(0.02 + k * 0.055, 0.12 - k * 0.04, 0); foot.add(lc); } }
    // ski / board plate with binding
    let ski = null;
    if (V0.gear === 'ski') {
      const [L, W] = K.ski; ski = makeSki(L, W, fill(K.skiCol, 0.7), { skin: isTour, twin: V0.look === 'freeride' });
      ski.position.set(0.12 + L * 0.05, -0.235, 0); skiG.add(ski);
      const toeP = slab(0.12, 0.07, 0.16, M.ink); toeP.position.set(0.2, -0.205, 0); skiG.add(toeP);
      const wing = slab(0.07, 0.03, 0.2, M.orange); wing.position.set(0.22, -0.16, 0); skiG.add(wing);
      const heelP = slab(0.12, 0.09, 0.15, M.ink); heelP.position.set(-0.17, -0.2, 0); skiG.add(heelP);
      const hp = slab(0.05, 0.05, 0.16, M.orange); hp.position.set(-0.2, -0.14, 0); skiG.add(hp);
    } else if (V0.gear === 'split') {
      ski = makeSki(1.6, 0.2, fill(0x1B2A20, 0.7), { skin: true, nose: M.cream });
      ski.position.set(0.12 + 0.08, -0.235, 0); skiG.add(ski);
      const toeP = slab(0.1, 0.06, 0.15, M.ink); toeP.position.set(0.2, -0.21, 0); skiG.add(toeP);
      const heelP = slab(0.1, 0.07, 0.15, M.ink); heelP.position.set(-0.1, -0.205, 0); skiG.add(heelP);
    }
    const bindG = new THREE.Group(); ankle.add(bindG);
    if (isBoard) { // strap bindings: highback behind the calf, ankle strap, toe strap
      const hb = part(new THREE.BoxGeometry(0.05, 0.34, 0.2), M.ink, OUT_T); hb.position.set(-0.14, 0.14, 0); hb.rotation.z = 0.15; bindG.add(hb);
      const as = part(new THREE.TorusGeometry(0.135, 0.032, 8, 20), M.orange, OUT_T); as.rotation.x = Math.PI / 2; as.position.set(0.02, -0.02, 0);
      const ts = part(new THREE.TorusGeometry(0.115, 0.024, 8, 18, Math.PI), M.orange, OUT_T); ts.rotation.set(0, Math.PI / 2, 0); ts.position.set(0.21, -0.12, 0); bindG.add(ts);
      const logo = slab(0.02, 0.1, 0.07, M.orange, null); logo.position.set(-0.175, 0.2, 0); logo.rotation.z = 0.15; bindG.add(logo); bindG.add(as);
      const base = slab(0.4, 0.04, 0.2, M.ink); base.position.set(0.1, -0.215, 0); bindG.add(base);
    }
    legs.push({ hip, knee, ankle, side, ski, foot, skiG, bindG });

    /* arm */
    const sh = new THREE.Group(); sh.position.set(0.02, 0.7, 0.25 * side * (K.jacket > 1.05 ? 1.04 : 1)); upper.add(sh);
    const cap = part(new THREE.SphereGeometry(0.15 * (suit ? 0.95 : 1.05), 22, 16), JACKET); cap.position.set(0.02, 0.7, 0.245 * side); cap.scale.set(1, 0.95, 0.9); upper.add(cap);
    sh.add(bone(0.34, 0.082));
    sh.add(taper(0.3, 0.14 * (K.jacket > 1 ? 1.12 : 1), 0.12 * (K.jacket > 1 ? 1.12 : 1), JACKET, OUT, 0.05));
    const el = new THREE.Group(); el.position.y = -0.34; sh.add(el);
    el.add(bone(0.3, 0.078));
    el.add(taper(0.3, 0.125 * (K.jacket > 1 ? 1.12 : 1), 0.11 * (K.jacket > 1 ? 1.12 : 1), JACKET, OUT, 0.02));
    if (suit) { el.add(seg(V(0.0, -0.02, 0.11 * side), V(0.0, -0.3, 0.1 * side), 0.016, M.ink, OUT_T)); sh.add(seg(V(0.0, 0.0, 0.14 * side), V(0.0, -0.34, 0.125 * side), 0.016, M.ink, OUT_T)); }
    if (V0.look === 'resort' || V0.look === 'rider' || V0.look === 'tour' || V0.look === 'alpinist' || V0.look === 'freeride') { const sb = part(new THREE.TorusGeometry(0.142 * (K.jacket > 1.05 ? 1.12 : 1), 0.03, 8, 22), M.paper, OUT_T); sb.rotation.x = Math.PI / 2; sb.position.y = -0.1; sh.add(sb); const cb = part(new THREE.TorusGeometry(0.113 * (K.jacket > 1.05 ? 1.12 : 1), 0.03, 8, 22), M.ink, OUT_T); cb.rotation.x = Math.PI / 2; cb.position.y = -0.2; el.add(cb); }
    // glove: gauntlet cuff + fist
    const gl = K.glove;
    const gaunt = part(new THREE.CylinderGeometry(0.095 * gl, 0.11 * gl, 0.14, 16), M.ink, OUT_T); gaunt.position.y = -0.27; el.add(gaunt);
    const hand = part(new THREE.SphereGeometry(0.1 * gl, 18, 14), M.ink, OUT_T); hand.position.y = -0.34; el.add(hand);
    if (V0.look === 'resort' && side === -1) { const pass = slab(0.012, 0.07, 0.05, M.paper, null); pass.position.set(0.0, -0.1, 0.12); el.add(pass); }
    let pole = null;
    if (!isBoard || !V0.down) {
      pole = makePole(K.poleL || 1.3, V0.gear === 'ski' && K.ski && K.ski[1] > 0.17 ? 0.09 : 0.06);
      pole.position.y = -0.34; el.add(pole);
    }
    arms.push({ sh, el, side, pole });
  }

  // snowboard / splitboard ridden down: board is a child of the root, feet strapped onto it
  let board = null;
  if (isBoard) {
    board = makeBoard(V0.look === "tour" ? 2.3 : 2.2, V0.look === 'tour' ? 0.3 : 0.28, fill(V0.look === 'tour' ? 0x1B2A20 : 0xF8F6F0, 0.7), !!V0.split, V0.look === 'tour' ? M.cream : M.orange);
    if (V0.lift) { const fa = legs[0].ankle; const d = [Math.cos(0.8), -Math.sin(0.8)]; board.rotation.y = 0.8; board.position.set(0.1 + 0.3 * d[0], -0.27, 0.3 * d[1]); fa.add(board); legs[1].bindG.visible = false; }
    else sway.add(board);
  }
  // chairlift: bench, back, safety bar, hanger and the cable overhead
  let chair = null;
  if (V0.lift) {
    chair = new THREE.Group(); sway.add(chair);
    const hy = LIFT_Y;
    const seat = slab(0.78, 0.07, 1.0, M.cream); seat.position.set(-0.02, hy - 0.16, 0); chair.add(seat);
    const back = slab(0.07, 0.62, 1.0, M.green); back.position.set(-0.4, hy + 0.17, 0); back.rotation.z = 0.12; chair.add(back);
    for (const z of [-0.52, 0.52]) {
      chair.add(seg(V(0.36, hy - 0.16, z), V(0.36, hy + 0.25, z), 0.03, M.ink, OUT_T));       // arm rails
      chair.add(seg(V(0.36, hy + 0.25, z), V(-0.42, hy + 0.36, z), 0.03, M.ink, OUT_T));
      chair.add(seg(V(-0.42, hy + 0.36, z), V(-0.42, hy + 1.6, z * 0.6), 0.032, M.ink, OUT_T)); // hanger arms
    }
    chair.add(seg(V(0.34, hy - 0.2, -0.5), V(0.34, hy - 0.2, 0.5), 0.028, M.ink, OUT_T));
    const foot = slab(0.12, 0.04, 0.9, M.ink); foot.position.set(0.4, hy - 0.56, 0); chair.add(foot);
    chair.add(seg(V(-0.42, hy + 1.6, -0.3), V(-0.42, hy + 1.6, 0.3), 0.032, M.ink, OUT_T));
    chair.add(seg(V(-0.42, hy + 1.6, 0), V(-0.42, hy + 2.15, 0), 0.04, M.ink, OUT_T));
    const clamp = slab(0.34, 0.2, 0.2, M.orange); clamp.position.set(-0.42, hy + 2.2, 0); chair.add(clamp);
    const cable = part(new THREE.CylinderGeometry(0.04, 0.04, 7, 10), M.ink, OUT_T); cable.rotation.z = Math.PI / 2; cable.position.set(-0.42, hy + 2.32, 0); chair.add(cable);
  }
  const shadow = new THREE.Mesh(new THREE.CircleGeometry(0.55, 32), new THREE.MeshBasicMaterial({ color: INK, transparent: true, opacity: 0.14, depthWrite: false }));
  shadow.rotation.x = -Math.PI / 2; shadow.position.y = 0.005; shadow.visible = false; root.add(shadow);

  /* --- animation --- */
  const D = 0.26;                            // ankle to the underside of the ski / board
  function solveLeg(a, s) { // thigh angle a, shin angle s (world, + = foot forward) -> knee bend and hip height
    const kneeB = a - s;
    const h = 0.04 + 0.5 * Math.cos(a) + 0.48 * Math.cos(s) + D;
    return { kneeB, h, dx: 0.5 * Math.sin(a) + 0.48 * Math.sin(s) };
  }
  function ik(a, H, crouch, Dd = D) {
    const c = Math.max(-1, Math.min(1, (H - Dd - 0.04 - 0.5 * Math.cos(a)) / 0.48)); const ac = Math.acos(c);
    let s = crouch ? -ac : (a >= ac ? ac : (a >= -ac ? -ac : a));
    return s;
  }
  const lean = (u, z) => { upper.rotation.z = z; };
  function pose(t) { poseCore(t); if (skirtG) skirtG.rotation.z = -0.62 * upper.rotation.z; }   // the skirt hangs back down as the torso leans
  function poseCore(t) {
    if (V0.lift) {
      // sitting on the chair: thighs forward, shins dangling, whole chair swings gently from the cable
      const ph = (t / 3.2) * Math.PI * 2, sg = Math.sin(ph), th = 0.05 * sg;
      rig.rotation.y = 0;
      for (const L of legs) {
        const a = 1.5 + 0.03 * L.side, s = 0.12 * sg + (L.side === 1 ? 0.0 : 0.1);
        L.hip.rotation.z = a; L.hip.rotation.x = 0; L.knee.rotation.z = -(a - s); L.ankle.rotation.x = 0;
        L.ankle.rotation.z = -s - (isBoard ? 0.1 : 0.28);
        L.ankle.rotation.y = (isBoard && L.side === 1) ? -0.5 : 0;
      }
      hips.position.set(-0.12, LIFT_Y, 0); hips.rotation.y = 0;
      upper.rotation.z = 0.08; upper.rotation.y = 0.12 * Math.sin(ph * 0.5); upper.rotation.x = 0;
      head.rotation.z = 0.0; head.rotation.y = -0.35 * Math.sin(ph * 0.5);
      for (const A of arms) {
        A.sh.rotation.z = 0.3; A.sh.rotation.x = -0.12 * A.side; A.el.rotation.z = 1.15;
        if (A.pole) A.pole.rotation.z = -(A.sh.rotation.z + A.el.rotation.z + upper.rotation.z) - 0.05 + 0.1 * sg;
        else A.el.rotation.z = 1.35;
      }
      const P = LIFT_Y + 2.32;
      sway.rotation.z = th; sway.position.set(P * Math.sin(th), P * (1 - Math.cos(th)), 0);
      for (const e of eyes) e.scale.y = (t % 3.84) > 3.66 ? 0.14 : 1;
      return;
    }
    if (isBoard) {
      // carving: flex deepest at the apex of each turn, extend through the transition; board rolls onto its edge,
      // shoulders lead the turn, arms counter-balance, head always looks down the hill
      const T = 2.0, ph = (t / T) * Math.PI * 2, sw = Math.sin(ph), cs = Math.cos(ph), dp = sw * sw;
      rig.rotation.y = -Math.PI / 2;
      const a = 0.52 + 0.24 * dp, sA = -0.26 - 0.14 * dp;
      let H = 0;
      for (const L of legs) {
        const aa = a + (L.side === 1 ? 0.07 : -0.05) * (1 + 0.5 * sw * L.side), ss = sA;
        const r = solveLeg(aa, ss);
        L.hip.rotation.z = aa; L.knee.rotation.z = -r.kneeB; L.ankle.rotation.z = -ss; L.ankle.rotation.y = L.side === 1 ? -0.3 : 0.18;
        L.hip.rotation.x = -L.side * (0.17 + 0.06 * sw * L.side);
        L.ankle.rotation.x = L.side * (0.17 + 0.06 * sw * L.side);
        H = Math.max(H, r.h); L.dx = r.dx;
      }
      hips.position.set(-legs[0].dx, H, 0);
      hips.rotation.y = 0.18 * sw;
      upper.rotation.z = -0.22 - 0.1 * dp; upper.rotation.y = -0.5 * sw; upper.rotation.x = 0.08 * sw;
      head.rotation.y = 1.2 - 0.1 * sw; head.rotation.z = 0.22 + 0.1 * dp;
      sway.rotation.x = 0.34 * sw; sway.rotation.y = 0.1 * cs;
      for (const A of arms) {
        const lead = A.side === 1 ? 1 : 0.7;                  // front arm points down the board a bit more
        A.sh.rotation.x = -A.side * (0.85 + 0.3 * sw * A.side);
        A.sh.rotation.z = 0.15 + 0.3 * (A.side === 1 ? Math.max(0, cs) : Math.max(0, -cs)); A.el.rotation.z = 0.25 + 0.15 * dp;
        if (A.pole) A.pole.visible = false;
      }
      for (const e of eyes) e.scale.y = (t % 3.84) > 3.66 ? 0.14 : 1;
      return;
    }
    if (!VARIANTS.down) {
      // climbing on skins: diagonal stride, skis stay flat and glide, poles planted ahead and pushed back
      const T = VARIANTS.look === 'race' ? 0.95 : 1.35, ph = (t / T) * Math.PI * 2;
      const H = 0.04 + 0.5 + 0.47 + D - 0.1 + (VARIANTS.look === 'race' ? 0.02 : 0);
      for (const L of legs) {
        const p = ph + (L.side === 1 ? 0 : Math.PI);
        const a = 0.3 * Math.sin(p) + 0.05;
        // free heel: the boot hinges at the toe piece and the heel rises while the ski glides, drops when the foot is planted
        const hl = 0.55 * Math.pow(Math.max(0, -Math.sin(p - 0.2)), 0.8);
        const Dd = 0.2 * Math.sin(hl) + 0.235 * Math.cos(hl) + 0.025;
        const s = ik(a, H, false, Dd);
        L.hip.rotation.z = a; L.knee.rotation.z = -(a - s); L.ankle.rotation.z = -s;
        L.foot.rotation.z = -hl;
        L.skiG.position.set(0.2 * Math.cos(hl) - 0.235 * Math.sin(hl) - 0.2, -0.2 * Math.sin(hl) - 0.235 * Math.cos(hl) + 0.235, 0);
      }
      hips.position.set(0, H + 0.01 * Math.cos(2 * ph), 0);
      hips.rotation.y = 0.1 * Math.sin(ph);
      const fl = VARIANTS.look === 'race' ? -0.5 : VARIANTS.look === 'alpinist' ? -0.3 : -0.38;
      upper.rotation.z = fl + 0.02 * Math.cos(2 * ph); upper.rotation.y = -0.14 * Math.sin(ph);
      head.rotation.z = -fl - 0.28; head.rotation.y = -0.08 + 0.06 * Math.sin(ph);
      for (const A of arms) {
        const p = ph + (A.side === 1 ? Math.PI : 0);
        A.sh.rotation.z = 0.5 * Math.sin(p) + 0.3; A.el.rotation.z = 0.85 - 0.15 * Math.sin(p);
        A.sh.rotation.x = -0.1 * A.side;
        const wA = 0.25 + 0.4 * Math.sin(p);       // pole angle in the world (+ = tip forward)
        A.pole.rotation.z = -(A.sh.rotation.z + A.el.rotation.z + upper.rotation.z) + wA;
      }
      for (const e of eyes) e.scale.y = (t % 3.84) > 3.66 ? 0.14 : 1;
      return;
    }
    // skiing down: deep tuck, skis in short alternating turns, poles trailing
    const T = VARIANTS.look === 'resort' ? 1.5 : 1.7, ph = (t / T) * Math.PI * 2, sw = Math.sin(ph), bnc = 0.5 + 0.5 * Math.cos(2 * ph);
    const wide = VARIANTS.look === 'freeride' ? 0.1 : 0;
    const a = 0.82 + 0.14 * bnc, sA = -0.36 - 0.05 * bnc;
    let H = 0, dx = 0;
    for (const L of legs) {
      const r = solveLeg(a + 0.04 * L.side, sA);
      L.hip.rotation.z = a + 0.04 * L.side; L.knee.rotation.z = -r.kneeB; L.ankle.rotation.z = -sA;
      H = r.h; dx = r.dx;
      if (L.ski) { L.ski.rotation.x = 0.0; L.ski.rotation.y = -0.1 * sw; L.ski.rotation.z = 0; L.ski.rotation.x = 0.22 * sw * L.side * 0; }
      L.hip.rotation.x = 0.0;
    }
    hips.position.set(-dx - 0.05, H, 0);
    hips.rotation.y = -0.15 * sw;
    sway.rotation.x = 0.2 * sw;
    upper.rotation.z = -0.78 + 0.06 * bnc; upper.rotation.y = 0.18 * sw;
    head.rotation.z = 0.5; head.rotation.y = -0.1 * sw;
    for (const A of arms) {
      A.sh.rotation.z = 1.2; A.el.rotation.z = 0.7; A.sh.rotation.x = -0.18 * A.side;
      A.pole.rotation.z = -(A.sh.rotation.z + A.el.rotation.z + upper.rotation.z) - 1.0 + 0.1 * sw * A.side;
    }
    for (const e of eyes) e.scale.y = (t % 3.84) > 3.66 ? 0.14 : 1;
  }
  pose(0);
  return { root, pose, crew: [root] };
}

  if (!canvas) return { model: makeAthlete(), kit: { part, fill, M, OUT, OUT_T, BOIL } };

  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1); renderer.setSize(256, 256, false);
  const scene = new THREE.Scene();
  const { root, pose } = makeAthlete(); scene.add(root);
  const lift = variant === 'ski-lift' || variant === 'snowboard-lift';
  const camera = lift
    ? new THREE.OrthographicCamera(-4.2, 4.2, 5.05, -3.35, 0.1, 100)
    : new THREE.OrthographicCamera(-1.75, 1.75, 2.6, -0.9, 0.1, 100);
  let previewFramed = false;
  function render(timeMs, heading, mapBearing, pitch, color, preview = false) {
    if (preview && !previewFramed) {
      const extent = lift ? 4.2 : 2.25;
      camera.left = -extent; camera.right = extent;
      camera.bottom = -extent + 0.45; camera.top = extent + 0.45;
      camera.updateProjectionMatrix();
      previewFramed = true;
    }
    M.orange.uniforms.col.value.set(color || ORANGE);
    const t = Math.max(0, timeMs) / 1000;
    BOIL.value = Math.floor(t * 8) % 3;
    pose(Math.floor(t * 12) / 12);
    root.rotation.y = Math.PI / 2 - THREE.MathUtils.degToRad(heading);
    const bearing = THREE.MathUtils.degToRad(mapBearing);
    const inclination = THREE.MathUtils.degToRad(Math.max(1, Math.min(85, pitch)));
    camera.position.set(-8 * Math.sin(bearing) * Math.sin(inclination), 8 * Math.cos(inclination) + 1, 8 * Math.cos(bearing) * Math.sin(inclination));
    camera.up.set(0, 1, 0); camera.lookAt(0, 1, 0); renderer.render(scene, camera);
  }
  function dispose() {
    const geometries = new Set(), materials = new Set();
    root.traverse(obj => { if (obj.geometry) geometries.add(obj.geometry); if (obj.material) (Array.isArray(obj.material) ? obj.material : [obj.material]).forEach(m => materials.add(m)); });
    geometries.forEach(g => g.dispose()); materials.forEach(m => m.dispose());
    renderer.dispose();
  }
  return { render, dispose };
}

export function createSnowRenderer(canvas: HTMLCanvasElement, variant: string): {
  render: (timeMs: number, heading: number, mapBearing: number, pitch: number, color?: string, preview?: boolean) => void;
  dispose: () => void;
} {
  return buildModel(canvas, variant);
}

/** The athlete on its own (no renderer), for the marker transition stage. */
export function createSnowScene(variant: string) {
  return buildModel(null, variant);
}
