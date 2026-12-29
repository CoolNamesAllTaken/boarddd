// The board viewer in 3D: parts by name, presses on bodies and faces, a net on every layer, layers taken apart, blocks where
// there is no model, the frame with 3D, and the face sheet other pages lay under a part.
import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';
import { boardviewFrame } from '../../scripts/build-boardview-frame.mjs';
import { boardZip } from '../boardview/helper.mjs';

const shots = process.env.PW_SHOTS;
const shot = (page, name) => (shots ? page.screenshot({ path: `${shots}/${name}.png` }) : null);
const file = (path) => readFileSync(new URL(`../../${path}`, import.meta.url));

async function open(page, hash = {}) {
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`/test/browser/pages/boardview.html?3d#${new URLSearchParams({ dim: '3d', ...hash })}`);
  await page.waitForFunction(() => window.ready, null, { timeout: 90_000 });
  return errors;
}
/** Where a point of the board's space is on the page. */
const spot = (page, x, y, z) => page.evaluate(([a, b, c]) => {
  const { viewer } = view.solid;
  viewer.camera.updateMatrixWorld();
  const p = viewer.controls.target.clone().set(a, b, c).project(viewer.camera);
  const r = viewer.canvas.getBoundingClientRect();
  return { x: r.left + ((p.x + 1) / 2) * r.width, y: r.top + ((1 - p.y) / 2) * r.height };
}, [x, y, z]);
const state = (page) => page.evaluate(() => view.getState());
const press = async (page, x, y, z) => { const p = await spot(page, x, y, z); await page.mouse.click(p.x, p.y); };
/** The meshes of a part's body. */
const inScene = (page, fn, arg) => page.evaluate(`(async () => { await view.ready(); const { viewer } = view.solid; const all = []; viewer.content.traverse((o) => all.push(o)); return (${fn})(all, ${JSON.stringify(arg ?? null)}, viewer); })()`);

