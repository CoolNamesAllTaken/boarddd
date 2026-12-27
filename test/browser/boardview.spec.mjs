// boarddd/boardview in a browser: the real faces, the X-ray, parts and nets chosen on the board and in the lists, keys,
// fingers, links, and the same viewer in a closed frame. PW_SHOTS=dir keeps pictures.
import { test, expect } from '@playwright/test';
import { boardviewFrame } from '../../scripts/build-boardview-frame.mjs';
import { boardZip } from '../boardview/helper.mjs';

const shots = process.env.PW_SHOTS;
const shot = (page, name) => (shots ? page.screenshot({ path: `${shots}/${name}.png` }) : null);

async function open(page, hash = '', query = '') {
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`/test/browser/pages/boardview.html${query}${hash ? `#${new URLSearchParams(hash)}` : ''}`);
  await page.waitForFunction(() => window.ready, null, { timeout: 60_000 });
  return errors;
}
const state = (page) => page.evaluate(() => { const { part, pad, net, side, look } = view.getState(); return { part, pad, net, side, look }; });
/** Where a board point is on the page. */
const spot = (page, x, y) => page.evaluate(([bx, by]) => { const r = view.stage.root.getBoundingClientRect(); const [px, py] = view.stage.toScreen(bx, by); return { x: r.left + px, y: r.top + py }; }, [x, y]);
const padSpot = async (page, ref, number) => { const at = await page.evaluate(([r, n]) => view.model.pad(r, n).at, [ref, number]); return spot(page, ...at); };
/** The color the stage has at a board point: the picture, not the marks. */
const color = (page, x, y) => page.evaluate(async ([bx, by]) => { await view.ready(); const c = view.stage.capture(); const [px, py] = view.stage.toScreen(bx, by); return [...c.getContext('2d').getImageData(Math.round(px), Math.round(py), 1, 1).data]; }, [x, y]);

test('a press on a pad chooses the part, the pad and its net; the list and the card follow; Esc lets go', async ({ page }) => {
  const errors = await open(page);
  const p = await padSpot(page, 'U2', '1');
  await page.mouse.click(p.x, p.y);
  const net = await page.evaluate(() => view.model.pad('U2', '1').net);
  expect(await state(page)).toMatchObject({ part: 'U2', pad: '1', side: 'top' });
  await expect(page.locator('.bdv-card h2')).toContainText('U2');
  await expect(page.locator('.bdv-pads [aria-current=true] b')).toHaveText('1');
  await expect(page.locator('.bdv-refs [aria-current=true]')).toHaveText('U2');
  await expect(page.locator('.bdv-refs [aria-current=true]')).toBeInViewport();
  await expect(page.locator('.bdv-tag')).toContainText('U2 pad 1');
  expect((await page.evaluate(() => said.filter((s) => s.name === 'select'))).at(-1)).toMatchObject({ part: 'U2', pad: '1', net });
  await expect(page.locator('.bdv-chosen .bdv-frame')).toHaveCount(1);
  await shot(page, 'boardview-pad');
  await page.keyboard.press('Escape');
  expect(await state(page)).toMatchObject({ part: null, pad: null, net: null });
  await expect(page.locator('.bdv-card')).toBeHidden();
  expect(errors).toEqual([]);
});

test('a press in the list shows the part on the board and all of its kind', async ({ page }) => {
  await open(page);
  await page.locator('.bdv-refs button', { hasText: /^C12$/ }).click();
  expect((await state(page)).part).toBe('C12');
  const n = await page.evaluate(() => view.model.same('C12').length);
  expect(n).toBeGreaterThan(3);
  await expect(page.locator('.bdv-marks .bdv-same')).toHaveCount(n - 1);
  const seen = await page.evaluate(() => { const b = view.model.part('C12').bounds; const [x, y] = view.stage.toScreen(b.minX, b.minY); const r = view.stage.root.getBoundingClientRect(); return x > 0 && x < r.width && y > 0 && y < r.height; });
  expect(seen).toBe(true);
  // the row itself walks through its parts
  await page.locator('.bdv-row[data-on] .bdv-main-row').click();
  expect((await state(page)).part).toBe('C16');
  await page.keyboard.press('p');
  expect((await state(page)).part).toBe('C12');
});

test('a net lights up; what it connects leads on', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: 'Nets', exact: true }).click();
  const name = await page.evaluate(() => view.model.nets.find((n) => n.tracks.length > 3 && n.pads.length === 2 && n.layers.has('F.Cu') && n.tracks.some((t) => t.layer === 'F.Cu' && Math.hypot(t.end[0] - t.start[0], t.end[1] - t.start[1]) > 1)).name);
  const at = await page.evaluate((n) => { const t = view.model.net(n).tracks.filter((x) => x.layer === 'F.Cu').sort((a, b) => Math.hypot(b.end[0] - b.start[0], b.end[1] - b.start[1]) - Math.hypot(a.end[0] - a.start[0], a.end[1] - a.start[1]))[0]; return [(t.start[0] + t.end[0]) / 2, (t.start[1] + t.end[1]) / 2]; }, name);
  await page.evaluate(([cx, cy]) => view.stage.setView({ cx, cy, s: 80 }), at);
  const before = await color(page, ...at);
  await page.locator(`.bdv-row[data-net="${name}"] button`).click();
  expect(await state(page)).toMatchObject({ part: null, net: name });
  const lit = await color(page, ...at);
  expect(lit[0]).toBeGreaterThan(200); // #ffd23f
  expect(lit[2]).toBeLessThan(120);
  expect(before.slice(0, 3)).not.toEqual(lit.slice(0, 3));
  await shot(page, 'boardview-net');
  const chips = page.locator('.bdv-card .bdv-chip');
  await expect(chips).toHaveCount(await page.evaluate((n) => view.model.goesTo(n).length, name));
  await chips.first().click();
  const now = await page.evaluate(() => ({ ...view.getState(), net: view.model.pad(view.getState().part, view.getState().pad).net }));
  expect(now.net).toBe(name);
});

