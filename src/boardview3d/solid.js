// boarddd/boardview3d: the 3D half of the board viewer: the board as a solid with its real faces, its parts by name, a net lit
// up on every layer, and the copper layers taken apart. createBoardView({ solid: createSolidView }) shows it beside the 2D.
import * as THREE from 'three';
import { buildBoard, canvasTexture, outlineGhost } from '../board/solid.js';
import { facePicture, FACE_LAYERS } from '../boardview/face.js';
import { loadBoardGLB } from '../models/boardglb.js';
import { loadGLB } from '../models/glb.js';
import { prepareModel } from '../models/prepare.js';
import { createViewer } from '../scene/viewer.js';
import { renderContent } from '../view2d/content.js';

const DEFAULT_THICKNESS = 1.6;
const CHOSEN = '#38a8ff';
const LIT = '#ffd23f';
/** Pin 1's dot, where the page sets no --bdv-pin: the color of the flat board's (boardview/style.js). */
const PIN1 = '#ff3ea5';
/** Taken apart all the way, the layers stand this share of the board's longer side apart in all. */
const SPREAD = 0.6;

/** A model as handed in ({ glb } | { object } | LoadedGLB) to something prepareModel() takes. */
async function loadModel({ glb = null, object = null, dracoLoader = null }) {
  if (object) return object;
  if (!glb) return null;
  // both loaders read any GLB; the board one also knows Draco and keeps instances by name
  const loaded = dracoLoader ? await loadBoardGLB(glb, { dracoLoader }) : await loadGLB(glb);
  return loaded.scene ? loaded : loaded.object;
}

/**
 * The 3D view in `host`.
 *   data, model   boardData(), boardModel()
 *   painter       createCopperPainter(model)
 *   renderer      a function that returns the Gerber renderer (or a promise of it)
 *   palette       the board's own colors
 *   models        { glb | object, dracoLoader? } or null, or a function that returns it or a promise (called once, now);
 *                 bodies are matched to the parts by name, else by place
 *   onPick(what)  { part } | { x, y, side } | { x, y, layer } | null
 *   onProblem(words)  a model that can't be read: the board is shown without it
 * Returns { viewer, ready, show(state), view(side), face(side), fit(), turn(right, up, closer), zoomTo({ ref, bounds }), setTheme(theme),
 * report(), destroy() }.
 */
