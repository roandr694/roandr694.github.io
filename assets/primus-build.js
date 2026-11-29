// PRIMUS build guide: an animated, step-by-step virtual assembly driven by the CAD.
// Every part keeps its CAD pose; a step moves the new parts in from where a person would bring them,
// screws spin in under a hex key, inserts go in under a soldering iron, and sub-assemblies are built
// beside the main workpiece on the bench and then joined to it.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

const root = document.querySelector('[data-build]');
if (root) init(root).catch(error => {
  console.error(error);
  const status = root.querySelector('.bp-status');
  if (status) { status.textContent = `The 3D guide could not be loaded: ${error.message}`; status.hidden = false; }
});

const ease = u => u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u);
const easeOut = u => 1 - (1 - Math.min(1, Math.max(0, u))) ** 3;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const V = (a) => new THREE.Vector3(a[0], a[1], a[2]);
const Q = (a) => new THREE.Quaternion(a[0], a[1], a[2], a[3]);
const ID = new THREE.Quaternion();

async function init(root) {
  const base = root.dataset.build;
  const stage = root.querySelector('.bp-stage');
  const status = root.querySelector('.bp-status');
  const caption = root.querySelector('.bp-caption');
  const stepLabel = root.querySelector('.bp-step');
  const btnPlay = root.querySelector('[data-bp=play]');
  const btnPrev = root.querySelector('[data-bp=prev]');
  const btnNext = root.querySelector('[data-bp=next]');
  const btnCam = root.querySelector('[data-bp=camera]');
  const speedSel = root.querySelector('[data-bp=speed]');
  const scrub = root.querySelector('[data-bp=scrub]');
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const params = new URLSearchParams(location.search);
  const stillMode = params.has('still');

  const guide = await (await fetch(base + 'steps.json')).json();
  const steps = [];
  guide.chapters.forEach((ch, ci) => ch.steps.forEach((st, si) => steps.push({ ...st, chapter: ch, ci, si, index: steps.length })));
  const byId = Object.fromEntries(steps.map(s => [s.id, s]));

  // ---------------------------------------------------------------- renderer, scene, bench
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: stillMode, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, stillMode ? 2 : 1.5));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  stage.prepend(renderer.domElement);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xe9e7e2);
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.03).texture;
  scene.environmentIntensity = 0.85;
  const camera = new THREE.PerspectiveCamera(32, 1, 0.005, 30);
  // ambient occlusion makes contact between parts readable; skipped on small or weak devices
  const lowPower = !stillMode && (Math.min(innerWidth, innerHeight) < 560 || (navigator.hardwareConcurrency || 8) <= 4 || params.has('noao'));
  let composer = null;
  if (!lowPower) {
    composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 }));
    composer.addPass(new RenderPass(scene, camera));
    const ao = new GTAOPass(scene, camera, 1, 1);
    ao.updateGtaoMaterial({ radius: 0.03, distanceExponent: 1.4, thickness: 1.2, scale: 1.25, samples: 16, distanceFallOff: 1 });
    ao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 5, rings: 2, samples: 16 });
    ao.blendIntensity = 0.85;
    composer.addPass(ao);
    composer.addPass(new OutputPass());
  }
  const draw = () => composer ? composer.render() : renderer.render(scene, camera);
  // the live view only draws when something changed; ambient occlusion only on the frame it settles on
  let dirty = 2;
  const wake = (n = 2) => { dirty = Math.max(dirty, n); };
  const drawFast = () => renderer.render(scene, camera);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true; controls.dampingFactor = 0.08; controls.screenSpacePanning = true;
  let autoCam = true;
  controls.addEventListener('start', () => { autoCam = false; btnCam?.setAttribute('aria-pressed', 'false'); });

  // bench frame: Z up (CAD-like); three.js is Y up
  const world = new THREE.Group(); world.rotation.x = -Math.PI / 2; scene.add(world);
  const key = new THREE.DirectionalLight(0xfff6ec, 2.6);
  key.castShadow = true; key.shadow.mapSize.set(2048, 2048); key.shadow.bias = -0.0003; key.shadow.normalBias = 0.015; key.shadow.radius = 3;
  scene.add(key, key.target);
  const fill = new THREE.DirectionalLight(0xdfe8ff, 0.6); fill.position.set(-2, 1.2, -1.5); scene.add(fill);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x6f6a62, 0.35));
  const bench = makeBench(); world.add(bench);
  const work = new THREE.Group(); world.add(work);             // all parts live here, in CAD coordinates
  const tools = new THREE.Group(); world.add(tools);
  const toolKit = makeTools(); Object.values(toolKit).forEach(t => { t.visible = false; tools.add(t); });
  const guideLine = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]),
    new THREE.LineDashedMaterial({ color: 0xc2410c, dashSize: 0.006, gapSize: 0.004, transparent: true, opacity: 0.85 }));
  guideLine.visible = false; world.add(guideLine);

  // ---------------------------------------------------------------- assets
  const loader = new GLTFLoader(); loader.setMeshoptDecoder(MeshoptDecoder);
  const assets = {};
  async function loadAsset(name) {
    if (assets[name]) return assets[name];
    const info = await (await fetch(`${base}${name}.json`)).json();
    status.hidden = false; status.textContent = 'Loading the 3D model…';
    const gltf = await loader.loadAsync(`${base}${name}.glb`, e => {
      if (e.total) status.textContent = `Loading the 3D model… ${Math.round(100 * e.loaded / e.total)}%`;
    });
    const byNode = {};
    gltf.scene.updateMatrixWorld(true);
    gltf.scene.traverse(o => { if (o.isMesh) byNode[o.name] = o; });
    const parts = {};
    const group = new THREE.Group(); group.visible = false;
    for (const p of info) {
      const g = new THREE.Group(); g.name = p.id; g.matrixAutoUpdate = false;
      const box = new THREE.Box3(V(p.bbox[0]), V(p.bbox[1]));
      for (const n of p.nodes) {
        const m = byNode[n]; if (!m) continue;
        const mw = m.matrixWorld.clone();
        m.matrixAutoUpdate = false; m.matrix.copy(mw);
        m.material = m.material.clone(); m.castShadow = true; m.receiveShadow = true;
        g.add(m);
      }
      const center = box.getCenter(new THREE.Vector3());
      parts[p.id] = { id: p.id, obj: g, box, center, info: p, hot: 0 };
      group.add(g);
    }
    work.add(group);
    status.hidden = true;
    return (assets[name] = { name, parts, group });
  }

  // ---------------------------------------------------------------- simulation of the guide state
  const ORIENT0 = [0, 0, 0, 1];
  function stationXform(s) { return { offset: [...(s.offset || [0, 0, 0])], rot: [...(s.rot || ORIENT0)] }; }
  const startStates = {};
  const pivotIds = {};   // scope -> station -> [ids]: a station turns about the centre of everything ever built there
  (function simulate() {
    const scopes = {};
    for (const st of steps) {
      const P = pivotIds[st.scope] || (pivotIds[st.scope] = {});
      for (const [g, ids] of Object.entries(st.prebuilt || {})) if (g !== 'base') (P[g] ||= []).push(...ids);
      for (const a of st.actions) if (a.at) (P[a.at] ||= []).push(...(a.parts || []).map(e => e.id));
    }
    for (const st of steps) {
      const S = scopes[st.scope] || (scopes[st.scope] = { placed: {}, stations: {}, orient: null });
      for (const [n, sd] of Object.entries(st.stations || {})) S.stations[n] = stationXform(sd);
      for (const [g, ids] of Object.entries(st.prebuilt || {})) for (const id of ids) S.placed[id] = g === 'base' ? null : g;
      startStates[st.id] = { placed: { ...S.placed }, stations: JSON.parse(JSON.stringify(S.stations)), orient: S.orient || st.orient };
      let orient = st.orient;
      for (const a of st.actions) {
        if (a.type === 'orient') orient = a.q;
        else if (a.type === 'move') S.stations[a.group] = stationXform(a.to);
        else if (a.type === 'join') {
          for (const [id, g] of Object.entries(S.placed)) if (g === a.group) S.placed[id] = a.into || null;
          if (!a.into) delete S.stations[a.group];
        } else for (const e of a.parts || []) S.placed[e.id] = a.at || null;
      }
      S.orient = orient;
    }
  })();

  // timeline of a step
  function timeline(st) {
    let t = 0.5; const out = [];
    for (const a of st.actions) {
      const n = (a.parts || []).length;
      let dur, stag = 0, each = 0;
      if (a.type === 'orient' || a.type === 'move') dur = 1.7;
      else if (a.type === 'join') dur = a.d ? 3.0 : 2.4;
      else if (a.type === 'screw') { each = 1.7; stag = n > 1 ? clamp(5.5 / n, 0.22, 1.25) : 0; dur = each + stag * (n - 1); }
      else if (a.type === 'insert') { each = 1.7; stag = n > 1 ? clamp(4.5 / n, 0.22, 1.1) : 0; dur = each + stag * (n - 1); }
      else if (a.type === 'nut') { each = 1.1; stag = n > 1 ? clamp(2.8 / n, 0.12, 0.5) : 0; dur = each + stag * (n - 1); }
      else { each = 1.9; stag = n > 1 ? (a.stagger ?? clamp(2.4 / n, 0.08, 0.35)) : 0; dur = each + stag * (n - 1); }
      out.push({ a, t0: t, t1: t + dur, each, stag });
      t += dur + 0.4;
    }
    return { items: out, total: t + 1.2 };
  }

  // ---------------------------------------------------------------- per-frame evaluation
  let cur = null;   // { step, asset, tl, start, boundaries, t }
  const tmpM = new THREE.Matrix4(), tmpQ = new THREE.Quaternion(), tmpV = new THREE.Vector3();
  function groupMatrix(st, center) {
    // station transform about the group's centre, in CAD coordinates
    const m = new THREE.Matrix4();
    if (!st) return m;
    const q = Q(st.rot);
    m.makeTranslation(center.x, center.y, center.z)
      .multiply(new THREE.Matrix4().makeRotationFromQuaternion(q))
      .multiply(new THREE.Matrix4().makeTranslation(-center.x, -center.y, -center.z));
    m.premultiply(new THREE.Matrix4().makeTranslation(st.offset[0], st.offset[1], st.offset[2]));
    return m;
  }
  const pivotCache = {};
  function groupCenter(asset, placed, g, scope) {
    const key = `${scope}|${g}`;
    if (pivotCache[key]) return pivotCache[key];
    const box = new THREE.Box3();
    for (const id of (pivotIds[scope] || {})[g] || []) if (asset.parts[id]) box.union(asset.parts[id].box);
    if (box.isEmpty()) for (const [id, gg] of Object.entries(placed)) if (gg === g && asset.parts[id]) box.union(asset.parts[id].box);
    return (pivotCache[key] = box.isEmpty() ? new THREE.Vector3() : box.getCenter(new THREE.Vector3()));
  }

  // static state after k actions (k = 0..n), used for bench placement and camera framing
  function staticState(st, k) {
    const s0 = startStates[st.id];
    const placed = { ...s0.placed }; const stations = JSON.parse(JSON.stringify(s0.stations)); let orient = s0.orient;
    for (const a of st.actions.slice(0, k)) {
      if (a.type === 'orient') orient = a.q;
      else if (a.type === 'move') stations[a.group] = stationXform(a.to);
      else if (a.type === 'join') { for (const [id, g] of Object.entries(placed)) if (g === a.group) placed[id] = a.into || null; if (!a.into) delete stations[a.group]; }
      else for (const e of a.parts || []) placed[e.id] = a.at || null;
    }
    if (k === 0) orient = st.actions[0]?.type === 'orient' ? s0.orient : st.orient;
    return { placed, stations, orient, scope: st.scope };
  }
  function placement(asset, state) {
    // every group (main body and each station) rests on the bench; the main body is centred
    const qo = Q(state.orient); const res = {};
    const groups = {};
    for (const [id, g] of Object.entries(state.placed)) if (asset.parts[id]) (groups[g ?? ''] ||= []).push(id);
    const centers = {};
    for (const g of Object.keys(groups)) centers[g] = groupCenter(asset, state.placed, g === '' ? null : g, state.scope);
    for (const [g, ids] of Object.entries(groups)) {
      const gm = g === '' ? new THREE.Matrix4() : groupMatrix(state.stations[g], centers[g]);
      const box = new THREE.Box3();
      for (const id of ids) {
        const b = asset.parts[id].box.clone().applyMatrix4(gm);
        const pts = corners(b).map(p => p.applyQuaternion(qo));
        for (const p of pts) box.expandByPoint(p);
      }
      res[g] = box;
    }
    const main = res[''] || Object.values(res)[0] || new THREE.Box3(new THREE.Vector3(), new THREE.Vector3());
    const c = main.getCenter(new THREE.Vector3());
    const shift = {};
    for (const [g, box] of Object.entries(res)) shift[g] = new THREE.Vector3(-c.x, -c.y, -box.min.z);
    return { shift, centers };
  }
  function corners(b) {
    const out = [];
    for (const x of [b.min.x, b.max.x]) for (const y of [b.min.y, b.max.y]) for (const z of [b.min.z, b.max.z]) out.push(new THREE.Vector3(x, y, z));
    return out;
  }

  async function loadStep(st, { autoplay = true, t = 0 } = {}) {
    const asset = await loadAsset(st.chapter.asset);
    for (const a of Object.values(assets)) a.group.visible = a === asset;
    const tl = timeline(st);
    const boundaries = [];
    for (let k = 0; k <= st.actions.length; k++) { const s = staticState(st, k); boundaries.push({ state: s, place: placement(asset, s) }); }
    cur = { st, asset, tl, boundaries, t, playing: autoplay && !reduced, cam: null };
    stepLabel.textContent = `${st.ci + 1}.${st.si + 1}  ${st.title}`;
    scrub.max = tl.total.toFixed(2); scrub.value = t;
    updatePlayButton();
    autoCam = true; btnCam?.setAttribute('aria-pressed', 'true');
    evaluate(t, true);
    markStep(st);
  }

  // part pose during its own motion: u = 0 (approach) .. 1 (seated)
  function partOffset(type, e, a, u, out, up = null) {
    // returns translation (CAD frame) and spin angle about e.d through e.head
    const d = e.d ? V(e.d).normalize() : (a.d ? V(a.d).normalize() : new THREE.Vector3(0, 0, 1));
    let dist = a.dist ?? 0;
    if (type === 'screw') dist = dist || Math.max(0.012, (e.L || 0.01) * 1.25);
    else if (type === 'insert') dist = dist || 0.018;
    else if (type === 'nut') dist = dist || 0.02;
    else dist = dist || 0.05;
    const w = 1 - ease(u);
    out.t.copy(d).multiplyScalar(dist * w);
    if (type === 'place' || type === 'nut') out.t.addScaledVector(up || new THREE.Vector3(0, 0, 1), 0.03 * Math.sin(Math.PI * clamp(1 - u, 0, 1)) * (type === 'place' ? 1 : 0.4));
    out.spin = type === 'screw' ? (1 - easeOut(u)) * Math.PI * 2 * 5 : 0;
    out.d = d;
    return out;
  }

  const off = { t: new THREE.Vector3(), spin: 0, d: new THREE.Vector3() };
  function evaluate(t, snapCam = false) {
    wake();
    if (!cur) return;
    const { st, asset, tl, boundaries } = cur;
    const s0 = startStates[st.id];
    const placed = { ...s0.placed }; const stations = JSON.parse(JSON.stringify(s0.stations));
    let orientQ = Q(s0.orient); let lift = 0;
    const visible = new Set(Object.keys(placed));
    const motion = {};   // id -> {type, e, a, u}
    let active = null, activeIdx = -1;
    // station interpolation targets during joins/moves
    const stationLerp = {};
    tl.items.forEach((it, i) => {
      const a = it.a;
      if (t < it.t0) {
        // not started: its parts are hidden
        for (const e of a.parts || []) visible.delete(e.id);
        return;
      }
      const u = clamp((t - it.t0) / (it.t1 - it.t0), 0, 1);
      if (t <= it.t1 + 0.4) { active = it; activeIdx = i; }
      if (a.type === 'orient') {
        const from = orientQ.clone(); orientQ = from.slerp(Q(a.q), ease(u)); lift = Math.max(lift, Math.sin(Math.PI * u) * 0.05);
      } else if (a.type === 'move') {
        const from = stations[a.group] || { offset: [0, 0, 0], rot: ORIENT0 };
        stationLerp[a.group] = { from: stationXform(from), to: stationXform(a.to), u: ease(u), arc: Math.sin(Math.PI * u) * 0.06 };
        if (u >= 1) { stations[a.group] = stationXform(a.to); delete stationLerp[a.group]; }
      } else if (a.type === 'join') {
        const from = stations[a.group] || { offset: [0, 0, 0], rot: ORIENT0 };
        const to = a.into ? (stations[a.into] || { offset: [0, 0, 0], rot: ORIENT0 }) : { offset: [0, 0, 0], rot: ORIENT0 };
        if (u < 1) stationLerp[a.group] = { from: stationXform(from), to: stationXform(to), u: a.d ? u : ease(u), arc: a.d ? 0 : Math.sin(Math.PI * u) * 0.08, join: true, intoGroup: a.into || null, d: a.d || null, dist: a.dist || 0.07 };
        else { for (const [id, g] of Object.entries(placed)) if (g === a.group) placed[id] = a.into || null; delete stations[a.group]; }
      } else {
        const n = a.parts.length;
        a.parts.forEach((e, k) => {
          const uk = clamp((t - it.t0 - k * it.stag) / it.each, 0, 1);
          placed[e.id] = a.at || null;
          if (uk <= 0) { visible.delete(e.id); return; }
          visible.add(e.id);
          if (uk < 1) motion[e.id] = { type: a.type, e, a, u: uk };
        });
      }
    });
    // bench placement: interpolate between the boundaries of the current action
    let pl;
    let activeItemIndex = Math.max(0, tl.items.findIndex(it => t < it.t1));
    if (tl.items.findIndex(it => t < it.t1) < 0) activeItemIndex = tl.items.length - 1;
    {
      let i = tl.items.findIndex(it => t < it.t1);
      if (i < 0) pl = boundaries[boundaries.length - 1].place;
      else {
        const it = tl.items[i];
        const u = ease(clamp((t - it.t0) / (it.t1 - it.t0), 0, 1));
        const A = boundaries[i].place, B = boundaries[i + 1].place;
        pl = { shift: {}, centers: { ...A.centers, ...B.centers } };
        const keys = new Set([...Object.keys(A.shift), ...Object.keys(B.shift)]);
        for (const g of keys) {
          const a0 = A.shift[g] || B.shift[g], b0 = B.shift[g] || A.shift[g];
          pl.shift[g] = a0.clone().lerp(b0, u);
        }
      }
    }
    const mainShift = pl.shift[''] || new THREE.Vector3();
    // workpiece transform: orientation then bench shift
    const W = new THREE.Matrix4().makeRotationFromQuaternion(orientQ);
    const WS = new THREE.Matrix4().makeTranslation(mainShift.x, mainShift.y, mainShift.z + lift).multiply(W);
    const gmats = {};
    const fullMatrix = (g, sx, shift) => {
      if (g == null || !sx) return new THREE.Matrix4().makeTranslation(shift.x, shift.y, shift.z + lift).multiply(W);
      const c = groupCenter(asset, placed, g, st.scope);
      return new THREE.Matrix4().makeTranslation(mainShift.x, mainShift.y, shift.z + lift).multiply(W).multiply(groupMatrix(sx, c));
    };
    const lerpMatrix = (A, B, u, arc) => {
      const pa = new THREE.Vector3(), qa = new THREE.Quaternion(), sa = new THREE.Vector3();
      const pb = new THREE.Vector3(), qb = new THREE.Quaternion(), sb = new THREE.Vector3();
      A.decompose(pa, qa, sa); B.decompose(pb, qb, sb);
      const p = pa.lerp(pb, u); p.z += arc;
      return new THREE.Matrix4().compose(p, qa.slerp(qb, u), new THREE.Vector3(1, 1, 1));
    };
    const gm = (g) => {
      if (g == null) return WS;
      if (gmats[g]) return gmats[g];
      const sh = pl.shift[g] || mainShift;
      const L = stationLerp[g];
      let m;
      if (L) {
        const iA = activeItemIndex, A = boundaries[iA].place, B = boundaries[iA + 1].place;
        const from = fullMatrix(g, L.from, A.shift[g] || sh);
        const into = L.join ? L.intoGroup : g;
        const to = into == null ? fullMatrix(null, null, B.shift[''] || mainShift) : fullMatrix(into, L.to, B.shift[into] || sh);
        if (L.d) {
          // first bring it to a pose straight out along d from the final one, then slide it home
          const dir = V(L.d).transformDirection(to);
          const hover = new THREE.Matrix4().makeTranslation(dir.x * L.dist, dir.y * L.dist, dir.z * L.dist).multiply(to);
          const k = 0.62;
          m = L.u < k ? lerpMatrix(from, hover, ease(L.u / k), Math.sin(Math.PI * L.u / k) * 0.05) : lerpMatrix(hover, to, ease((L.u - k) / (1 - k)), 0);
        } else m = lerpMatrix(from, to, L.u, L.arc);
      } else m = fullMatrix(g, stations[g] || { offset: [0, 0, 0], rot: ORIENT0 }, sh);
      return (gmats[g] = m);
    };
    // apply to parts
    let toolPose = null;
    const movingIds = [];
    for (const p of Object.values(asset.parts)) {
      const vis = visible.has(p.id);
      p.obj.visible = vis;
      if (!vis) continue;
      const M = gm(placed[p.id] ?? null).clone();
      const mo = motion[p.id];
      if (mo) {
        const inv = new THREE.Matrix4().extractRotation(M).invert();
        partOffset(mo.type, mo.e, mo.a, mo.u, off, new THREE.Vector3(0, 0, 1).applyMatrix4(inv));
        const L = new THREE.Matrix4().makeTranslation(off.t.x, off.t.y, off.t.z);
        if (off.spin && mo.e.head) {
          const h = V(mo.e.head);
          L.multiply(new THREE.Matrix4().makeTranslation(h.x, h.y, h.z)).multiply(new THREE.Matrix4().makeRotationAxis(off.d, off.spin)).multiply(new THREE.Matrix4().makeTranslation(-h.x, -h.y, -h.z));
        }
        M.multiply(L);
        movingIds.push(p.id);
        if (mo.type === 'screw' || mo.type === 'insert') toolPose = { mo, M: gm(placed[p.id] ?? null), off: { t: off.t.clone(), spin: off.spin, d: off.d.clone() } };
      }
      p.obj.matrix.copy(M);
      setHot(p, mo ? 1 : 0, mo?.type === 'insert' ? mo.u : null);
    }
    work.updateMatrixWorld(true);
    updateTools(toolPose, t);
    updateGuide(motion, gm, placed);
    // caption and action highlight
    const last = tl.items[tl.items.length - 1];
    const it = active || (last && t > last.t1 ? last : tl.items[0]);
    if (it) { caption.textContent = it.a.cap; caption.hidden = false; }
    markAction(activeIdx);
    // camera
    updateCamera(activeIdx, gm, placed, visible, snapCam);
    scrub.value = t;
  }

  function setHot(p, h, insertU) {
    if (p.hot === h && insertU == null) return;
    p.hot = h;
    p.obj.traverse(m => {
      if (!m.isMesh) return;
      if (insertU != null) {
        const glow = Math.sin(Math.PI * clamp(insertU * 1.4, 0, 1));
        m.material.emissive.setRGB(0.9 * glow, 0.32 * glow, 0.05 * glow);
      } else m.material.emissive.setRGB(0, 0, 0);
    });
  }

  // ---------------------------------------------------------------- tools
  function updateTools(pose, t) {
    for (const k in toolKit) toolKit[k].visible = false;
    if (!pose) return;
    const { mo } = pose;
    const kind = mo.type === 'insert' ? 'iron' : (mo.e.tool || 'hand');
    if (kind === 'hand') return;
    const tool = toolKit[kind.startsWith('hex') ? 'hex' : kind];
    if (!tool) return;
    const head = V(mo.e.head || [0, 0, 0]);
    const d = pose.off.d;
    // tool tip at the (moving) head, aligned with the screw axis; the hex key also turns
    const tip = head.clone().add(pose.off.t);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), d);
    const spin = new THREE.Quaternion().setFromAxisAngle(d, pose.off.spin);
    q.premultiply(spin);
    const size = kind.startsWith('hex') ? parseFloat(kind.slice(3)) : 3;
    const s = kind.startsWith('hex') ? clamp(size / 2.5, 0.6, 1.6) : 1;
    // fade in/out at the ends of the motion
    const u = mo.u, away = (u < 0.12 ? (0.12 - u) / 0.12 : u > 0.9 ? (u - 0.9) / 0.1 : 0) * 0.03;
    tip.addScaledVector(d, away);
    m.compose(tip, q, new THREE.Vector3(s, s, s));
    tool.matrix.copy(pose.M).multiply(m);
    tool.matrixAutoUpdate = false; tool.visible = true;
  }
  function updateGuide(motion, gm, placed) {
    const ids = Object.keys(motion).filter(id => motion[id].type === 'place' || motion[id].type === 'nut');
    if (!ids.length) { guideLine.visible = false; return; }
    const mo = motion[ids[ids.length - 1]]; const p = cur.asset.parts[mo.e.id];
    const M = gm(placed[mo.e.id] ?? null);
    const a = p.center.clone().applyMatrix4(M);
    partOffset(mo.type, mo.e, mo.a, 0, off);
    const b = p.center.clone().add(off.t).applyMatrix4(M);
    guideLine.geometry.setFromPoints([a, b]); guideLine.computeLineDistances(); guideLine.visible = mo.u < 0.95;
  }

  // ---------------------------------------------------------------- camera
  let camGoal = null; const camPos = new THREE.Vector3(), camTarget = new THREE.Vector3();
  function updateCamera(idx, gm, placed, visible, snap) {
    if (!autoCam && !snap) return;
    const { st, asset, tl } = cur;
    const key = idx < 0 ? 'step' : idx;
    if (!cur.cam || cur.cam.key !== key || snap) {
      const box = new THREE.Box3(); let dir = null;
      const ids = idx < 0 ? [...new Set([...visible, ...tl.items.flatMap(it => (it.a.parts || []).map(e => e.id))])] : focusIds(tl.items[idx].a, placed);
      for (const id of ids) {
        const p = asset.parts[id]; if (!p) continue;
        const M = gm(placed[id] ?? null);
        box.union(p.box.clone().applyMatrix4(M));
      }
      if (box.isEmpty()) for (const id of visible) { const p = asset.parts[id]; if (p) box.union(p.box.clone().applyMatrix4(gm(placed[id] ?? null))); }
      const a = idx >= 0 ? tl.items[idx].a : null;
      if (a && a.parts && a.parts.length) {
        const e = a.parts[0]; const d = e.d || a.d;
        if (d) {
          const M = gm(placed[e.id] ?? null); dir = V(d).transformDirection(M);
          // include the approach path in the frame
          const p = asset.parts[e.id];
          if (p) { partOffset(a.type, e, a, 0, off); box.expandByPoint(p.center.clone().add(off.t).applyMatrix4(M)); }
        }
      }
      const whole = new THREE.Box3();
      for (const id of visible) { const p = asset.parts[id]; if (p) whole.union(p.box.clone().applyMatrix4(gm(placed[id] ?? null))); }
      // keep some of the workpiece in view for context
      const ctx = whole.getSize(new THREE.Vector3()).length();
      const size = Math.max(box.getSize(new THREE.Vector3()).length(), ctx * (idx < 0 ? 1 : 0.55), 0.07);
      const target = box.getCenter(new THREE.Vector3());
      const view = cameraDir(a && a.view ? V(a.view) : dir);
      const dist = size / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))) * 1.12;
      camGoal = { target, pos: target.clone().addScaledVector(view, dist) };
      cur.cam = { key };
      if (snap) { camPos.copy(camGoal.pos); camTarget.copy(camGoal.target); }
    }
  }
  function cameraDir(d) {
    const up = new THREE.Vector3(0, 0, 1);
    const def = new THREE.Vector3(0.62, -0.95, 0.78).normalize();
    if (!d) return def;
    d = d.clone().normalize();
    if (d.z > 0.85) return def;
    if (d.z < -0.6) return new THREE.Vector3(0.7, -0.9, 0.25).normalize();
    const side = new THREE.Vector3().crossVectors(up, d).normalize();
    const v = d.clone().multiplyScalar(0.75).addScaledVector(up, 0.75).addScaledVector(side, -0.55);
    if (v.y > 0.2 && Math.abs(v.x) < 0.3) v.x += 0.4;
    v.normalize(); if (v.z < 0.3) { v.z = 0.3; v.normalize(); }
    return v;
  }
  function focusIds(a, placed) {
    if (a.type === 'join' || a.type === 'move') return Object.keys(placed).filter(id => placed[id] === a.group || (a.into && placed[id] === a.into) || (a.type === 'join' && !a.into && placed[id] == null));
    if (a.type === 'orient') return Object.keys(placed);
    return (a.parts || []).map(e => e.id);
  }
  function applyCamera(dt) {
    if (!camGoal) return false;
    let moving = false;
    if (autoCam) {
      const k = 1 - Math.exp(-dt * 2.6);
      moving = camPos.distanceToSquared(camGoal.pos) + camTarget.distanceToSquared(camGoal.target) > 1e-9;
      camPos.lerp(camGoal.pos, k); camTarget.lerp(camGoal.target, k);
      // bench Z-up -> three.js Y-up
      camera.position.copy(camPos).applyMatrix4(world.matrixWorld);
      controls.target.copy(camTarget).applyMatrix4(world.matrixWorld);
    }
    // shadow camera follows the workpiece
    const tgt = controls.target;
    key.position.set(tgt.x + 0.6, tgt.y + 1.4, tgt.z + 0.5); key.target.position.copy(tgt);
    const sc = key.shadow.camera; const r = Math.max(0.25, camera.position.distanceTo(tgt) * 0.8);
    sc.left = -r; sc.right = r; sc.top = r; sc.bottom = -r; sc.near = 0.05; sc.far = 4; sc.updateProjectionMatrix();
    return moving;
  }

  // ---------------------------------------------------------------- UI glue
  const stepEls = [...document.querySelectorAll('.build-step[data-step]')];
  function markStep(st) {
    for (const el of stepEls) el.classList.toggle('is-active', el.dataset.step === st.id);
  }
  let lastAction = null;
  function markAction(i) {
    const key = cur.st.id + ':' + i; if (key === lastAction) return; lastAction = key;
    const el = stepEls.find(x => x.dataset.step === cur.st.id);
    for (const s of stepEls) s.querySelectorAll('.build-actions li').forEach(li => li.classList.remove('is-current'));
    if (el && i >= 0) el.querySelectorAll('.build-actions li')[i]?.classList.add('is-current');
  }
  function updatePlayButton() {
    btnPlay.setAttribute('aria-label', cur?.playing ? 'Pause' : 'Play');
    btnPlay.dataset.state = cur?.playing ? 'playing' : 'paused';
  }
  btnPlay.addEventListener('click', () => {
    if (!cur) return;
    if (!cur.playing && cur.t >= cur.tl.total - 0.05) cur.t = 0;
    cur.playing = !cur.playing; updatePlayButton();
  });
  btnPrev.addEventListener('click', () => go(-1));
  btnNext.addEventListener('click', () => go(1));
  btnCam?.addEventListener('click', () => { autoCam = true; btnCam.setAttribute('aria-pressed', 'true'); if (cur) cur.cam = null; });
  scrub.addEventListener('input', () => { if (!cur) return; cur.t = parseFloat(scrub.value); cur.playing = false; updatePlayButton(); evaluate(cur.t); });
  function go(delta) {
    if (!cur) return;
    const next = steps[cur.st.index + delta]; if (!next) return;
    scrollToStep(next.id);
    loadStep(next, { autoplay: true });
  }
  function scrollToStep(id) {
    const el = stepEls.find(x => x.dataset.step === id);
    if (el) { programmaticScroll = performance.now(); el.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' }); }
  }
  let programmaticScroll = 0;
  for (const el of stepEls) {
    el.querySelectorAll('.build-actions li').forEach((li, i) => {
      li.tabIndex = 0;
      const seek = async () => {
        const st = byId[el.dataset.step];
        if (!cur || cur.st !== st) await loadStep(st, { autoplay: false });
        const it = cur.tl.items[i]; cur.t = Math.max(0, it.t0 - 0.05); cur.playing = true; updatePlayButton(); cur.cam = null; autoCam = true;
      };
      li.addEventListener('click', seek);
      li.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); seek(); } });
    });
    el.querySelector('.build-play')?.addEventListener('click', () => { const st = byId[el.dataset.step]; loadStep(st, { autoplay: true }); });
  }
  // the step under the reading line becomes the active one. Beside the steps the line sits at 40 % of the
  // viewport; when the player is stacked above the steps (narrow screens) it sits just below the player.
  if (!stillMode) {
    const playerEl = root.querySelector('.build-player');
    let timer = 0;
    const sync = () => {
      timer = 0;
      if (performance.now() - programmaticScroll < 1200) return;
      const pr = playerEl.getBoundingClientRect();
      const fr = stepEls[0]?.getBoundingClientRect();
      const stacked = fr && pr.left < fr.right - 1 && pr.right > fr.left + 1;
      const y = stacked ? Math.max(pr.bottom, 0) + (innerHeight - Math.max(pr.bottom, 0)) * 0.25 : innerHeight * 0.4;
      let best = null, bestD = Infinity;
      for (const el of stepEls) {
        const r = el.getBoundingClientRect();
        const d = r.top <= y && r.bottom >= y ? 0 : Math.min(Math.abs(r.top - y), Math.abs(r.bottom - y));
        if (d < bestD) { bestD = d; best = el; }
      }
      // only once the steps are on screen
      if (!best || bestD > innerHeight * 0.5) return;
      const st = byId[best.dataset.step];
      if (st && (!cur || cur.st !== st)) loadStep(st, { autoplay: true });
    };
    addEventListener('scroll', () => { clearTimeout(timer); timer = setTimeout(sync, 160); }, { passive: true });
  }
  document.addEventListener('keydown', e => {
    if (e.target.closest('input, select, textarea')) return;
    if (e.key === 'ArrowRight' && e.altKey) go(1);
    if (e.key === 'ArrowLeft' && e.altKey) go(-1);
  });

  // ---------------------------------------------------------------- loop
  function resize() {
    const w = stage.clientWidth, h = stage.clientHeight;
    renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
    if (composer) { composer.setPixelRatio(renderer.getPixelRatio()); composer.setSize(w, h); }
    if (typeof wake === "function") wake();
  }
  new ResizeObserver(resize).observe(stage); resize();
  let last = performance.now();
  let visibleOnScreen = true;
  new IntersectionObserver(([e]) => { visibleOnScreen = e.isIntersecting; if (visibleOnScreen) wake(); }).observe(stage);
  controls.addEventListener('change', () => wake());
  root.addEventListener('pointerdown', () => wake(), { passive: true });
  root.addEventListener('wheel', () => wake(), { passive: true });
  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    if (cur && visibleOnScreen && !frozen) {
      if (cur.playing) {
        cur.t += dt * parseFloat(speedSel?.value || '1');
        if (cur.t >= cur.tl.total) { cur.t = cur.tl.total; cur.playing = false; updatePlayButton(); }
        evaluate(cur.t);
      }
      if (applyCamera(dt)) wake();
      if (controls.update()) wake();
      if (cur.playing || dirty > 1) { drawFast(); dirty = cur.playing ? 2 : dirty - 1; }
      else if (dirty === 1) { draw(); dirty = 0; }
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  // ---------------------------------------------------------------- stills (used to render the print images)
  // the print renders below set the camera themselves; the live loop must not move it in between
  let frozen = false;
  window.primusBuild = {
    steps: steps.map(s => s.id),
    async show(id, frac = 1, view = null) {
      const st = byId[id];
      await loadStep(st, { autoplay: false });
      const t = frac >= 1 ? cur.tl.total : cur.tl.total * frac;
      cur.t = t; autoCam = true; evaluate(t, true);
      if (view) { camGoal.pos.copy(camGoal.target).addScaledVector(V(view).normalize(), camGoal.pos.distanceTo(camGoal.target)); }
      camPos.copy(camGoal.pos); camTarget.copy(camGoal.target);
      applyCamera(1); controls.update(); draw();
      return true;
    },
    async explode(id) {
      // every new part of the step shown at 35 % of its travel: an exploded view of the step
      const st = byId[id];
      await loadStep(st, { autoplay: false });
      const items = cur.tl.items;
      const tEnd = cur.tl.total;
      const s0 = startStates[st.id];
      cur.t = tEnd; evaluate(tEnd, true);
      const sEnd = cur.boundaries[cur.boundaries.length - 1].state;
      const pl = cur.boundaries[cur.boundaries.length - 1].place;
      const W = new THREE.Matrix4().makeRotationFromQuaternion(Q(sEnd.orient));
      const box = new THREE.Box3();
      for (const it of items) for (const e of it.a.parts || []) {
        const p = cur.asset.parts[e.id]; if (!p) continue;
        const g = sEnd.placed[e.id];
        const sh = pl.shift[g ?? ''] || pl.shift[''];
        const M = new THREE.Matrix4().makeTranslation(sh.x, sh.y, sh.z).multiply(W).multiply(groupMatrix(sEnd.stations[g], groupCenter(cur.asset, sEnd.placed, g, st.scope)));
        partOffset(it.a.type, e, it.a, 0.32, off);
        // a part that came in from above before the piece was turned over would now explode into the bench:
        // send it the other way
        const dz = new THREE.Vector3(off.t.x, off.t.y, off.t.z).transformDirection(M).z;
        if (dz < -0.3 && (it.a.type === 'place' || it.a.type === 'nut')) off.t.multiplyScalar(-1);
        p.obj.matrix.copy(M).multiply(new THREE.Matrix4().makeTranslation(off.t.x, off.t.y, off.t.z));
        box.union(p.box.clone().applyMatrix4(p.obj.matrix));
      }
      work.updateMatrixWorld(true);
      for (const k in toolKit) toolKit[k].visible = false; guideLine.visible = false; caption.hidden = true;
      if (!box.isEmpty()) {
        // frame the parts this step adds, with a little of the workpiece around them
        const size = Math.max(box.getSize(new THREE.Vector3()).length() * 1.15, 0.15);
        const target = box.getCenter(new THREE.Vector3());
        const dist = size / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))) * 1.1;
        camPos.copy(target).addScaledVector(cameraDir(null), dist); camTarget.copy(target);
        camGoal = { pos: camPos.clone(), target: camTarget.clone() };
        camera.position.copy(camPos).applyMatrix4(world.matrixWorld); controls.target.copy(camTarget).applyMatrix4(world.matrixWorld);
        camera.lookAt(controls.target); applyCamera(0);
      }
      draw();
      return { min: box.min.toArray(), max: box.max.toArray() };
    },
    // black-and-white line drawing of actions [k0, k1) of a step, for the printable manual
    async lineArt(id, k0, k1, w = 2400, h = 1700) {
      frozen = true;
      const st = byId[id];
      await loadStep(st, { autoplay: false });
      const items = cur.tl.items;
      const tK = items[k1 - 1].t1 + 0.05;
      cur.t = tK; evaluate(tK, true);
      const S = cur.boundaries[k1].state, pl = cur.boundaries[k1].place;
      const W = new THREE.Matrix4().makeRotationFromQuaternion(Q(S.orient));
      const matOf = (g) => {
        const sh = pl.shift[g ?? ''] || pl.shift[''];
        return new THREE.Matrix4().makeTranslation(sh.x, sh.y, sh.z).multiply(W).multiply(groupMatrix(S.stations[g], groupCenter(cur.asset, S.placed, g, st.scope)));
      };
      const involved = new Set(); const fresh = new Map(); let turned = false;
      for (let k = k0; k < k1; k++) {
        const a = st.actions[k];
        if (a.type === 'orient' || a.type === 'move') { turned = true; involved.add(a.type === 'move' ? a.group : null); continue; }
        if (a.type === 'join') { involved.add(a.into || null); continue; }
        involved.add(a.at || null);
        for (const e of a.parts || []) fresh.set(e.id, { e, a });
      }
      const joins = st.actions.slice(k0, k1).filter(a => a.type === 'join');
      const joinOf = {};
      for (const a of joins) {
        const before = cur.boundaries[st.actions.indexOf(a)].state;
        for (const [pid, g] of Object.entries(before.placed)) if (g === a.group) joinOf[pid] = a;
      }
      const vis = new Set(Object.entries(S.placed).filter(([pid, g]) => involved.has(g ?? null)).map(([pid]) => pid));
      const arrows = []; const box = new THREE.Box3(), ctx = new THREE.Box3();
      const center = (p, M) => p.center.clone().applyMatrix4(M);
      for (const p of Object.values(cur.asset.parts)) {
        p.obj.visible = vis.has(p.id);
        if (!p.obj.visible) continue;
        const g = S.placed[p.id];
        const M = matOf(g);
        let X = M;
        const f = fresh.get(p.id), j = joinOf[p.id];
        if (f) {
          const d = (f.e.d ? V(f.e.d) : (f.a.d ? V(f.a.d) : new THREE.Vector3(0, 0, 1))).normalize();
          let dist = f.a.dist ?? 0;
          if (f.a.type === 'screw') dist = dist || Math.max(0.014, (f.e.L || 0.01) * 1.5);
          else if (f.a.type === 'insert') dist = dist || 0.02;
          else if (f.a.type === 'nut') dist = dist || 0.022;
          else dist = dist || 0.05;
          dist *= f.a.type === 'place' ? 0.8 : 1.0;
          X = M.clone().multiply(new THREE.Matrix4().makeTranslation(d.x * dist, d.y * dist, d.z * dist));
          const kind = f.a.type === 'place' ? 'arrow' : 'dash';
          if (kind === 'arrow' || fresh.size <= 24) arrows.push({ kind, from: center(p, X), to: center(p, M), size: p.box.getSize(new THREE.Vector3()).length() });
        } else if (j && j.d) {
          const dist = (j.dist || 0.07) * 0.9;
          const dir = V(j.d).transformDirection(matOf(j.into || null));
          X = new THREE.Matrix4().makeTranslation(dir.x * dist, dir.y * dist, dir.z * dist).multiply(M);
        }
        p.obj.matrix.copy(X); p.obj.userData.newInPanel = !!(f || j);
        const b = p.box.clone().applyMatrix4(X);
        if (f || j) box.union(b); else ctx.union(b);
      }
      // one arrow per joined sub-assembly
      for (const a of joins) {
        if (!a.d) continue;
        const ids = Object.keys(joinOf).filter(pid => joinOf[pid] === a && vis.has(pid));
        const bb = new THREE.Box3(); for (const pid of ids) bb.union(cur.asset.parts[pid].box.clone().applyMatrix4(cur.asset.parts[pid].obj.matrix));
        if (bb.isEmpty()) continue;
        const c = bb.getCenter(new THREE.Vector3());
        const dir = V(a.d).transformDirection(matOf(a.into || null));
        const dist = (a.dist || 0.07) * 0.9;
        arrows.push({ kind: 'arrow', from: c.clone(), to: c.clone().addScaledVector(dir, -dist), size: bb.getSize(new THREE.Vector3()).length() });
      }
      work.updateMatrixWorld(true);
      // frame: the new parts, plus the workpiece when it is not much larger
      // frame the whole sub-assembly when it is bench-sized, otherwise the region around the new parts
      const frameBox = box.isEmpty() ? ctx.clone() : box.clone();
      if (!ctx.isEmpty() && !box.isEmpty()) {
        const u = box.clone().union(ctx);
        const bd = box.getSize(new THREE.Vector3()).length();
        if (u.getSize(new THREE.Vector3()).length() <= 0.45) frameBox.copy(u);
        else frameBox.expandByScalar(Math.max(bd * 0.35, (0.14 - bd) / 2, 0));
      }
      if (frameBox.getSize(new THREE.Vector3()).length() < 0.05) frameBox.expandByScalar(0.02);
      return renderLine(frameBox, arrows, turned, w, h, cameraDir(null));
    },
    // a single part on its own, for the parts lists of the manual
    async partIcon(id, w = 600, h = 600) {
      frozen = true;
      const asset = Object.values(assets).find(a => a.parts[id]) || await loadAsset(id.match(/^OpenQDD_Actuator_reduced|^lower_new_1_OpenQDD|Fixadores_atuador_da_roda/) ? 'actuator' : 'robot');
      for (const a of Object.values(assets)) a.group.visible = a === asset;
      for (const p of Object.values(asset.parts)) p.obj.visible = p.id === id;
      const p = asset.parts[id]; p.obj.matrix.identity(); p.obj.userData.newInPanel = false; work.updateMatrixWorld(true);
      const b = p.box.clone();
      // look along the part's thinnest axis a little, so plates read as plates and screws as screws
      return renderLine(b, [], false, w, h, new THREE.Vector3(0.55, -0.85, 0.6).normalize(), 0.92, 1.0);
    },
    // a clean render of the main assembly at the end of a step: plain floor with a soft shadow, no bench
    async beauty(id, w = 1280, h = 800, dir = [0.78, -0.92, 0.42], margin = 1.0) {
      frozen = true;
      const st = byId[id];
      await loadStep(st, { autoplay: false });
      cur.t = cur.tl.total; evaluate(cur.t, true);
      const S = cur.boundaries[st.actions.length].state;
      const box = new THREE.Box3();
      for (const p of Object.values(cur.asset.parts)) {
        p.obj.visible = p.id in S.placed && S.placed[p.id] == null;
        if (p.obj.visible) box.union(p.box.clone().applyMatrix4(p.obj.matrix));
      }
      work.updateMatrixWorld(true);
      scene.updateMatrixWorld(true);
      bench.visible = false; tools.visible = false; guideLine.visible = false; caption.hidden = true;
      const floor = new THREE.Mesh(new THREE.PlaneGeometry(6, 6), new THREE.ShadowMaterial({ opacity: 0.22 }));
      floor.receiveShadow = true; floor.position.z = box.min.z; world.add(floor);
      const bg = scene.background; scene.background = new THREE.Color(0xf1f0ec);
      const size = box.getSize(new THREE.Vector3()).length() * margin;
      const target = box.getCenter(new THREE.Vector3());
      const d = V(dir).normalize();
      const dist = size / 2 / Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) / Math.min(1, w / h) * 0.95;
      renderer.setSize(w, h, false); camera.aspect = w / h; camera.near = 0.01; camera.far = 30; camera.updateProjectionMatrix();
      if (composer) { composer.setPixelRatio(1); composer.setSize(w, h); }
      camera.position.copy(target.clone().addScaledVector(d, dist)).applyMatrix4(world.matrixWorld);
      camera.lookAt(target.clone().applyMatrix4(world.matrixWorld));
      const sc = key.shadow.camera; const r = size * 0.9;
      key.position.copy(target.clone().add(new THREE.Vector3(0.6, -0.4, 1.4).multiplyScalar(size)).applyMatrix4(world.matrixWorld));
      key.target.position.copy(target.clone().applyMatrix4(world.matrixWorld)); key.target.updateMatrixWorld();
      sc.left = -r; sc.right = r; sc.top = r; sc.bottom = -r; sc.near = 0.01; sc.far = size * 5; sc.updateProjectionMatrix();
      if (renderer.compileAsync) await renderer.compileAsync(scene, camera);
      draw(); draw();
      const url = renderer.domElement.toDataURL('image/png');
      world.remove(floor); scene.background = bg; bench.visible = true;
      return url;
    },
    // the finished main assembly at the end of a step, without the bench
    async overview(id, w = 2400, h = 1700) {
      frozen = true;
      const st = byId[id];
      await loadStep(st, { autoplay: false });
      cur.t = cur.tl.total; evaluate(cur.t, true);
      const S = cur.boundaries[st.actions.length].state;
      const box = new THREE.Box3();
      for (const p of Object.values(cur.asset.parts)) {
        p.obj.visible = p.id in S.placed && S.placed[p.id] == null; p.obj.userData.newInPanel = false;
        if (p.obj.visible) box.union(p.box.clone().applyMatrix4(p.obj.matrix));
      }
      work.updateMatrixWorld(true);
      return renderLine(box, [], false, w, h, new THREE.Vector3(0.75, -0.95, 0.5).normalize(), 1.05);
    },
  };
  let LA = null;
  async function renderLine(frameBox, arrows, turned, w, h, dir, margin = 1.1, lineW = 1.6) {
    scene.updateMatrixWorld(true);
    bench.visible = false; tools.visible = false; guideLine.visible = false; caption.hidden = true;
    if (!LA || LA.w !== w || LA.h !== h) {
      const rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType });
      rt.depthTexture = new THREE.DepthTexture(w, h); rt.depthTexture.type = THREE.FloatType;
      const mat = new THREE.ShaderMaterial({
        uniforms: { tN: { value: rt.texture }, tD: { value: rt.depthTexture }, texel: { value: new THREE.Vector2(1 / w, 1 / h) }, near: { value: 0.01 }, far: { value: 10 }, lw: { value: 1.6 } },
        vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
        fragmentShader: `uniform sampler2D tN; uniform sampler2D tD; uniform vec2 texel; uniform float near; uniform float far; uniform float lw; varying vec2 vUv;
          float lin(float d){ float z = d * 2.0 - 1.0; return 2.0 * near * far / (far + near - z * (far - near)); }
          float edgeAt(vec4 c, float dc, vec2 o){
            vec4 s = texture2D(tN, vUv + o); float ds = lin(texture2D(tD, vUv + o).x);
            bool bc = abs(c.a) < 0.5; bool bs = abs(s.a) < 0.5;
            if (bc && bs) return 0.0;
            if (bc != bs) return 1.0;
            if (abs(abs(c.a) - abs(s.a)) > 0.5) return 1.0;
            if (abs(dc - ds) > 0.0015 + 0.012 * dc) return 1.0;
            vec3 n1 = c.rgb * 2.0 - 1.0; vec3 n2 = s.rgb * 2.0 - 1.0;
            return dot(n1, n2) < 0.80 ? 0.9 : 0.0;
          }
          void main(){
            vec4 c = texture2D(tN, vUv); float dc = lin(texture2D(tD, vUv).x);
            vec2 t = texel * lw; float e = 0.0;
            e = max(e, edgeAt(c, dc, vec2( t.x, 0.0))); e = max(e, edgeAt(c, dc, vec2(-t.x, 0.0)));
            e = max(e, edgeAt(c, dc, vec2(0.0,  t.y))); e = max(e, edgeAt(c, dc, vec2(0.0, -t.y)));
            e = max(e, edgeAt(c, dc, vec2( t.x,  t.y)) * 0.8); e = max(e, edgeAt(c, dc, vec2(-t.x, -t.y)) * 0.8);
            e = max(e, edgeAt(c, dc, vec2( t.x, -t.y)) * 0.8); e = max(e, edgeAt(c, dc, vec2(-t.x,  t.y)) * 0.8);
            float fill = abs(c.a) < 0.5 ? 1.0 : (c.a < 0.0 ? 0.88 : 1.0);
            gl_FragColor = vec4(vec3(fill * (1.0 - e)), 1.0);
          }`,
        toneMapped: false, depthTest: false, depthWrite: false,
      });
      const qs = new THREE.Scene(); qs.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat));
      LA = { w, h, rt, mat, qs, qc: new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1), mats: new Map() };
    }
    // swap every visible mesh to a normal + part-id material; new parts get a negative id (light grey fill)
    const swapped = [];
    let n = 1;
    for (const a of Object.values(assets)) for (const p of Object.values(a.parts)) {
      if (!p.obj.visible || !a.group.visible) continue;
      const pid = n++;
      const isNew = p.obj.userData.newInPanel;
      p.obj.traverse(m => {
        if (!m.isMesh) return;
        swapped.push([m, m.material]);
        m.material = new THREE.ShaderMaterial({
          uniforms: { pid: { value: isNew ? -pid : pid } },
          vertexShader: 'varying vec3 vN; void main(){ vN = normalize(normalMatrix * normal); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
          fragmentShader: 'uniform float pid; varying vec3 vN; void main(){ vec3 nn = normalize(vN); if (!gl_FrontFacing) nn = -nn; gl_FragColor = vec4(nn * 0.5 + 0.5, pid); }',
          side: THREE.DoubleSide,
        });
      });
    }
    const bg = scene.background, env = scene.environment;
    scene.background = null; scene.environment = null;
    // shaders compile in parallel: wait for them, or the first drawing comes out empty. Nothing may touch the
    // camera or the canvas size after this await, so both are set afterwards.
    if (renderer.compileAsync) { await renderer.compileAsync(scene, camera); await renderer.compileAsync(LA.qs, LA.qc); }
    scene.updateMatrixWorld(true);
    // camera framing the box from direction dir: fit the box corners on screen, not its bounding sphere
    const size = Math.max(frameBox.getSize(new THREE.Vector3()).length(), 0.03);
    const target = frameBox.getCenter(new THREE.Vector3());
    const aspect = w / h;
    const tanV = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2), tanH = tanV * aspect;
    const fwd = dir.clone().negate().normalize();
    const upW = new THREE.Vector3(0, 0, 1);
    const right = new THREE.Vector3().crossVectors(fwd, upW).normalize();
    const up = new THREE.Vector3().crossVectors(right, fwd).normalize();
    let dist = 0;
    for (let i = 0; i < 8; i++) {
      const c = new THREE.Vector3(i & 1 ? frameBox.max.x : frameBox.min.x, i & 2 ? frameBox.max.y : frameBox.min.y, i & 4 ? frameBox.max.z : frameBox.min.z).sub(target);
      const x = Math.abs(c.dot(right)) * margin, y = Math.abs(c.dot(up)) * margin, z = c.dot(fwd);
      dist = Math.max(dist, x / tanH - z, y / tanV - z);
    }
    dist = Math.max(dist, size * 0.6);
    // refine on the parts themselves: their boxes (cut to the frame) projected on screen, centred and scaled to fit
    const pts = [];
    for (const a of Object.values(assets)) for (const p of Object.values(a.parts)) {
      if (!p.obj.visible || !a.group.visible) continue;
      const ib = p.box.clone().applyMatrix4(p.obj.matrix).intersect(frameBox);
      if (ib.isEmpty()) continue;
      for (let i = 0; i < 8; i++) pts.push(new THREE.Vector3(i & 1 ? ib.max.x : ib.min.x, i & 2 ? ib.max.y : ib.min.y, i & 4 ? ib.max.z : ib.min.z));
    }
    const place = () => {
      camera.position.copy(target.clone().addScaledVector(dir, dist)).applyMatrix4(world.matrixWorld); camera.aspect = aspect;
      camera.near = Math.max(0.002, dist - size * 1.5); camera.far = dist + size * 1.5; camera.updateProjectionMatrix();
      camera.lookAt(target.clone().applyMatrix4(world.matrixWorld)); camera.updateMatrixWorld(true);
    };
    place();
    for (let it = 0; it < 4 && pts.length; it++) {
      let mnx = 9, mxx = -9, mny = 9, mxy = -9;
      for (const q of pts) { const c = q.clone().applyMatrix4(world.matrixWorld).project(camera); mnx = Math.min(mnx, c.x); mxx = Math.max(mxx, c.x); mny = Math.min(mny, c.y); mxy = Math.max(mxy, c.y); }
      const cx = (mnx + mxx) / 2, cy = (mny + mxy) / 2, ext = Math.max((mxx - mnx) / 2, (mxy - mny) / 2);
      target.addScaledVector(right, cx * tanH * dist).addScaledVector(up, cy * tanV * dist);
      dist *= Math.max(0.2, ext * margin);
      place();
    }
    LA.mat.uniforms.near.value = camera.near; LA.mat.uniforms.far.value = camera.far; LA.mat.uniforms.lw.value = lineW;
    renderer.setSize(w, h, false);
    for (let pass = 0; pass < 1; pass++) {
      renderer.setRenderTarget(LA.rt); renderer.setClearColor(0x000000, 0); renderer.clear();
      renderer.render(scene, camera);
      renderer.setRenderTarget(null); renderer.setClearColor(0xffffff, 1);
      renderer.render(LA.qs, LA.qc);
    }
    for (const [m, mat] of swapped) { m.material.dispose(); m.material = mat; }
    scene.background = bg; scene.environment = env;
    // arrows and the turn-over sign on a 2D canvas over the drawing
    const c2 = document.createElement('canvas'); c2.width = w; c2.height = h;
    const x = c2.getContext('2d'); x.drawImage(renderer.domElement, 0, 0, w, h);
    const proj = (v) => { const p = v.clone().applyMatrix4(world.matrixWorld).project(camera); return [(p.x + 1) / 2 * w, (1 - p.y) / 2 * h]; };
    x.strokeStyle = '#000'; x.fillStyle = '#000'; x.lineCap = 'round';
    const lw = Math.max(3, w / 600);
    for (const ar of arrows) {
      let [x0, y0] = proj(ar.from), [x1, y1] = proj(ar.to);
      const L = Math.hypot(x1 - x0, y1 - y0); if (L < 12) continue;
      const ux = (x1 - x0) / L, uy = (y1 - y0) / L;
      if (ar.kind === 'dash') {
        x.setLineDash([lw * 3, lw * 2.4]); x.lineWidth = lw * 0.7;
        x.beginPath(); x.moveTo(x0, y0); x.lineTo(x1, y1); x.stroke(); x.setLineDash([]);
        continue;
      }
      // arrow in the gap between the part and its place, beside the line of travel
      const a0 = 0.18, a1 = 0.72;
      const sx = x0 + ux * L * a0, sy = y0 + uy * L * a0, ex = x0 + ux * L * a1, ey = y0 + uy * L * a1;
      x.lineWidth = lw * 1.2; x.beginPath(); x.moveTo(sx, sy); x.lineTo(ex, ey); x.stroke();
      const hl = lw * 7, hw = lw * 4.2;
      x.beginPath(); x.moveTo(ex + ux * hl * 0.6, ey + uy * hl * 0.6);
      x.lineTo(ex - ux * hl * 0.4 - uy * hw, ey - uy * hl * 0.4 + ux * hw);
      x.lineTo(ex - ux * hl * 0.4 + uy * hw, ey - uy * hl * 0.4 - ux * hw); x.closePath(); x.fill();
    }
    if (turned) {
      const r = h * 0.055, cx = w * 0.06 + r, cy = h * 0.07 + r;
      x.lineWidth = lw * 1.3; x.beginPath(); x.arc(cx, cy, r, Math.PI * 0.15, Math.PI * 1.65); x.stroke();
      const ang = Math.PI * 1.65, hx = cx + r * Math.cos(ang), hy = cy + r * Math.sin(ang);
      x.beginPath(); x.moveTo(hx + lw * 5, hy - lw * 1); x.lineTo(hx - lw * 2, hy - lw * 5); x.lineTo(hx - lw * 1.5, hy + lw * 4); x.closePath(); x.fill();
    }
    return c2.toDataURL('image/png');
  }
  // start with the first step (or the one in the URL hash)
  const startId = (location.hash.match(/^#step-(.+)$/) || [])[1];
  // it starts playing once the player is on screen; with reduced motion it shows the finished step instead
  if (!stillMode) {
    await loadStep(byId[startId] || steps[0], { autoplay: true });
    if (reduced) { cur.t = cur.tl.total; evaluate(cur.t, true); }
  }
}

// ---------------------------------------------------------------- bench and tools
function makeBench() {
  const g = new THREE.Group();
  // cutting mat: dark green with a 10 mm grid, heavier lines every 50 mm
  const c = document.createElement('canvas'); c.width = c.height = 1024;
  const x = c.getContext('2d');
  x.fillStyle = '#2f5d4e'; x.fillRect(0, 0, 1024, 1024);
  for (let i = 0; i <= 10; i++) {
    const p = Math.round(i * 102.4);
    x.strokeStyle = i % 5 === 0 ? 'rgba(235,240,230,0.55)' : 'rgba(235,240,230,0.22)';
    x.lineWidth = i % 5 === 0 ? 3 : 1.5;
    x.beginPath(); x.moveTo(p, 0); x.lineTo(p, 1024); x.stroke();
    x.beginPath(); x.moveTo(0, p); x.lineTo(1024, p); x.stroke();
  }
  const tex = new THREE.CanvasTexture(c); tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  const W = 2.4, H = 1.7;
  tex.repeat.set(W / 0.1, H / 0.1);
  const mat = new THREE.Mesh(new THREE.PlaneGeometry(W, H), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.9, metalness: 0 }));
  mat.receiveShadow = true; mat.position.z = -0.0005;
  const desk = new THREE.Mesh(new THREE.PlaneGeometry(8, 8), new THREE.MeshStandardMaterial({ color: 0xb69b7c, roughness: 0.75 }));
  desk.receiveShadow = true; desk.position.z = -0.002;
  g.add(desk, mat);
  return g;
}
function makeTools() {
  const steel = new THREE.MeshStandardMaterial({ color: 0x2b2d31, metalness: 0.85, roughness: 0.35 });
  const chrome = new THREE.MeshStandardMaterial({ color: 0xc9ccd1, metalness: 1, roughness: 0.2 });
  const grip = new THREE.MeshStandardMaterial({ color: 0xc2410c, roughness: 0.6 });
  const black = new THREE.MeshStandardMaterial({ color: 0x1d1d1f, roughness: 0.7 });
  // hex key (2.5 mm scale; scaled per screw): short leg along +Z from the tip, long leg along +X
  const hex = new THREE.Group();
  const a = 0.0025;
  const short = new THREE.Mesh(new THREE.CylinderGeometry(a / 1.732 * 1.15, a / 1.732 * 1.15, 0.02, 6), steel);
  short.rotation.x = Math.PI / 2; short.position.z = 0.01;
  const elbow = new THREE.Mesh(new THREE.SphereGeometry(a * 0.62, 12, 8), steel); elbow.position.z = 0.02;
  const long = new THREE.Mesh(new THREE.CylinderGeometry(a / 1.732 * 1.15, a / 1.732 * 1.15, 0.07, 6), steel);
  long.rotation.z = Math.PI / 2; long.position.set(0.035, 0, 0.02);
  hex.add(short, elbow, long);
  // phillips screwdriver along +Z
  const phillips = new THREE.Group();
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.002, 0.002, 0.08, 16), chrome); shaft.rotation.x = Math.PI / 2; shaft.position.z = 0.04;
  const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.012, 0.09, 24), grip); handle.rotation.x = Math.PI / 2; handle.position.z = 0.125;
  phillips.add(shaft, handle);
  // soldering iron with an insert tip
  const iron = new THREE.Group();
  const tip = new THREE.Mesh(new THREE.CylinderGeometry(0.0022, 0.0012, 0.012, 16), chrome); tip.rotation.x = Math.PI / 2; tip.position.z = 0.006;
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.0035, 0.0035, 0.05, 20), chrome); barrel.rotation.x = Math.PI / 2; barrel.position.z = 0.037;
  const ig = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.008, 0.08, 24), black); ig.rotation.x = Math.PI / 2; ig.position.z = 0.1;
  iron.add(tip, barrel, ig);
  for (const t of [hex, phillips, iron]) t.traverse(m => { if (m.isMesh) m.castShadow = true; });
  return { hex, phillips, iron };
}