test('the bottom is turned over, the X-ray shows every layer, switches take layers away', async ({ page }) => {
  await open(page);
  const left = () => page.evaluate(() => view.stage.toScreen(view.model.data.bounds.minX, 0)[0] < view.stage.toScreen(view.model.data.bounds.maxX, 0)[0]);
  expect(await left()).toBe(true);
  await page.getByRole('button', { name: 'Bottom side' }).click();
  expect(await left()).toBe(false);
  await page.keyboard.press('t');
  // a pad: gold as the board comes back; with the copper switched off it is laminate
  const at = await page.evaluate(() => view.model.pad('C1', '1').at);
  const gold = await color(page, ...at);
  expect(gold[0]).toBeGreaterThan(gold[2] + 60);
  await page.getByRole('button', { name: 'What is shown' }).click();
  await page.locator('.bdv-pop').getByRole('button', { name: 'Copper' }).click();
  const bare = await color(page, ...at);
  expect(bare).not.toEqual(gold);
  await page.locator('.bdv-pop').getByRole('button', { name: 'Copper' }).click();
  await page.getByRole('button', { name: 'X-ray', exact: true }).click();
  const red = await color(page, ...at);
  expect(red[0]).toBeGreaterThan(red[2] + 60); // #e8604a
  await expect(page.locator('.bdv-pop button')).toHaveCount(await page.evaluate(() => view.model.layers.length + 4));
  await shot(page, 'boardview-xray');
  await page.locator('.bdv-pop').getByRole('button', { name: 'Top', exact: true }).click();
  const off = await color(page, ...at);
  expect(off[0]).toBeLessThan(red[0] - 60);
  expect(await page.evaluate(() => view.link().on.split(',').includes('F.Cu'))).toBe(false);
  await page.keyboard.press('Escape');
  await expect(page.locator('.bdv-pop')).toBeHidden();
});

test('search: by reference, value and net; Enter takes the first', async ({ page }) => {
  await open(page);
  await page.keyboard.press('Tab');
  await page.locator('.bdv-board').focus();
  await page.keyboard.press('/');
  await expect(page.locator('.bdv-find input')).toBeFocused();
  await page.keyboard.type('100nf');
  expect(await page.locator('.bdv-list .bdv-refs button').count()).toBeGreaterThan(3);
  await page.locator('.bdv-find input').fill('gnd');
  await expect(page.locator('.bdv-list .is-net').first()).toContainText('GND');
  await page.locator('.bdv-find input').fill('u1');
  await page.keyboard.press('Enter');
  expect((await state(page)).part).toBe('U1');
  await page.locator('.bdv-find input').fill('nothing like it');
  await expect(page.locator('.bdv-list')).toHaveText('Nothing by that name');
  await page.keyboard.press('Escape');
  await expect(page.locator('.bdv-tabs')).toBeVisible();
});

test('a link opens what it names; what the board does not have is said', async ({ page }) => {
  await open(page, { part: 'U2', pad: '3', look: 'xray', off: 'silk' });
  expect(await state(page)).toMatchObject({ part: 'U2', pad: '3', look: 'xray' });
  expect(await page.evaluate(() => view.link())).toMatchObject({ part: 'U2', pad: '3', look: 'xray', off: 'silk' });
  // a part on the bottom opens from below; seen through from the top, the link says so and opens the same way
  await page.evaluate(async () => { const parts = data.parts.map((p) => (p.ref === 'J8' ? { ...p, side: 'bottom' } : p)); await open_({ data: { ...data, parts } }); });
  await page.evaluate(() => view.setState(boardview.parseBoardState({ part: 'J8' })));
  expect(await state(page)).toMatchObject({ part: 'J8', side: 'bottom' });
  await page.getByRole('button', { name: 'Top side' }).click();
  const through = await page.evaluate(() => view.link());
  expect(through).toMatchObject({ part: 'J8', side: 'top' });
  await page.evaluate((l) => { view.setState(boardview.parseBoardState({ side: 'bottom' })); view.setState(boardview.parseBoardState(l)); }, through);
  expect(await state(page)).toMatchObject({ part: 'J8', side: 'top' });
  await page.evaluate(() => { view.setState({ side: 'bottom' }); view.setState(boardview.parseBoardState({ net: 'GND' })); });
  expect((await state(page)).side).toBe('top');
  await page.evaluate(() => view.setState(boardview.parseBoardState({ part: 'U999' })));
  await expect(page.locator('.bdv-tag')).toHaveText('U999 is not on this board');
  await page.evaluate(() => view.setState(boardview.parseBoardState({ part: 'U2', pad: '999' })));
  await expect(page.locator('.bdv-tag')).toHaveText('U2 has no pad 999');
  await page.evaluate(() => view.setState(boardview.parseBoardState({ net: 'GND', side: 'bottom', z: '140,-105,20' })));
  await expect.poll(() => page.evaluate(() => said.filter((s) => s.name === 'change').at(-1)?.link), { timeout: 30_000 }).toMatchObject({ net: 'GND', side: 'bottom', z: '140,-105,20' });
  expect(await page.evaluate(() => [view.select({ part: 'C1' }), view.select({ net: 'no such' }), view.select(null)])).toEqual([true, false, true]);
});