export function createSolidView(host, { data, model, painter, renderer, palette = {}, models = null, theme = 'light', coarse = false, onPick = () => {}, onProblem = () => {} }) {
  const thickness = data.thickness_mm > 0 ? data.thickness_mm : DEFAULT_THICKNESS;
  const b = data.bounds;
  const size = Math.max(b.maxX - b.minX, b.maxY - b.minY);
  const layers = model.layers;
  let destroyed = false;
  let state = null;

  let pressed = null; // where on the page: a press through a hole hits nothing
  host.addEventListener('pointerup', (e) => { pressed = [e.clientX, e.clientY]; }, true);
  const viewer = createViewer(host, { theme, focusOnPick: false, onPick: (hit) => onPick(hit ? pickedAt(hit) : intoHole()) });
  const anisotropy = Math.min(8, viewer.renderer.capabilities.getMaxAnisotropy());

  // --- the board: a solid with punched holes, its faces from the same picture as everywhere
  const outline = data.outline ?? { board: [[b.minX, b.minY], [b.maxX, b.minY], [b.maxX, b.maxY], [b.minX, b.maxY]], cutouts: [] };
  const solid = buildBoard({ outline, holes: data.holes.map((h) => ({ ...h, diameter: h.d })), thickness, uvBounds: b, faces: { top: '#3a3f45', bottom: '#3a3f45' } });
  const edge = outlineGhost(outline, [0, thickness], { color: 0x8a96a2, opacity: 0.8 });
  const painted = { top: null, bottom: null };
  let paintedFor = '';
  let painting = Promise.resolve();
  const FULL = Math.min(coarse ? 2048 : 3072, Math.round(size * 70)); // pixels along the longer side
  const QUICK = 900;
  /** Both faces with the layers that are on, quickly first and then sharp; drawn again only when that changes. */
  function paintFaces(show) {
    const on = FACE_LAYERS.filter((k) => show[k]);
    const key = on.join();
    if (key === paintedFor) return painting;
    paintedFor = key;
    painting = (async () => {
      const order = state?.side === 'bottom' ? ['bottom', 'top'] : ['top', 'bottom'];
      const work = [...(FULL > QUICK * 1.5 ? order.map((side) => [side, QUICK]) : []), ...order.map((side) => [side, FULL])];
      for (const [side, maxPx] of work) {
        const canvas = await facePicture(renderer, data.faces[side], { bounds: b, show: on, palette, clip: false, pxPerMm: 1e3, maxPx });
        if (destroyed || key !== paintedFor) return;
        const texture = canvasTexture(canvas, { anisotropy });
        solid.setFaces({ [side]: texture });
        painted[side]?.dispose();
        painted[side] = texture;
        tint();
        viewer.requestRender();
        await new Promise((resolve) => { setTimeout(resolve); }); // let it be seen, and a press be heard, before the next
      }
    })().catch((error) => { paintedFor = ''; onProblem('The real board can’t be drawn here', error); });
    return painting;
  }
  const tint = () => { for (const side of ['top', 'bottom']) if (solid.materials[side].map) solid.materials[side].color.set(state?.net ? '#6b7178' : '#ffffff'); };

  // --- the parts: a body from the model, else a block of the height the list gives; nothing is made up
  const sides = { top: new THREE.Group(), bottom: new THREE.Group() };
  sides.top.name = 'parts-top';
  sides.bottom.name = 'parts-bottom';
  const bodies = new Map(); // ref -> [mesh]
  const heights = new Map(); // ref -> how far its body stands off its side of the board
  const covers = new Set(); // a shield, a lid: bodies over most of the board, which would hide it
  const COVERS = 0.5;
  const coversBoard = (box) => (box.max.x - box.min.x) * (box.max.y - box.min.y) > COVERS * (b.maxX - b.minX) * (b.maxY - b.minY);
  const block = new THREE.BoxGeometry(1, 1, 1);
  const blockMaterial = new THREE.MeshStandardMaterial({ color: '#a3a8ae', roughness: 1, metalness: 0 }); // a plain gray no real part has
  const plain = new Set(); // the parts shown as such a block
  function addBlocks() {
    for (const p of model.parts) {
      if (bodies.has(p.ref) || !p.fitted || !p.ring || !(p.height_mm > 0)) continue;
      const mesh = new THREE.Mesh(block, blockMaterial);
      const [a, c, d] = [p.ring[0], p.ring[1], p.ring[2]]; // its own box, turned as it lies: along a-c and c-d
      mesh.scale.set(Math.max(Math.hypot(c[0] - a[0], c[1] - a[1]), 0.05), Math.max(Math.hypot(d[0] - c[0], d[1] - c[1]), 0.05), p.height_mm);
      mesh.rotation.z = Math.atan2(c[1] - a[1], c[0] - a[0]);
      mesh.position.set((a[0] + d[0]) / 2, (a[1] + d[1]) / 2, p.side === 'top' ? thickness + p.height_mm / 2 : -p.height_mm / 2);
      Object.assign(mesh.userData, { ref: p.ref, orig: blockMaterial });
      sides[p.side].add(mesh);
      bodies.set(p.ref, [mesh]);
      plain.add(p.ref);
      if (coversBoard({ min: { x: p.bounds.minX, y: p.bounds.minY }, max: { x: p.bounds.maxX, y: p.bounds.maxY } })) covers.add(p.ref);
      heights.set(p.ref, p.height_mm);
    }
  }
  /** A body the model itself marks as a box of the part's size (`extras.size_only` of its node), not its shape. */
  const sizeOnly = (o) => { let marked = false; o.traverse((n) => { marked ||= n.userData.size_only === true; }); return marked; };
  let prepared = null;
  async function addModel() {
    const given = typeof models === 'function' ? await models() : models;
    const loaded = given && await loadModel(given);
    if (!loaded || destroyed) return;
    const placed = model.parts.filter((p) => p.x != null && p.y != null);
    prepared = prepareModel(loaded, placed.map((p) => ({ ref: p.ref, x: p.x, y: -p.y, side: p.side })), { boardSize: [b.maxX - b.minX, b.maxY - b.minY], boardOrigin: [b.minX, -b.maxY] });
    // the model's own board is not shown: ours is. Its parts stand on ours, whatever the model's thickness
    const lift = prepared.board ? thickness - prepared.board.thickness : 0;
    prepared.root.updateMatrixWorld(true);
    for (const side of Object.values(sides)) { side.position.z = 0; side.updateMatrixWorld(true); }
    for (const [ref, c] of prepared.comps) {
      const part = model.part(ref);
      const side = part.side;
      for (const o of c.objects) {
        sides[side].attach(o);
        if (side === 'top') o.position.z += lift;
        o.visible = part.fitted;
      }
      if (!part.fitted) continue;
      bodies.set(ref, c.meshes);
      if (c.objects.every(sizeOnly)) {
        plain.add(ref);
        for (const m of c.meshes) { m.material = blockMaterial; m.userData.orig = blockMaterial; }
      }
      if (coversBoard(c.box)) covers.add(ref);
      heights.set(ref, Math.max(0, side === 'top' ? c.box.max.z + lift - thickness : -c.box.min.z));
    }
    // bodies nobody could name are shown too, without a name
    for (const o of prepared.loose) {
      const side = new THREE.Box3().setFromObject(o).getCenter(new THREE.Vector3()).z > thickness / 2 ? 'top' : 'bottom';
      sides[side].attach(o);
      if (side === 'top') o.position.z += lift;
    }
  }

  // --- pin 1: a dot on top of the part
  const dots = new THREE.Group();
  const dotMaterial = new THREE.MeshBasicMaterial();
  // three.js leaves a color it can't read (oklch(), #rrggbbaa) as it was, with a word in the console: the default, then.
  const colorDots = () => dotMaterial.color.setStyle(PIN1).setStyle(getComputedStyle(host).getPropertyValue('--bdv-pin').trim() || PIN1);
  colorDots();
  const ball = new THREE.SphereGeometry(1, 14, 10);
  function addDots() {
    for (const p of model.parts) {
      if (!p.pin1 || !p.polar || !p.fitted || !p.bounds) continue;
      const { minX, maxX, minY, maxY } = p.bounds;
      const r = Math.min(Math.max(Math.min(maxX - minX, maxY - minY) * 0.045, 0.05), 0.25);
      const h = heights.get(p.ref) ?? 0;
      const dot = new THREE.Mesh(ball, dotMaterial);
      dot.scale.setScalar(r);
      // on the body, not beside it: the pad may lie past the part's edge
      const inside = (v, lo, hi) => (h ? Math.min(Math.max(v, lo + r), hi - r) : v);
      dot.position.set(inside(p.pin1[0], minX, maxX), inside(p.pin1[1], minY, maxY), p.side === 'top' ? thickness + h : -h);
      dot.userData.side = p.side;
      dot.raycast = () => {};
      dots.add(dot);
    }
  }

  // --- plates on the board: the chosen part and its kind, so that they show with no body too
  const plates = new THREE.Group();
  const plateMaterials = {
    chosen: new THREE.MeshBasicMaterial({ color: CHOSEN, transparent: true, opacity: 0.6, side: THREE.DoubleSide, depthWrite: false }),
    same: new THREE.MeshBasicMaterial({ color: CHOSEN, transparent: true, opacity: 0.3, side: THREE.DoubleSide, depthWrite: false }),
  };
  function layPlates() {
    for (const m of plates.children) m.geometry.dispose();
    plates.clear();
    for (const p of state.same.length ? state.same : state.part ? [state.part] : []) {
      if (!p.ring) continue;
      const plate = new THREE.Mesh(new THREE.ShapeGeometry(new THREE.Shape(p.ring.map(([x, y]) => new THREE.Vector2(x, y)))), p === state.part ? plateMaterials.chosen : plateMaterials.same);
      plate.position.z = p.side === 'top' ? thickness + 0.03 : -0.03;
      plate.userData.side = p.side;
      plate.raycast = () => {};
      plates.add(plate);
    }
  }

  // --- the copper: a sheet per layer, and one per layer for the net
  const sheetGeometry = new THREE.PlaneGeometry(b.maxX - b.minX, b.maxY - b.minY);
  const r2d = Math.min(60, (coarse ? 1400 : 2400) / size);
  async function sheetTexture(content) {
    const job = { rect: b, width: Math.max(1, Math.round((b.maxX - b.minX) * r2d)), height: Math.max(1, Math.round((b.maxY - b.minY) * r2d)), r: r2d };
    const { canvas } = await renderContent(content, job, renderer);
    return canvasTexture(canvas, { anisotropy });
  }
  const sheet = () => {
    const mesh = new THREE.Mesh(sheetGeometry, new THREE.MeshBasicMaterial({ transparent: true, side: THREE.DoubleSide, depthWrite: false, toneMapped: false }));
    mesh.position.set((b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2, 0);
    mesh.visible = false;
    return mesh;
  };
  const copper = layers.map(() => sheet());
  const net = layers.map(() => sheet());
  for (const m of net) { m.renderOrder = 5; m.raycast = () => {}; }
  let copperReady = null;
  const paintCopper = () => (copperReady ??= (async () => {
    for (let i = 0; i < layers.length; i += 1) {
      copper[i].material.map = await sheetTexture(painter.layer(layers[i], { rect: b }));
      if (destroyed) return;
      copper[i].material.needsUpdate = true;
    }
  })().catch((error) => { copperReady = null; onProblem('The copper can’t be drawn here', error); })); // asked for again: tried again
  let netShown = null;
  let netTurn = 0;
  async function paintNet(name) {
    if (name === netShown) return;
    netShown = name;
    netTurn += 1;
    const mine = netTurn;
    for (const m of net) m.visible = false;
    const on = name && model.net(name)?.layers;
    for (let i = 0; i < layers.length; i += 1) {
      net[i].userData.on = false;
      if (!on?.has(layers[i])) continue;
      const texture = await sheetTexture(painter.net(name, layers[i], { color: LIT, rect: b }));
      if (destroyed || mine !== netTurn) { texture.dispose(); return; }
      net[i].material.map?.dispose();
      net[i].material.map = texture;
      net[i].material.needsUpdate = true;
      net[i].userData.on = true;
    }
    arrange();
  }
  const vias = model.copper?.vias ?? [];
  const viaMesh = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.5, 0.5, 1, 12).rotateX(Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#d8c48a', roughness: 0.5, metalness: 0.2, transparent: true }), Math.max(1, vias.length));
  viaMesh.raycast = () => {};
  viaMesh.frustumCulled = false;

  /** Where everything stands: as built, or taken apart. */
  const apartOf = () => (state.look === 'xray' ? state.apart : 0);
  const heightOf = (i, apart) => {
    const n = Math.max(1, layers.length - 1);
    return thickness * (1 - i / n) + (n / 2 - i) * ((apart * size * SPREAD) / n);
  };
  let backdrop = null;
  function arrange() {
    if (!state || destroyed) return;
    const xray = state.look === 'xray';
    if (backdrop !== xray) { backdrop = xray; viewer.setBackground(xray ? ['#4a5057', '#23272b'] : 'theme'); } // colors on dark, as in 2D
    const apart = apartOf();
    const last = layers.length - 1;
    const up = layers.length ? heightOf(0, apart) - thickness : 0;
    const down = layers.length ? heightOf(last, apart) : 0;
    solid.group.visible = !xray;
    edge.visible = xray && apart === 0;
    layers.forEach((layer, i) => {
      const z = heightOf(i, apart);
      copper[i].position.z = z;
      copper[i].visible = xray && state.layers.includes(layer) && !!copper[i].material.map;
      copper[i].material.opacity = state.net ? 0.35 : 1;
      // as built only the outer layers can be seen; a hair off the face they lie on
      net[i].position.z = z + (i <= last / 2 ? 0.02 : -0.02);
      net[i].visible = !!net[i].userData.on && (xray ? state.layers.includes(layer) : i === 0 || i === last);
      net[i].material.depthTest = !xray;
    });
    sides.top.position.z = up;
    sides.bottom.position.z = down;
    for (const m of [...dots.children, ...plates.children]) {
      m.userData.home ??= m.position.z;
      m.position.z = m.userData.home + (m.userData.side === 'top' ? up : down);
    }
    dots.visible = state.show.pin1;
    // the vias, from their first layer to their last
    viaMesh.visible = xray && vias.length > 0;
    if (viaMesh.visible) {
      const place = new THREE.Matrix4();
      vias.forEach((v, k) => {
        const from = heightOf(Math.max(0, layers.indexOf(v.span[0])), apart);
        const to = heightOf(layers.indexOf(v.span[1]) < 0 ? last : layers.indexOf(v.span[1]), apart);
        const on = !state.net || v.net === state.net;
        const d = on ? (v.drill || v.diameter / 2) * (apart ? 0.8 : 1) : 0;
        place.makeScale(d, d, on ? Math.abs(from - to) || 0.01 : 0);
        place.setPosition(v.at[0], v.at[1], (from + to) / 2);
        viaMesh.setMatrixAt(k, place);
      });
      viaMesh.instanceMatrix.needsUpdate = true;
      viaMesh.material.color.set(state.net ? LIT : '#d8c48a');
      viaMesh.material.opacity = state.net ? 1 : apart ? 0.35 : 0.7;
      viaMesh.material.depthWrite = !!state.net;
    }
    viewer.requestRender();
  }

  // --- what a part looks like: itself, chosen, of the same kind, out of the way
  const made = new Map();
  const material = (color, opacity, glow) => {
    const key = `${color}|${opacity}|${glow}`;
    if (!made.has(key)) made.set(key, new THREE.MeshStandardMaterial({ color, transparent: opacity < 1, opacity, emissive: glow ? color : '#000000', emissiveIntensity: glow, roughness: 0.5, depthWrite: opacity === 1 }));
    return made.get(key);
  };
  function dress() {
    const on = state.net ? new Set(model.goesTo(state.net).map((g) => g.ref)) : null;
    const same = new Set(state.same.map((p) => p.ref));
    for (const [ref, meshes] of bodies) {
      const m = ref === state.part?.ref ? material(CHOSEN, state.pad ? 0.45 : 1, 0.45)
        : same.has(ref) ? material('#7cc4ff', 1, 0.15)
          : state.look === 'xray' ? material('#aab4bd', 0.25, 0)
            : on && !on.has(ref) ? material('#aab4bd', 0.22, 0) : null;
      const cover = covers.has(ref);
      const chosen = ref === state.part?.ref;
      for (const mesh of meshes) {
        mesh.material = cover && chosen && !state.show.cover ? material(CHOSEN, 0.35, 0.2) : m ?? mesh.userData.orig;
        mesh.visible = !cover || chosen || state.show.cover;
      }
    }
    sides.top.visible = state.show.parts !== false;
    sides.bottom.visible = state.show.parts !== false;
  }

  /** A press that went through the board: into a pad's hole it means the pad. */
  function intoHole() {
    if (!pressed || state.look === 'xray') return null;
    const { camera, canvas } = viewer;
    const r = canvas.getBoundingClientRect();
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(((pressed[0] - r.left) / r.width) * 2 - 1, 1 - ((pressed[1] - r.top) / r.height) * 2), camera);
    const side = camera.position.z > thickness / 2 ? 'top' : 'bottom';
    const { origin, direction } = ray.ray;
    const t = ((side === 'top' ? thickness : 0) - origin.z) / (direction.z || 1e-9);
    const [x, y] = [origin.x + t * direction.x, origin.y + t * direction.y];
    return t > 0 && model.outer[side] && model.copperAt(x, y, [model.outer[side]])?.kind === 'pad' ? { x, y, side } : null;
  }

  /** What was pressed: a part's body, a point of a face, or in the X-ray the first copper along the line of sight. */
  function pickedAt(hit) {
    if (state.look === 'xray') {
      const eye = viewer.camera.position;
      const [px, py, pz] = hit.point;
      const way = [px - eye.x, py - eye.y, pz - eye.z];
      const at = layers.map((layer, i) => ({ layer, t: (copper[i].position.z - eye.z) / (way[2] || 1e-9), on: copper[i].visible }))
        .filter((s) => s.on && s.t > 0).sort((p, q) => p.t - q.t);
      for (const s of at) {
        const [x, y] = [eye.x + way[0] * s.t, eye.y + way[1] * s.t];
        const found = model.copperAt(x, y, [s.layer], 0.1);
        if (found && found.kind !== 'zone') return { x, y, layer: s.layer };
      }
      if (hit.ref) return { part: hit.ref };
      for (const s of at) {
        const [x, y] = [eye.x + way[0] * s.t, eye.y + way[1] * s.t];
        if (model.copperAt(x, y, [s.layer])) return { x, y, layer: s.layer };
      }
      return null;
    }
    if (hit.ref) return { part: hit.ref };
    // on a face; or on the wall of a hole or the edge: then the side one looks at
    const [x, y, z] = hit.point;
    const side = z > thickness - 0.01 ? 'top' : z < 0.01 ? 'bottom' : viewer.camera.position.z > thickness / 2 ? 'top' : 'bottom';
    return { x, y, side };
  }

  viewer.add(solid.group, edge, sides.top, sides.bottom, plates, dots, ...copper, ...net, viaMesh);
  const parts = addModel().catch((error) => { onProblem('The 3D model can’t be read', error); }).then(() => {
    if (destroyed) return;
    addBlocks();
    addDots();
    if (state) { dress(); arrange(); }
  });

  let looked = false;
  const boardBox = () => new THREE.Box3(new THREE.Vector3(b.minX, b.minY, Math.min(0, layers.length ? heightOf(layers.length - 1, apartOf()) : 0)), new THREE.Vector3(b.maxX, b.maxY, Math.max(thickness, layers.length ? heightOf(0, apartOf()) : 0)));
  return {
    viewer,
    ready: parts,
    /** { side, look, layers, show, part, pad, net, same, apart }: what is on show now. Resolves once it is drawn. */
    async show(next) {
      const was = state;
      state = next;
      if (!looked) { looked = true; viewer.setView(next.side === 'bottom' ? 'isoBottom' : 'iso', { box: boardBox() }); }
      tint();
      dress();
      if (!was || was.part !== next.part || was.same !== next.same) layPlates();
      arrange();
      const work = [parts, paintNet(next.net).catch((error) => { netShown = null; onProblem('The net can’t be drawn here', error); })];
      if (next.look === 'xray') work.push(paintCopper()); else work.push(paintFaces(next.show));
      await Promise.all(work);
      arrange();
    },
    /** Straight from above or below. */
    view(side) { viewer.setView(side === 'bottom' ? 'bottom' : 'top', { box: boardBox() }); },
    /** Turned over when the side looked at is not this one; else left as it is. */
    face(side) {
      const seen = viewer.camera.position.z > thickness / 2 ? 'top' : 'bottom';
      if (seen !== side) viewer.setView(side === 'bottom' ? 'isoBottom' : 'iso', { box: boardBox() });
    },
    fit() { viewer.fit(null, boardBox()); },
    zoomTo({ ref = null, bounds = null }) {
      if (ref && bodies.has(ref)) { viewer.focus(ref, { frame: true, minSize: 6 }); return; }
      if (!bounds) return;
      const z = [heightOf(Math.max(0, layers.length - 1), apartOf()), heightOf(0, apartOf())];
      viewer.flyTo({ min: [bounds.minX, bounds.minY, Math.min(...z)], max: [bounds.maxX, bounds.maxY, Math.max(...z)] }, { minSize: 6 });
    },
    /** Turns the view by steps of 15 degrees (right, up), or changes the distance by a factor. */
    turn(right, up, closer = 1) {
      const { camera, controls } = viewer;
      const away = camera.position.clone().sub(controls.target).multiplyScalar(closer);
      const across = new THREE.Vector3().crossVectors(camera.up, away).normalize();
      if (right) { const by = new THREE.Quaternion().setFromAxisAngle(camera.up.clone().normalize(), (right * Math.PI) / 12); away.applyQuaternion(by); }
      if (up) { const by = new THREE.Quaternion().setFromAxisAngle(across, (-up * Math.PI) / 12); away.applyQuaternion(by); camera.up.applyQuaternion(by); }
      camera.position.copy(controls.target).add(away);
      camera.lookAt(controls.target);
      controls.update();
      viewer.requestRender();
    },
    setTheme(next) { viewer.setTheme(next); colorDots(); backdrop = null; if (state) arrange(); },
    /** Whether a part stands there as a plain block, for want of a model. */
    isBlock: (ref) => plain.has(ref),
    /** What was matched: { bodies, blocks, covers, method, unmatched } */
    report() {
      const boxes = [...plain].filter((ref) => prepared?.comps.has(ref)).length; // of the model's own
      return { bodies: (prepared?.comps.size ?? 0) - boxes, blocks: plain.size, covers: [...covers], method: prepared?.report.method ?? 'none', unmatched: prepared?.report.unmatched ?? [] };
    },
    destroy() {
      destroyed = true;
      for (const t of Object.values(painted)) t?.dispose();
      for (const m of made.values()) m.dispose();
      viewer.dispose({ content: true });
      solid.dispose();
    },
  };
}