test('the parts stand on the board by name; a press on a body or a pad chooses it', async ({ page }) => {
  const errors = await open(page);
  const report = await page.evaluate(() => view.solid.report());
  expect(report).toMatchObject({ method: 'name', bodies: 11, blocks: 0 });
  await page.getByRole('button', { name: 'Top side' }).click(); // straight from above
  const u1 = await page.evaluate(() => { const { x, y } = view.model.part('U1'); return [x, y]; });
  await press(page, ...u1, 3.2);
  expect(await state(page)).toMatchObject({ part: 'U1', dim: '3d' });
  await expect(page.locator('.bdv-card h2')).toContainText('U1');
  const glow = await inScene(page, '(all) => [...new Set(all.filter((o) => o.isMesh && o.userData.ref === "U1").map((o) => o.material.color.getHexString()))]');
  expect(glow).toEqual(['38a8ff']);
  await shot(page, 'boardview3d-part');
  // a pad with nothing on it
  const pad = await page.evaluate(() => view.model.pad('C1', '1').at);
  await press(page, ...pad, 1.6);
  expect(await state(page)).toMatchObject({ part: 'C1', pad: '1', side: 'top' });
  // into the open hole of a pad: the pad
  const through = await page.evaluate(() => { const m = view.model; const h = data.holes.find((q) => q.plated && !q.filled && q.x2 == null && q.d > 0.7 && m.copperAt(q.x, q.y, [m.outer.top])?.kind === 'pad' && !m.partAt(q.x, q.y, 'top')?.height_mm && !['J3', 'J4', 'J5'].includes(m.copperAt(q.x, q.y, [m.outer.top]).ref)); return { at: [h.x, h.y], ref: m.copperAt(h.x, h.y, [m.outer.top]).ref }; });
  await press(page, ...through.at, 1.6);
  expect(await state(page)).toMatchObject({ part: through.ref });
  // and one on the other side, seen from below
  await page.getByRole('button', { name: 'Bottom side' }).click();
  const low = await page.evaluate(() => { const p = view.model.copper.pads.find((q) => q.ref && q.layers.length === 1 && q.layers[0] === 'B.Cu' && !data.holes.some((h) => Math.hypot(h.x - q.at[0], h.y - q.at[1]) < h.d / 2 + 0.1)); return { at: p.at, ref: p.ref }; });
  await press(page, ...low.at, 0);
  expect(await state(page)).toMatchObject({ part: low.ref, side: 'bottom' });
  // chosen in the list: turned over when it is on the far side
  const z = () => page.evaluate(() => view.solid.viewer.camera.position.z);
  expect(await z()).toBeLessThan(0);
  await page.locator('.bdv-refs button', { hasText: /^C2$/ }).click();
  expect(await z()).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

test("pin 1's dots have the page's color, the flat board's own where it sets none", async ({ page }) => {
  await open(page);
  const colors = () => inScene(page, (all) => [...new Set(all.filter((o) => o.geometry?.type === 'SphereGeometry').map((o) => o.material.color.getHexString()))]);
  expect(await colors()).toEqual(['ff3ea5']);
  await page.evaluate(() => { document.querySelector('.bdv').style.setProperty('--bdv-pin', 'rgb(0, 128, 96)'); view.setTheme('dark'); });
  expect(await colors()).toEqual(['008060']);
  // What three.js can't read is the default, not white and not the color before.
  for (const color of ['oklch(0.7 0.15 150)', '#00806080', 'rgb(0 128 96)', 'nonsense']) {
    await page.evaluate((c) => { document.querySelector('.bdv').style.setProperty('--bdv-pin', c); view.setTheme('light'); }, color);
    expect(await colors(), color).toEqual(['ff3ea5']);
  }
});

test('the bodies stand where their pads are, on their side of the board', async ({ page }) => {
  await open(page);
  const off = await page.evaluate(async () => {
    await view.ready();
    const { viewer } = view.solid;
    return view.model.parts.map((p) => ({ p, b: viewer.boxOf(p.ref) })).filter(({ b }) => b).map(({ p, b }) => ({ ref: p.ref, bottom: b.min.z, over: Math.max(p.bounds.minX - b.max.x, b.min.x - p.bounds.maxX, p.bounds.minY - b.max.y, b.min.y - p.bounds.maxY) }));
  });
  expect(off.length).toBe(11);
  for (const o of off) {
    expect(o.over, `${o.ref} overlaps its pads`).toBeLessThan(0);
    expect(o.bottom, `${o.ref} is not above the board`).toBeLessThan(1.75);
  }
});

test('a net on every layer; the layers come apart, and a press goes through to the copper', async ({ page }) => {
  await open(page, { look: 'xray', net: 'GND', apart: '0.5' });
  const sheets = () => inScene(page, '(all) => all.filter((o) => o.isMesh && o.geometry.type === "PlaneGeometry" && o.visible).map((o) => [+o.position.z.toFixed(2), o.renderOrder])');
  const apart = await sheets();
  const n = await page.evaluate(() => view.model.layers.length);
  expect(apart.filter((s) => s[1] === 0).length).toBe(n);
  expect(apart.filter((s) => s[1] === 5).length).toBe(await page.evaluate(() => view.model.net('GND').layers.size));
  expect(Math.max(...apart.map((s) => s[0])) - Math.min(...apart.map((s) => s[0]))).toBeGreaterThan(10);
  await shot(page, 'boardview3d-apart');
  await page.getByRole('button', { name: 'What is shown' }).click();
  await page.getByRole('slider', { name: 'Layers apart' }).fill('0');
  const flat = await sheets();
  expect(Math.max(...flat.map((s) => s[0])) - Math.min(...flat.map((s) => s[0]))).toBeLessThan(1.7);
  expect(await page.evaluate(() => view.link().apart)).toBeUndefined();
  await page.getByRole('button', { name: 'Top side' }).click();
  // a track of the bottom layer where nothing else of value lies above it
  const track = await page.evaluate(() => { const m = view.model; const l = m.layers.at(-1); const t = m.copper.tracks.find((q) => { const at = [(q.start[0] + q.end[0]) / 2, (q.start[1] + q.end[1]) / 2]; return q.layer === l && q.net !== 'GND' && Math.hypot(q.start[0] - q.end[0], q.start[1] - q.end[1]) > 1 && !m.partAt(...at, 'top') && m.layers.slice(0, -1).every((x) => { const h = m.copperAt(...at, [x], 0.15); return !h || h.kind === 'zone'; }); }); return { at: [(t.start[0] + t.end[0]) / 2, (t.start[1] + t.end[1]) / 2], net: t.net }; });
  await press(page, ...track.at, 0);
  expect((await state(page)).net ?? await page.evaluate(() => view.model.pad(view.getState().part, view.getState().pad)?.net)).toBe(track.net);
});

test('a box the model puts in for want of a shape is a plain block too, and the card says so', async ({ page }) => {
  await open(page);
  const seen = await page.evaluate(async () => {
    const old = new Uint8Array(await (await fetch('/examples/data/royalblue54L_feather/board.glb')).arrayBuffer());
    const size = new DataView(old.buffer, old.byteOffset).getUint32(12, true);
    const doc = JSON.parse(new TextDecoder().decode(old.subarray(20, 20 + size)));
    for (const node of doc.nodes) if (node.name === 'U1') node.extras = { ...node.extras, size_only: true };
    let text = JSON.stringify(doc);
    text += ' '.repeat((4 - (new TextEncoder().encode(text).length % 4)) % 4);
    const json = new TextEncoder().encode(text);
    const made = new Uint8Array(20 + json.length + old.length - 20 - size);
    made.set(old.subarray(0, 20));
    made.set(json, 20);
    made.set(old.subarray(20 + size), 20 + json.length);
    new DataView(made.buffer).setUint32(8, made.length, true);
    new DataView(made.buffer).setUint32(12, json.length, true);
    await open_({ models: { glb: made.buffer }, state: { dim: '3d' } });
    const colors = (ref) => { const found = new Set(); view.solid.viewer.content.traverse((o) => { if (o.isMesh && o.userData.ref === ref) found.add(o.material.color.getHexString()); }); return [...found]; };
    return { report: view.solid.report(), u1: colors('U1'), c1: colors('C1'), block: ['U1', 'C1'].map((ref) => view.solid.isBlock(ref)) };
  });
  expect(seen.report).toMatchObject({ bodies: 10, blocks: 1 });
  expect(seen.block).toEqual([true, false]);
  expect(seen.u1).toEqual(['a3a8ae']);
  expect(seen.c1).not.toContain('a3a8ae');
  await page.evaluate(() => view.select({ part: 'U1' }));
  await expect(page.locator('.bdv-card')).toContainText('size only, not a model');
  await page.evaluate(() => view.select({ part: 'C1' }));
  await expect(page.locator('.bdv-card')).not.toContainText('not a model');
});

test('no model: blocks of the height the list gives, nothing where there is none', async ({ page }) => {
  await open(page);
  const r = await page.evaluate(async () => {
    const parts = view.model.parts.filter((p) => p.bounds).map((p) => ({ ...p, pin1: p.pin1, height_mm: p.ref.startsWith('C') ? 0.5 : null, fitted: p.ref !== 'C1' }));
    await open_({ data: { ...data, parts }, models: null, state: { dim: '3d' } });
    const box = view.solid.viewer.boxOf('C2');
    return { report: view.solid.report(), caps: parts.filter((p) => p.ref.startsWith('C')).length, z: [box.min.z, box.max.z], c1: view.solid.viewer.boxOf('C1'), r1: view.solid.viewer.boxOf('R1') };
  });
  expect(r.report).toMatchObject({ bodies: 0, blocks: r.caps - 1 });
  expect(r.z[0]).toBeCloseTo(1.6, 5);
  expect(r.z[1]).toBeCloseTo(2.1, 5);
  expect([r.c1, r.r1]).toEqual([null, null]);
  // and it says so, never looking like a part: on its card, not on that of a part without a block
  await page.evaluate(() => view.select({ part: 'C2' }));
  await expect(page.locator('.bdv-card')).toContainText('size only, not a model');
  await page.evaluate(() => view.select({ part: 'R1' }));
  await expect(page.locator('.bdv-card')).toContainText('R1');
  await expect(page.locator('.bdv-card')).not.toContainText('not a model');
  // a lid over the board: only when asked for, or chosen
  await page.evaluate(async () => {
    const { minX, minY, maxX, maxY } = data.bounds;
    const lid = { ref: 'LID1', value: 'Lid', side: 'top', x: minX, y: minY, rotation: 0, fitted: true, box: [1, 1, maxX - minX - 1, maxY - minY - 1], height_mm: 3 };
    await open_({ data: boardview.boardData({ ...data, top: data.faces.top, bottom: data.faces.bottom, parts: [...data.parts, lid] }), models: null, state: { dim: '3d' } });
  });
  const seen = () => page.evaluate(() => { const o = []; view.solid.viewer.content.traverse((n) => { if (n.isMesh && n.userData.ref === 'LID1') o.push(n.visible); }); return o; });
  expect(await page.evaluate(() => view.solid.report().covers)).toEqual(['LID1']);
  expect(await seen()).toEqual([false]);
  await page.getByRole('button', { name: 'What is shown' }).click();
  await page.locator('.bdv-pop').getByRole('button', { name: 'Shield, lid' }).click();
  expect(await seen()).toEqual([true]);
  expect(await page.evaluate(() => view.link().with)).toBe('cover');
});

test('a model that cannot be read, or no 3D at all: said, and the board is still there', async ({ page }) => {
  await open(page);
  await page.evaluate(() => open_({ models: { glb: new ArrayBuffer(50) }, state: { dim: '3d' } }));
  await expect(page.locator('.bdv-tag')).toHaveText('The 3D model can’t be read');
  expect((await state(page)).dim).toBe('3d');
  await expect(page.locator('.bdv-tag')).toBeHidden({ timeout: 15_000 }); // it passes
  // while something is drawn it stays, however long that takes
  const during = await page.evaluate(async () => {
    const slow = async () => { await new Promise((r) => setTimeout(r, 5500)); return { show: async () => {}, destroy() {}, setTheme() {}, report: () => ({ covers: [] }) }; };
    open_({ solid: async (host, o) => { o.onProblem('Said early', new Error('x')); return slow(); }, state: { dim: '3d' } });
    await new Promise((r) => setTimeout(r, 5000));
    return document.querySelector('.bdv-tag').textContent;
  });
  expect(during).toBe('Said early');
  await page.evaluate(() => open_({ solid: async () => { throw new Error('no'); }, state: { dim: '3d', part: 'U2' } }));
  await expect(page.locator('.bdv-tag')).toHaveText('3D can’t be shown here');
  expect(await state(page)).toMatchObject({ dim: '2d', part: 'U2' });
  // without the 3D half there is no switch for it
  await page.evaluate(() => open_({ solid: null, state: { dim: '3d' } }));
  await expect(page.getByRole('button', { name: 'In space' })).toHaveCount(0);
  expect((await state(page)).dim).toBe('2d');
});

test('switches, keys and the way back to 2D', async ({ page }) => {
  await open(page, { part: 'U2' });
  await page.locator('.bdv-board').focus();
  const eye = () => page.evaluate(() => view.solid.viewer.camera.position.toArray());
  const [e0] = [await eye()];
  await page.keyboard.press('ArrowRight');
  expect(await eye()).not.toEqual(e0);
  const mean = () => inScene(page, '(all) => { const m = all.find((o) => o.name === "board-body").material[0].map.image; const d = m.getContext("2d").getImageData(0, 0, m.width, m.height).data; let s = 0; for (let i = 2; i < d.length; i += 400) s += d[i]; return Math.round(s / (d.length / 400)); }');
  const blue = await mean();
  await page.getByRole('button', { name: 'What is shown' }).click();
  await page.locator('.bdv-pop').getByRole('button', { name: 'Soldermask' }).click();
  expect(await mean()).toBeLessThan(blue - 40);
  await page.locator('.bdv-pop').getByRole('button', { name: 'Parts' }).click();
  expect(await inScene(page, '(all) => all.find((o) => o.name === "parts-top").visible')).toBe(false);
  await page.keyboard.press('2');
  expect((await state(page)).dim).toBe('2d');
  await expect(page.locator('.bdv-solid')).toBeHidden();
  await expect(page.locator('.bdv-chosen .bdv-frame')).toHaveCount(1);
  expect(await page.evaluate(async () => { await view.ready(); return view.stage.stats().renders > 0; })).toBe(true);
  await page.evaluate(() => view.destroy());
  expect(await page.locator('#host > *').count()).toBe(0);
});

test('the face sheet follows its part: turned, moved, and from below', async ({ page }) => {
  await open(page, { dim: '2d' });
  const r = await page.evaluate(async () => {
    const { createFaceSheet, onBoard, boundsOf } = await import('/src/boardview3d/index.js');
    const { createGerberRenderer } = await import('/src/gerber/index.js');
    const renderer = createGerberRenderer(document.createElement('canvas'), {});
    const pad = view.model.pad('C1', '1').at;
    const c = view.model.part('C1');
    // the part's frame: about C1, a quarter turn; a point p of the board is at R(p - c)
    const at = [0, 1, -c.y, -1, 0, c.x];
    let drawn = 0;
    const sheet = createFaceSheet({ at, window: [-2, -2, 2, 2], side: 'top' }, { picture: (bounds, show, under) => boardview.facePicture(renderer, data.faces[under.side], { bounds, ...(show ? { show } : {}) }), redraw: () => { drawn += 1; } });
    await sheet.ready;
    const inPart = [pad[1] - c.y, -(pad[0] - c.x)];
    const out = { back: onBoard(at, ...inPart), pad, gold: sheet.colorAt(...inPart), meshes: sheet.group.children.length };
    await sheet.show(['mask']);
    out.bare = sheet.colorAt(...inPart);
    // an older picture that comes late is dropped
    await Promise.all([sheet.setUnder({ at, window: [-1, -1, 1, 1], side: 'top' }), sheet.setUnder({ at: [-1, 0, c.x, 0, 1, -c.y], window: [-2, -2, 2, 2], side: 'bottom' })]);
    out.side = sheet.under.side;
    out.bounds = boundsOf(sheet.under);
    out.center = [c.x, c.y];
    out.drawn = drawn;
    sheet.dispose();
    out.after = [sheet.group.children.length, sheet.colorAt(0, 0)];
    return out;
  });
  expect(r.back[0]).toBeCloseTo(r.pad[0], 9);
  expect(r.back[1]).toBeCloseTo(r.pad[1], 9);
  expect(r.gold[0]).toBeGreaterThan(r.gold[2] + 60);
  expect(r.bare).not.toEqual(r.gold);
  expect(r.meshes).toBe(1);
  expect(r.side).toBe('bottom');
  expect(r.bounds.minX).toBeCloseTo(r.center[0] - 2, 9);
  expect(r.drawn).toBe(3);
  expect(r.after).toEqual([0, null]);
});

test('in a closed frame: the model in the board file, or a compressed one with its decoder handed in', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.route('**/board.zip', (route) => route.fulfill({ body: Buffer.from(boardZip(undefined, { 'board.glb': file('examples/data/royalblue54L_feather/board.glb') })) }));
  await page.goto('/test/browser/pages/boardview-frame.html');
  await page.waitForFunction(() => window.ready);
  await page.evaluate(async (h) => window.start(h, await (await fetch('/board.zip')).arrayBuffer(), { link: { dim: '3d', part: 'U1' } }), await boardviewFrame({ html: true, solid: true }));
  const last = (type) => page.evaluate((t) => window.said.filter((s) => s.type === t).at(-1), type);
  await expect.poll(() => last('opened'), { timeout: 90_000 }).toMatchObject({ parts: 71 });
  const frame = page.frameLocator('iframe');
  await expect(frame.locator('.bdv-solid canvas')).toBeVisible();
  await expect(frame.locator('.bdv-tag.is-problem')).toHaveCount(0);
  await shot(page, 'boardview3d-frame');
  // three's decoder, as bytes
  await page.evaluate(async () => {
    const get = async (url) => (await fetch(url)).arrayBuffer();
    window.said.length = 0;
    const [wasm, board, glb, js, decoder] = await Promise.all(['/third_party/wasm-gerber-renderer/core/wasm/wasm_gerber_processor_bg.wasm', '/board.zip', '/test/fixtures/tiny-board/draco-full.glb', '/node_modules/three/examples/jsm/libs/draco/draco_wasm_wrapper.js', '/node_modules/three/examples/jsm/libs/draco/draco_decoder.wasm'].map(get));
    window.tell({ type: 'open', wasm, board, glb, dracoDecoder: { js, wasm: decoder }, link: { dim: '3d' } });
  });
  await expect.poll(() => last('opened'), { timeout: 90_000 }).toBeTruthy();
  expect(await last('error')).toBeUndefined();
  expect(errors).toEqual([]);
});