test('keys move, zoom and turn the board; measuring takes two points', async ({ page }) => {
  await open(page);
  await page.locator('.bdv-board').focus();
  const v0 = await page.evaluate(() => view.stage.getView());
  await page.keyboard.press('+');
  await page.keyboard.press('ArrowRight');
  const v1 = await page.evaluate(() => view.stage.getView());
  expect(v1.s).toBeCloseTo(v0.s * 1.4, 5);
  expect(v1.cx).toBeGreaterThan(v0.cx);
  await page.keyboard.press('0');
  expect(await page.evaluate(() => view.stage.getRegion())).toBe(null);
  await page.keyboard.press('b');
  expect((await state(page)).side).toBe('bottom');
  await page.keyboard.press('t');
  await page.keyboard.press('m');
  const [a, b] = [await spot(page, 130, -105), await spot(page, 140, -105)];
  await page.mouse.click(a.x, a.y);
  await page.mouse.click(b.x, b.y);
  await expect(page.locator('.bdv-tag')).toContainText(/d (9\.9|10\.0)\d+ mm/);
  expect((await state(page)).part).toBe(null);
  await page.keyboard.press('Escape');
  expect(await page.evaluate(() => view.stage.tool)).toBe('pan');
});

test('pin 1 is marked where it matters, on the side in view', async ({ page }) => {
  await open(page);
  const expected = await page.evaluate(() => view.model.parts.filter((p) => p.side === 'top' && p.polar && p.pin1 && p.fitted && p.bounds).length);
  await expect(page.locator('.bdv-pin1')).toHaveCount(expected);
  expect(expected).toBeGreaterThan(5);
  await page.evaluate(() => view.setState({ show: { pin1: false, names: true } }));
  await expect(page.locator('.bdv-pin1')).toHaveCount(0);
  await expect(page.locator('.bdv-name', { hasText: /^U1$/ })).toHaveCount(1);
});

test('a board without names: its picture and copper, and it says what is missing', async ({ page }) => {
  const errors = await open(page, '', '?bare');
  await expect(page.locator('.bdv-list')).toHaveText('No parts in the files');
  await page.getByRole('button', { name: 'Nets', exact: true }).click();
  await expect(page.locator('.bdv-list')).toHaveText('No net names in the files');
  const p = await spot(page, 148, -105);
  await page.mouse.click(p.x, p.y);
  expect(await state(page)).toMatchObject({ part: null, net: null });
  await page.keyboard.press('x');
  expect((await state(page)).look).toBe('xray');
  expect(errors).toEqual([]);
});

test('without WebGL the copper is still there', async ({ page }) => {
  await page.addInitScript(() => { const get = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (kind, ...rest) { return /webgl/.test(kind) ? null : get.call(this, kind, ...rest); }; });
  await open(page);
  await expect.poll(async () => (await state(page)).look).toBe('xray');
  await expect(page.locator('.bdv-tag')).toHaveText('The real board can’t be drawn here');
  const at = await page.evaluate(() => view.model.pad('C1', '1').at);
  expect((await color(page, ...at))[0]).toBeGreaterThan(150);
  // asked for again it is tried again: here in vain, on a phone that had taken WebGL away it works
  await page.getByRole('button', { name: 'The real board' }).click();
  await expect.poll(async () => (await state(page)).look).toBe('xray');
  expect(await page.evaluate(() => said.filter((s) => s.name === 'error').length)).toBeGreaterThan(1);
});

test('one renderer draws everything', async ({ page }) => {
  await page.addInitScript(() => { window.contexts = 0; const get = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (kind, ...rest) { if (/webgl/.test(kind) && !this.counted) { this.counted = true; window.contexts += 1; } return get.call(this, kind, ...rest); }; });
  await open(page);
  await page.evaluate(async () => { for (const s of [{ side: 'bottom' }, { side: 'top' }, { show: { mask: false } }, { look: 'xray' }, { look: 'real' }]) { view.setState(s); await view.ready(); } });
  expect(await page.evaluate(() => window.contexts)).toBe(1);
});

test('names from a file are text, never markup; a card may carry links', async ({ page }) => {
  await open(page);
  await page.evaluate(async () => {
    const evil = '<img src=x onerror="window.hacked=1">';
    const d = boardview.boardData({ name: evil, outline: { board: [[0, 0], [20, 0], [20, 10], [0, 10]] }, parts: [{ ref: evil, value: evil, description: evil, mpn: 'M1', x: 5, y: 5, box: [-1, -1, 1, 1], side: 'top' }], copper: { layers: ['F.Cu'], pads: [{ at: [5, 5], ref: evil, number: '1', net: evil, layers: ['F.Cu'], polygons: [[[4, 4], [6, 4], [6, 6], [4, 6]]] }] } });
    await window.open_({ data: d, links: (item) => (item.part ? [{ id: 'record', label: 'Part' }, { label: 'Sheet', href: '/x.pdf' }] : null) });
    view.select({ part: evil, pad: '1' });
  });
  // facts a page adds: text too, an empty one left out, asked again on refresh()
  await page.evaluate(async () => {
    const d = view.model.data;
    let where = '';
    await window.open_({ data: d, facts: (item) => (item.part ? [{ label: 'Place', text: where, title: 'In stock' }, { label: 'Placed', text: '<b>by hand</b>' }] : null), links: (item) => (item.part ? [{ id: 'record', label: 'Part' }, { label: 'Sheet', href: '/x.pdf' }] : null) });
    view.select({ part: d.parts[0].ref, pad: '1' });
    window.place = (text) => { where = text; view.refresh(); };
  });
  await expect(page.locator('.bdv-facts')).toContainText('<b>by hand</b>');
  await expect(page.locator('.bdv-facts dt', { hasText: /^Place$/ })).toHaveCount(0);
  await page.evaluate(() => place('Shelf A › Box 3'));
  await expect(page.locator('.bdv-facts dd', { hasText: 'Shelf A › Box 3' })).toHaveAttribute('title', 'In stock');
  await expect(page.locator('.bdv-card h2')).toContainText('<img');
  expect(await page.locator('.bdv img').count()).toBe(0);
  expect(await page.evaluate(() => window.hacked)).toBeUndefined();
  await page.getByRole('button', { name: 'Part', exact: true }).click();
  expect((await page.evaluate(() => said.filter((s) => s.name === 'follow'))).at(-1)).toMatchObject({ id: 'record', item: { mpn: 'M1' } });
  await expect(page.getByRole('link', { name: 'Sheet' })).toHaveAttribute('rel', 'noopener');
});

test('a page with styles of its own (Bootstrap and the like) does not reach into the viewer', async ({ page }) => {
  await open(page);
  const look = () => page.evaluate(() => { const of = (q, ...keys) => { const c = getComputedStyle(document.querySelector(q)); return keys.map((k) => c[k]); };
    return [of('.bdv-find input', 'borderTopWidth', 'paddingLeft', 'backgroundColor', 'boxShadow'), of('.bdv-facts dt', 'fontWeight'), of('.bdv-facts dd', 'marginBottom', 'whiteSpace'), of('.bdv-card h2', 'marginBottom', 'fontSize')]; });
  await page.evaluate(() => view.select({ part: 'U2' }));
  const before = await look();
  await page.addStyleTag({ content: 'dt { font-weight: 700; } dd { margin-bottom: .5rem; margin-left: 0; } h2 { margin-bottom: .5rem; font-size: 2rem; } input[type=search], input:not([class]):not([type=checkbox]):not([type=radio]):not([type=file]) { border: 1px solid red; padding: 6px 12px; background: pink; box-shadow: 0 0 3px red; border-radius: 6px; }' });
  expect(await look()).toEqual(before);
});

test('turned over, the old side is gone at once; the shape of the board stands until the new one is drawn', async ({ page }) => {
  await open(page);
  const r = await page.evaluate(async () => {
    const pad = view.model.pad('C1', '1').at;
    const at = () => { const c = view.stage.capture(); const [px, py] = view.stage.toScreen(...pad); return [...c.getContext('2d').getImageData(Math.round(px), Math.round(py), 1, 1).data].slice(0, 3); };
    const gold = at();
    view.setState({ side: 'bottom' });
    const between = at();
    await view.ready();
    return { gold, between, after: at(), pictures: view.stage.stats().tiles[0].filter((t) => t.base).length };
  });
  expect(r.gold[0]).toBeGreaterThan(r.gold[2] + 60);
  expect(r.between[2]).toBeGreaterThan(r.between[0] + 40); // the blue mask's color, no pad of the top
  expect(r.pictures).toBeGreaterThan(1);
});

test('a slot in a pad is open in the X-ray, as a round hole is', async ({ page }) => {
  await open(page, { look: 'xray', off: 'silk,pin1' });
  const at = await page.evaluate(() => { const s = data.holes.find((h) => h.x2 != null && h.plated && !h.filled); return [(s.x + s.x2) / 2, (s.y + s.y2) / 2]; });
  await page.evaluate(([cx, cy]) => view.stage.setView({ cx, cy, s: 80 }), at);
  const [r, g, b] = await color(page, ...at);
  expect(Math.max(r, g, b)).toBeLessThan(30);
});

test('links or facts that are no list cost the card nothing', async ({ page }) => {
  const errors = await open(page);
  await page.evaluate(async () => { await open_({ links: () => 'no list', facts: () => ({ label: 'x' }) }); view.select({ part: 'U2' }); });
  await expect(page.locator('.bdv-card h2')).toContainText('U2');
  expect(errors).toEqual([]);
});

test('a destroyed viewer leaves nothing behind', async ({ page }) => {
  await open(page);
  await page.evaluate(() => { view.destroy(); });
  expect(await page.locator('#host > *').count()).toBe(0);
});

test('facePicture: the layers asked for, cut at the edge, the size asked for', async ({ page }) => {
  await open(page);
  const r = await page.evaluate(async () => {
    const { facePicture } = boardview;
    const { createGerberRenderer } = await import('/src/gerber/index.js');
    const renderer = createGerberRenderer(document.createElement('canvas'), {});
    const face = data.faces.top;
    const b = data.bounds;
    const px = (c, x, y, bounds) => [...c.getContext('2d').getImageData(Math.round(((x - bounds.minX) / (bounds.maxX - bounds.minX)) * c.width), Math.round(((bounds.maxY - y) / (bounds.maxY - bounds.minY)) * c.height), 1, 1).data];
    const grown = { minX: b.minX - 2, maxX: b.maxX + 2, minY: b.minY - 2, maxY: b.maxY + 2 };
    const all = await facePicture(renderer, face, { bounds: grown, maxPx: 800, palette: { mask: 'red' } });
    const none = await facePicture(() => renderer, face, { bounds: grown, maxPx: 800, show: [] });
    const [cx, cy] = view.model.pad('C1', '1').at;
    const hole = data.holes.find((h) => h.d > 2);
    const edge = view.model.copper.pads.find((p) => p.polygons.some((q) => q.some(([, y]) => y > b.maxY + 0.3)));
    const over = edge && [edge.at[0], b.maxY + 0.3];
    return {
      size: [all.width, all.height], pad: px(all, cx, cy, grown), nopad: px(none, cx, cy, grown), hole: px(all, hole.x, hole.y, grown), nohole: px(none, hole.x, hole.y, grown), outside: px(all, b.minX - 1, b.minY - 1, grown), over: over && px(all, ...over, grown),
      small: await facePicture(renderer, face, { bounds: { minX: 130, maxX: 131, minY: -101, maxY: -100 } }).then((c) => [c.width, c.height]),
    };
  });
  expect(r.size[0]).toBe(800);
  expect(r.small).toEqual([100, 100]);
  expect(r.pad[0]).toBeGreaterThan(r.pad[2] + 60);
  expect(r.nopad).not.toEqual(r.pad);
  expect(r.hole.slice(0, 3)).toEqual([0x15, 0x18, 0x1b]);
  expect(r.nohole).not.toEqual(r.hole);
  expect(r.outside[3]).toBe(0);
  if (r.over) expect(r.over[3]).toBe(0);
});

test.describe('fingers', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 780 } });
  test('on a phone: the board above, the card below, everything within reach', async ({ page }) => {
    await open(page);
    const [board, side] = [await page.locator('.bdv-board').boundingBox(), await page.locator('.bdv-side').boundingBox()];
    expect(side.y).toBeGreaterThan(board.y + board.height - 1);
    expect(board.height).toBeGreaterThan(250);
    const p = await padSpot(page, 'U2', '1');
    await page.touchscreen.tap(p.x, p.y);
    expect((await state(page)).part).toBe('U2');
    await expect(page.locator('.bdv-list')).toBeHidden();
    await expect(page.locator('.bdv-pads [aria-current=true]')).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    const low = await page.evaluate(() => [...document.querySelectorAll('.bdv-bar button')].every((b) => { const r = b.getBoundingClientRect(); return r.right <= innerWidth && r.width >= 36; }));
    expect(low).toBe(true);
    await shot(page, 'boardview-phone');
    await page.getByRole('button', { name: 'Close ( Esc )' }).tap();
    await expect(page.locator('.bdv-list')).toBeVisible();
    await page.getByRole('button', { name: 'Parts and nets' }).tap();
    await expect(page.locator('.bdv-side')).toBeHidden();
  });
});

test('the nets can come later: faces, parts and pin 1 at once, what needs the nets asks for them with its link', async ({ page }) => {
  const errors = await open(page);
  const light = (state) => page.evaluate(async (st) => {
    window.said.length = 0;
    const d = boardview.boardData({ ...data, top: data.faces.top, bottom: data.faces.bottom, copper: null, parts: data.parts.map((p) => {
      // as a server writes them: each with its own frame, pin 1 and pads
      const { bounds: b, pin1 } = window.full.part(p.ref);
      return { ...p, rotation: 0, pin1, box: b && [b.minX - p.x, b.minY - p.y, b.maxX - p.x, b.maxY - p.y], pads: Object.fromEntries(window.full.pads(p.ref).map((q) => [q.number, q.net])) };
    }) });
    await open_({ data: d, later: ['nets'], state: st && boardview.parseBoardState(st) });
  }, state);
  const asked = () => page.evaluate(() => said.filter((e) => e.name === 'more').map(({ want, link }) => ({ want, link })));
  const marks = await page.evaluate(() => { window.full = view.model; return document.querySelectorAll('.bdv-pin1').length; });
  await light(null);
  await expect(page.locator('.bdv-pin1')).toHaveCount(marks);
  await page.getByRole('button', { name: 'Nets', exact: true }).click();
  await expect(page.locator('.bdv-list')).toHaveText('Not loaded yet');
  await expect(page.locator('.bdv-tag')).toHaveText('Loading the nets');
  await expect.poll(() => asked()).toEqual([{ want: 'nets', link: { list: 'nets' } }]);
  await page.getByRole('button', { name: 'X-ray', exact: true }).click(); // still under way: not asked twice
  expect((await asked()).length).toBe(1);
  expect((await state(page)).look).toBe('real');
  await light(null);
  await page.locator('.bdv-refs button', { hasText: /^U2$/ }).click();
  await page.getByRole('button', { name: 'X-ray', exact: true }).click();
  await expect.poll(() => asked()).toEqual([{ want: 'nets', link: { part: 'U2', look: 'xray' } }]);
  await light({ net: 'GND', look: 'xray', side: 'bottom' });
  await expect.poll(() => asked()).toEqual([{ want: 'nets', link: { net: 'GND', look: 'xray', side: 'bottom' } }]);
  // the whole board with that link: where the press wanted to go
  await page.evaluate(async (link) => { await open_({ state: boardview.parseBoardState(link) }); }, (await asked())[0].link);
  expect(await state(page)).toMatchObject({ net: 'GND', look: 'xray', side: 'bottom' });
  await page.evaluate(async () => { await open_({ state: boardview.parseBoardState({ list: 'nets' }) }); });
  await expect(page.locator('.bdv-list .is-net').first()).toBeVisible();
  expect(errors).toEqual([]);
});

test('a board whose files name no nets says so, over the list and where nothing is found; others say nothing', async ({ page }) => {
  const errors = await open(page);
  const list = page.locator('.bdv-list');
  const as = async (names) => {
    await page.evaluate(async (n) => { await open_({ data: boardview.boardData({ ...data, top: data.faces.top, bottom: data.faces.bottom, copper: { ...data.copper, meta: n ? { names: n } : {} } }), state: boardview.parseBoardState({ list: 'nets' }) }); }, names);
    await expect(list.locator('.is-net').first()).toBeVisible();
    const over = await list.locator('.bdv-hint').allTextContents();
    await page.locator('.bdv-find input').fill('no such thing');
    await expect(list.locator('.bdv-none')).toBeVisible();
    return [...over, await list.textContent()];
  };
  expect(await as('geometry')).toEqual(['Traced from the copper: the files name no nets', 'Nothing by that name. The files name no nets']);
  expect(await as('mixed')).toEqual(['Some nets have no name in the files: N1, N2 …', 'Nothing by that name. The files don’t name every net']);
  expect(await as('x2')).toEqual(['Nothing by that name']);
  expect(await as(null)).toEqual(['Nothing by that name']);
  expect(errors).toEqual([]);
});

test('in a closed frame: no network, no origin, the board handed in as bytes', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto('/test/browser/pages/boardview-frame.html');
  await page.waitForFunction(() => window.ready);
  const html = await boardviewFrame({ html: true });
  await page.route('**/board.zip', (route) => route.fulfill({ body: Buffer.from(boardZip()) }));
  await page.evaluate(async (h) => window.start(h, await (await fetch('/board.zip')).arrayBuffer(), { link: { part: 'U2' }, theme: 'dark', links: { part: [{ id: 'record', label: 'Part' }] } }), html);
  const last = (type) => page.evaluate((t) => window.said.filter((s) => s.type === t).at(-1), type);
  await expect.poll(() => last('opened'), { timeout: 60_000 }).toMatchObject({ name: 'RoyalBlue54L Feather', parts: 71, origin: 'null' });
  const frame = page.frameLocator('iframe');
  await expect(frame.locator('.bdv-card h2')).toContainText('U2');
  await expect(frame.locator('.bdv-bar').getByRole('button', { name: 'The real board' })).toHaveAttribute('aria-pressed', 'true');
  await shot(page, 'boardview-frame');
  await frame.getByRole('button', { name: 'Part', exact: true }).click();
  // a hand in the frame is heard of, at most once a second; after a press the page may have the focus back, not while somebody types
  // (messages come one after another: once a mark sent last is here, so is all the frame said before)
  let marks = 0;
  const count = async (type) => {
    marks += 1;
    await frame.locator('body').evaluate((_, n) => parent.postMessage({ boardview: 1, type: `mark${n}` }, '*'), marks);
    await page.waitForFunction((n) => window.said.some((x) => x.type === `mark${n}`), marks);
    return page.evaluate((t) => window.said.filter((x) => x.type === t).length, type);
  };
  expect(await count('hand')).toBe(1);
  expect(await count('free')).toBeGreaterThan(0);
  const forget = () => page.evaluate(() => { window.said = window.said.filter((x) => x.type !== 'free'); });
  await forget();
  await frame.locator('.bdv-board').click({ button: 'right' }); // no click event comes of it
  expect(await count('free')).toBeGreaterThan(0);
  await page.waitForTimeout(1100);
  await forget();
  const hands = await count('hand');
  await frame.locator('.bdv-find svg').click(); // the magnifier: its label hands the focus to the field, after the click
  await page.keyboard.type('u');
  expect(await count('hand')).toBe(hands + 1);
  expect(await count('free')).toBe(0);
  await frame.locator('.bdv-find input').click();
  await page.keyboard.type('2');
  await expect(frame.locator('.bdv-find input')).toHaveValue('u2');
  expect(await count('free')).toBe(0);
  await expect.poll(() => last('follow')).toMatchObject({ id: 'record', part: 'U2' });
  await page.evaluate(() => window.tell({ type: 'show', link: { net: 'GND', side: 'bottom' } }));
  await expect.poll(() => last('change')).toMatchObject({ link: { net: 'GND', side: 'bottom' } });
  await page.evaluate(() => window.tell({ type: 'open', wasm: new ArrayBuffer(0), board: new Uint8Array(30).buffer }));
  await expect.poll(() => last('error')).toMatchObject({ message: expect.stringContaining('ZIP') });
  expect(errors).toEqual([]);
});

/** `above` for a page: one part, a red square of 2 mm about `at`, only on its side; asked jobs are kept in window.jobs. */
const oneAbove = `(at, on) => { window.jobs = []; return async (job) => { window.jobs.push(job); if (!window.there) return null;
  const c = document.createElement('canvas'); c.width = job.width; c.height = job.height; if (job.side !== on) return c;
  const g = c.getContext('2d'), s = job.width / (job.rect.maxX - job.rect.minX); g.fillStyle = '#ff0000'; g.fillRect((at[0] - 1 - job.rect.minX) * s, (job.rect.maxY - at[1] - 1) * s, 2 * s, 2 * s); return c; }; }`;

test('the parts over the real board: drawn by the page, at every zoom, on their side, on and off', async ({ page }) => {
  const errors = await open(page);
  await expect(page.locator('.bdv-bar').getByRole('button', { name: 'Parts on the board' })).toHaveCount(0); // nobody draws them: no switch
  const at = await page.evaluate(() => { const b = data.bounds; return [b.minX + (b.maxX - b.minX) * 0.3, b.minY + (b.maxY - b.minY) * 0.6]; });
  await page.evaluate(`window.there = false; open_({ above: (${oneAbove})(${JSON.stringify(at)}, 'bottom') })`);
  const red = async () => { const [r, g, b] = await color(page, ...at); return r > 230 && g < 40 && b < 40; };
  const parts = page.locator('.bdv-bar').getByRole('button', { name: 'Parts on the board' });
  await expect(parts).toHaveAttribute('aria-pressed', 'true');
  await page.locator('.bdv-board').focus();
  await page.keyboard.press('b');
  expect(await red()).toBe(false); // nothing yet: the board alone, and no fault
  await page.evaluate(() => { window.there = true; view.again(); });
  await expect.poll(red).toBe(true);
  await page.keyboard.press('t');
  expect(await red()).toBe(false);
  await page.keyboard.press('b');
  const before = await page.evaluate(() => jobs.at(-1));
  await page.keyboard.press('+');
  await page.keyboard.press('+');
  await expect.poll(red).toBe(true);
  const fine = (job) => job.width / (job.rect.maxX - job.rect.minX);
  await expect.poll(async () => fine(await page.evaluate(() => jobs.at(-1)))).toBeGreaterThan(fine(before) * 1.2);
  await parts.click();
  expect(await red()).toBe(false);
  await page.locator('.bdv-board').focus();
  expect(await page.evaluate(() => view.link())).toMatchObject({ off: 'parts' });
  await page.keyboard.press('x');
  await expect(parts).toBeDisabled();
  await page.keyboard.press('x');
  await parts.click();
  await expect.poll(red).toBe(true);
  // one who can't draw them costs the board nothing, and isn't asked at every zoom
  await page.evaluate(() => { window.tries = 0; return open_({ above: async () => { window.tries += 1; throw new Error('no graphics card'); } }); });
  await expect(page.locator('.bdv-tag')).toContainText('The parts can’t be shown here');
  await expect(page.locator('.bdv-bar').getByRole('button', { name: 'The real board' })).toHaveAttribute('aria-pressed', 'true');
  await page.locator('.bdv-board').focus();
  await page.keyboard.press('+');
  await page.evaluate(() => view.ready());
  expect(await page.evaluate(() => tries)).toBe(1);
  expect(errors).toEqual([]);
});

test('a sharper picture of the parts takes the place of the coarse one: no blur is left round a part', async ({ page }) => {
  await open(page);
  const at = await page.evaluate(() => { const b = data.bounds; return [b.minX + (b.maxX - b.minX) * 0.313, b.minY + (b.maxY - b.minY) * 0.607]; });
  await page.evaluate(`window.there = true; open_({ above: (${oneAbove})(${JSON.stringify(at)}, 'top') })`);
  await page.evaluate(([cx, cy]) => view.stage.setView({ cx: cx + 1, cy, s: 160 }), at); // the part's right edge, closely
  await expect.poll(() => page.evaluate(() => Math.max(...jobs.map((job) => job.width / (job.rect.maxX - job.rect.minX))))).toBeGreaterThan(150);
  const beside = (mm) => color(page, at[0] + 1 + mm, at[1]);
  await expect.poll(async () => (await beside(-0.02))[0], { timeout: 30_000 }).toBeGreaterThan(230);
  const parts = page.locator('.bdv-bar').getByRole('button', { name: 'Parts on the board' });
  const seen = async () => { const out = []; for (const mm of [0.02, 0.03, 0.05]) out.push((await beside(mm)).slice(0, 3)); return out; };
  const withParts = await seen();
  await parts.click();
  expect(withParts).toEqual(await seen());
});

test('the board never waits for its parts', async ({ page }) => {
  await open(page);
  await page.evaluate(() => { window.jobs = []; return open_({ above: (job) => new Promise((resolve) => { window.jobs.push({ job, resolve }); }) }); }); // it resolves: the board is there
  await page.waitForFunction(() => jobs.length === 1);
  await page.locator('.bdv-board').focus();
  const at = await page.evaluate(() => { const b = data.bounds; return [(b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2]; });
  for (const key of ['b', '+', '+', 't', '+']) { await page.keyboard.press(key); await page.evaluate(() => view.ready()); }
  expect((await color(page, ...at))[3]).toBe(255);
  // one at a time is asked for, and of what was passed over meanwhile only what is still to be seen
  expect(await page.evaluate(() => jobs.length)).toBe(1);
  await page.evaluate(() => { window.shut = 0; const c = document.createElement('canvas'); c.width = c.height = 4; c.close = () => { window.shut += 1; }; window.one = c; jobs[0].resolve(c); });
  await page.waitForFunction(() => jobs.length === 2);
  expect(await page.evaluate(() => jobs[1].job.side)).toBe('top');
  await page.evaluate(() => { view.again(); jobs[1].resolve(window.one); });
  await expect.poll(() => page.evaluate(() => shut)).toBe(2); // the one it had, and the one that was asked for before
  // a question that hangs doesn't hold up the next one
  const before = await page.evaluate(() => { const n = jobs.length; view.again(); return n; });
  await page.waitForFunction((n) => jobs.length > n, before);
  await page.evaluate(() => view.destroy());
});

test('in a closed frame the page around it draws the parts', async ({ page }) => {
  await page.goto('/test/browser/pages/boardview-frame.html');
  await page.waitForFunction(() => window.ready);
  const html = await boardviewFrame({ html: true });
  await page.route('**/board.zip', (route) => route.fulfill({ body: Buffer.from(boardZip()) }));
  await page.evaluate(async (h) => window.start(h, await (await fetch('/board.zip')).arrayBuffer(), { above: true }), html);
  await page.waitForFunction(() => window.said.some((s) => s.type === 'above'), null, { timeout: 60_000 });
  const job = await page.evaluate(() => window.said.find((s) => s.type === 'above'));
  expect(job).toMatchObject({ side: 'top', id: 1 });
  expect(job.width).toBeGreaterThan(100);
  const answer = (id, colored) => page.evaluate(async ([to, on, w, h]) => {
    const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); if (on) { g.fillStyle = '#ff0000'; g.fillRect(0, 0, w, h); }
    window.tell({ type: 'above', id: to, picture: on ? await createImageBitmap(c) : null });
  }, [id, colored, job.width, job.height]);
  await answer(1, false);
  await page.waitForFunction(() => window.said.some((s) => s.type === 'opened'), null, { timeout: 60_000 });
  await page.evaluate(() => window.tell({ type: 'above', again: true }));
  await page.waitForFunction(() => window.said.filter((s) => s.type === 'above').length === 2);
  await answer(2, true);
  const frame = page.frameLocator('iframe');
  await expect.poll(() => frame.locator('.bdv-board').evaluate((board) => [...board.querySelectorAll('canvas')].some((c) => { const [r, g, b, a] = c.getContext('2d')?.getImageData(c.width / 2, c.height / 2, 1, 1).data ?? []; return a > 0 && r > 230 && g < 40 && b < 40; })), { timeout: 20_000 }).toBe(true);
});

test('the solder paste comes by itself when the parts go, and by its switch', async ({ page }) => {
  const errors = await open(page);
  await expect(page.locator('.bdv-bar').getByRole('button', { name: 'Solder paste' })).toHaveCount(0); // without a page that draws the parts: in the list of layers, as ever
  const pad = await page.evaluate(() => { const p = view.model.pad('U2', '1'); return p.at; });
  await page.evaluate(`window.there = true; open_({ above: (${oneAbove})([-500, -500], 'top') })`);
  const [parts, paste] = [page.locator('.bdv-bar').getByRole('button', { name: 'Parts on the board' }), page.locator('.bdv-bar').getByRole('button', { name: 'Solder paste' })];
  const gray = async () => { const [r, g, b] = await color(page, ...pad); return Math.max(r, g, b) - Math.min(r, g, b) < 30; }; // else the gold of the pad
  const link = () => page.evaluate(() => { const { off, with: more } = view.link(); return [off ?? '', more ?? '']; });
  expect([await gray(), await paste.getAttribute('aria-pressed')]).toEqual([false, 'false']);
  await parts.click();
  await expect.poll(gray).toBe(true);
  expect([await paste.getAttribute('aria-pressed'), await link()]).toEqual(['true', ['parts', '']]); // nobody chose the paste: the link doesn't say so
  await paste.click();
  await expect.poll(gray).toBe(false);
  expect(await link()).toEqual(['paste,parts', '']);
  await paste.click(); // as it is by itself: no choice any more
  expect(await link()).toEqual(['parts', '']);
  await parts.click();
  await paste.click();
  await expect.poll(gray).toBe(true);
  expect(await link()).toEqual(['', 'paste']);
  const state = await page.evaluate(() => JSON.stringify(boardview.parseBoardState({ off: 'parts,paste' }).show));
  expect(JSON.parse(state)).toMatchObject({ parts: false, paste: false });
  await page.locator('.bdv-board').focus();
  await page.keyboard.press('x');
  await expect(paste).toBeDisabled();
  expect(errors).toEqual([]);
});

test('a side without a paste layer, or with nothing on it, says so', async ({ page }) => {
  await open(page);
  await page.evaluate(() => open_({ data: { ...data, faces: { top: { ...data.faces.top, layers: { ...data.faces.top.layers, paste: null } }, bottom: { ...data.faces.bottom, layers: { ...data.faces.bottom.layers, paste: '%FSLAX46Y46*%\n%MOMM*%\nM02*' } } } }, above: async () => null }));
  const tag = page.locator('.bdv-tag');
  await expect(tag).toBeHidden(); // with the parts on nobody looks for it
  await page.locator('.bdv-bar').getByRole('button', { name: 'Parts on the board' }).click();
  await expect(tag).toContainText('paste layer');
  await page.locator('.bdv-bar').getByRole('button', { name: 'Bottom side' }).click();
  await expect(tag).toContainText('The stencil has no opening on the bottom');
  await page.locator('.bdv-bar').getByRole('button', { name: 'Solder paste' }).click();
  await expect(tag).toBeHidden();
});

test('a paste file nobody can read leaves the board alone', async ({ page }) => {
  await open(page);
  const pad = await page.evaluate(() => view.model.pad('U2', '1').at);
  await page.evaluate(() => open_({ data: { ...data, faces: { ...data.faces, top: { ...data.faces.top, layers: { ...data.faces.top.layers, paste: 'G04 D03*' } } } }, above: async () => null }));
  await page.locator('.bdv-bar').getByRole('button', { name: 'Parts on the board' }).click();
  await expect(page.locator('.bdv-tag')).toContainText('The solder paste file can’t be read', { timeout: 20_000 });
  const real = page.locator('.bdv-bar').getByRole('button', { name: 'The real board' });
  await expect(real).toHaveAttribute('aria-pressed', 'true');
  const [r, , b] = await color(page, ...pad);
  expect(r - b).toBeGreaterThan(60); // the gold of the pad
  await page.locator('.bdv-bar').getByRole('button', { name: 'Bottom side' }).click(); // the other side has its own file
  await expect(page.locator('.bdv-tag')).toContainText('The stencil has no opening on the bottom');
});
