// boarddd/boardview: the board viewer: the real faces, the X-ray of the copper, parts and nets chosen on the board or in
// the lists beside it. Everything is handed in (boardData() or readBoardZip()); it fetches nothing and stores nothing, so
// it also runs in a closed frame. What it shows is a state a page may keep in its address (state.js).
import { createGerberRenderer } from '../gerber/index.js';
import { draw, inTurn, layers as layerContent, renderContent } from '../view2d/content.js';
import { boardPalette } from '../gerber/palette.js';
import { createStage, measureText, STAGE_CSS } from '../view2d/stage.js';
import { createCopperPainter, xrayColor } from './copper.js';
import { button, h, icon, netText } from './dom.js';
import { faceContent, facePicture, FACE_LAYERS } from './face.js';
import { createMarks } from './marks.js';
import { boardModel } from './model.js';
import { createPanel, layerName } from './panel.js';
import { formatBoardState, SWITCHES } from './state.js';
import { BOARD_VIEW_CSS } from './style.js';

const SWITCH_NAMES = { copper: 'Copper', holes: 'Holes', mask: 'Soldermask', silk: 'Silkscreen', paste: 'Solder paste', pin1: 'Pin 1', names: 'Names', parts: 'Parts', cover: 'Shield, lid' };
const nothing = () => draw(() => {});

/**
 * A viewer filling `host`. Options:
 *   data       boardData() (required)
 *   renderer   a GerberRenderer, a promise of one or a function returning either; else one is made with `rendererOptions`
 *              ({ wasmModule, wasmInitInput }: nothing is fetched then)
 *   state      what to show at first: getState(), or parseBoardState() of a link
 *   palette    boardPalette() options over the board's own colors
 *   theme      'light' | 'dark'; absent: as the page or the system has it
 *   list       false: without the lists at first
 *   links      (item) => [{ label, title?, href? }] on a part's ({ part, mpn, value }) or a net's ({ net }) card; one without
 *              href raises 'follow'
 *   facts      (item) => [{ label, text, title? }]: lines a page adds to the same cards (where a part lies, who places it)
 *   later      ['nets']: the copper with its nets is not handed in yet but can be. X-ray and the list of nets stay pressable, and a
 *              press, or a state that needs them, raises 'more' { want: 'nets', link }: open the whole board with that link
 *   solid      the 3D half: boardview3d's createSolidView, or a function that loads it first:
 *              async (...a) => (await import('boarddd/boardview3d')).createSolidView(...a). Without it there is no 3D
 *   models     for the 3D: { glb, dracoLoader? } or a function that returns it (called when the 3D is first opened)
 *   above      the parts as they lie on a side, for the real board: async ({ side, rect, width, height }) => a canvas or ImageBitmap of
 *              `rect` (board mm) at this size, clear where there is none, seen as the faces are (the bottom as from the top);
 *              or null, nothing yet: `again()` when there is. The board never waits for it. An ImageBitmap is the viewer's then: it
 *              closes it. With `above` the bar has a switch for the parts
 *   injectCss  false under a policy without inline styles: ship BOARD_VIEW_CSS and STAGE_CSS yourself
 * Events (`on(name, fn)` returns the way to stop): 'change' { state, link }, 'select' { part, pad, net }, 'follow' { item, ... },
 * 'more' { want, link } (see `later`), 'error' { error }.
 */
export function createBoardView(host, options = {}) {
  const { data, palette = {}, rendererOptions = {}, links = null, facts = null, later = [], above = null, injectCss = true, theme = null, solid: makeSolid = null } = options;
  const models = options.models ?? data.models ?? null;
  if (!data?.bounds) throw new TypeError('createBoardView needs data: boardData() or readBoardZip()');
  const model = boardModel(data);
  const listeners = new Map();
  const emit = (name, payload) => { for (const fn of listeners.get(name) ?? []) fn(payload); };
  // one renderer for everything the viewer draws; a new one after a failure (a phone takes a page's WebGL away in the background)
  let made = null;
  const renderer = () => (made ??= Promise.resolve(options.renderer
    ? (typeof options.renderer === 'function' ? options.renderer() : options.renderer)
    : createGerberRenderer(document.createElement('canvas'), rendererOptions)));
  const letGo = () => {
    if (made && !options.renderer) made.then((r) => inTurn(r, () => r.dispose())).catch(() => {});
    made = null;
  };
  const painted = Object.values(data.faces).some((f) => Object.values(f.layers).some(Boolean));
  const colors = { ...(data.colors.mask ? { mask: data.colors.mask } : {}), ...(data.colors.silkscreen ? { silk: data.colors.silkscreen } : {}), ...(data.colors.finish ? { finish: data.colors.finish } : {}), ...palette };

  const S = { side: 'top', look: painted ? 'real' : 'xray', layers: null, show: { ...SWITCHES }, part: null, pad: null, net: null, hot: null, dim: '2d', apart: 0 };
  let noFace = painted ? '' : 'No copper, soldermask or silkscreen in the files'; // why there is no real board to see
  let problem = ''; // about what was asked for
  let broken = ''; // about the drawing
  let destroyed = false;
  const netsLater = later.includes('nets') && !model.layers.length;
  let asked = 0; // when the nets were asked for

  /** The paste lies under the parts: with a page that draws them it is there by itself while they are off, until somebody presses its switch. */
  const unread = new Set(); // the sides whose paste file can't be read
  const pasteByItself = () => Boolean(above) && S.look === 'real' && !S.show.parts;
  const shown = (key) => (key === 'paste' ? S.show.paste ?? pasteByItself() : S.show[key]);
  const press = (key) => {
    const next = !shown(key);
    set({ show: { [key]: key === 'paste' && next === pasteByItself() ? null : next } });
  };

  // --- the page
  const tag = h('div', { class: 'bdv-tag', role: 'status', hidden: true });
  const board = h('div', { class: 'bdv-board', tabindex: 0, role: 'group', 'aria-label': `The board${data.name ? ` ${data.name}` : ''}. Arrows move it, + and − zoom, 0 shows all of it` });
  const main = h('div', { class: 'bdv-main' }, board);
  const side = h('aside', { class: 'bdv-side', 'aria-label': 'Parts and nets' });
  const body = h('div', { class: 'bdv-body' }, main, side);
  const root = h('div', { class: 'bdv', 'data-theme': theme }, injectCss ? h('style', { text: STAGE_CSS + BOARD_VIEW_CSS }) : null, body);
  host.append(root);

  const grow = Math.max(data.bounds.maxX - data.bounds.minX, data.bounds.maxY - data.bounds.minY) * 0.01;
  const area = { minX: data.bounds.minX - grow, maxX: data.bounds.maxX + grow, minY: data.bounds.minY - grow, maxY: data.bounds.maxY + grow };
  const coarse = globalThis.matchMedia?.('(pointer: coarse)').matches;
  const stage = createStage(board, { bounds: area, padding: 0.02, paddingPx: 14, maxPixels: coarse ? 6e6 : 9e6, maxScale: 1500, injectCss: false, dblclickFit: false });
  const painter = createCopperPainter(model);
  const solidHost = h('div', { class: 'bdv-solid', hidden: true });
  board.append(solidHost);

  // --- what is drawn: the board, the marks printed on it in the X-ray, the net lit up
  const kept = new Map();
  const once = (key, make) => { if (!kept.has(key)) kept.set(key, make()); return kept.get(key); };
  const shownLayers = () => model.layers.filter((l) => !S.layers || S.layers.includes(l));
  const inView = () => (S.look === 'xray' ? shownLayers() : [model.outer[S.side]].filter(Boolean));
  function baseContent() {
    if (S.look === 'xray') return once(`x${S.side}${shownLayers()}`, () => painter.xray(shownLayers(), { side: S.side, rect: area }));
    const on = FACE_LAYERS.filter(shown);
    if (!on.includes('paste') || unread.has(S.side)) return once(`f${S.side}${on}`, () => faceContent(renderer, data.faces[S.side], { show: on.filter((k) => k !== 'paste'), palette: colors, rect: area }));
    // the paste comes by itself: a file of it that can't be read must not take the board along
    const { side: from } = S;
    return once(`f${from}${on}`, () => draw(async (g, job) => {
      const picture = (show) => facePicture(renderer, data.faces[from], { bounds: job.rect, show, palette: colors, width: job.width, height: job.height });
      const canvas = await picture(on).catch(async () => {
        letGo();
        const without = await picture(on.filter((k) => k !== 'paste')); // it wasn't the paste: then this fails, too
        unread.add(from);
        say();
        return without;
      });
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.drawImage(canvas, 0, 0);
    }, area));
  }
  function printContent() {
    if (S.look !== 'xray' || noFace) return nothing();
    const face = data.faces[S.side].layers;
    const on = [['paste', [0.72, 0.76, 0.8], 0.8], ['silk', [1, 1, 1], 0.75]].filter(([k]) => shown(k) && face[k]);
    if (!on.length) return nothing();
    return once(`p${S.side}${on.map((x) => x[0])}`, () => {
      const print = layerContent(on.map(([k, color, alpha]) => ({ source: face[k], color, alpha, name: k })), { rect: area });
      return draw(async (g, job) => {
        const { canvas } = await renderContent(print, job, renderer);
        g.setTransform(1, 0, 0, 1, 0, 0);
        g.drawImage(canvas, 0, 0);
      }, area);
    });
  }
  function litContent() {
    if (!S.net || !model.net(S.net)) return null;
    const near = inView();
    return once(`n${near}|${S.net}`, () => painter.lit([S.net], { near, rect: area }));
  }
  // the parts over the real board: the page draws them, beside the board and never in its way. What is there is laid down at once, stretched while a
  // sharper one is on its way; `areas`: the areas still to be asked for, one after another, the newest first
  const pictures = { top: [], bottom: [] };
  const areas = new Map();
  let aboveTurn = 0; // what was asked before again() counts no more
  let partsOff = false; // nothing yet, or they failed: not asked again before again()
  let asking = -1; // the turn that is being asked in: a question that hangs doesn't hold up the next one
  const fineness = ({ rect, width }) => width / (rect.maxX - rect.minX);
  const holds = (one, { rect }) => one.rect.minX <= rect.minX + 1e-6 && one.rect.maxX >= rect.maxX - 1e-6 && one.rect.minY <= rect.minY + 1e-6 && one.rect.maxY >= rect.maxY - 1e-6;
  const letPictures = (list) => { for (const one of list.splice(0)) one.picture.close?.(); };
  function aboveContent() {
    if (!above || S.look !== 'real' || noFace || !S.show.parts) return null;
    const from = S.side;
    return once(`a${from}`, () => draw((g, job) => {
      const px = fineness(job);
      g.setTransform(1, 0, 0, 1, 0, 0);
      for (const { rect, picture } of pictures[from]) {
        const at = [(rect.minX - job.rect.minX) * px, (job.rect.maxY - rect.maxY) * px, (rect.maxX - rect.minX) * px, (rect.maxY - rect.minY) * px];
        g.clearRect(...at); // they are clear where no part is: a coarser one below would stay to be seen as a blur round every part
        g.drawImage(picture, ...at);
      }
      if (partsOff || pictures[from].some((one) => holds(one, job) && fineness(one) > px * 0.98)) return;
      const key = [from, ...Object.values(job.rect), job.width].join();
      areas.delete(key);
      areas.set(key, { side: from, rect: job.rect, width: job.width, height: job.height });
      while (areas.size > 2) areas.delete(areas.keys().next().value); // the whole board and what is on the screen; older ones nobody sees any more
      askAbove();
    }, area));
  }
  async function askAbove() {
    if (asking === aboveTurn) return;
    const mine = aboveTurn;
    asking = mine;
    while (areas.size && !partsOff && !destroyed && mine === aboveTurn) {
      const [key, job] = [...areas].at(-1);
      areas.delete(key);
      let picture = null;
      try { picture = await above({ ...job }); } catch { if (mine === aboveTurn) { partsOff = true; note('The parts can’t be shown here'); } continue; }
      if (destroyed || mine !== aboveTurn) { picture?.close?.(); continue; }
      if (!picture) { partsOff = true; continue; }
      const list = pictures[job.side];
      list.push({ rect: job.rect, width: job.width, picture });
      list.sort((p, q) => fineness(p) - fineness(q)); // the sharpest is laid down last
      while (list.length > 3) list.splice(1, 1)[0].picture.close?.();
      redrawAbove();
    }
    if (asking === mine) asking = -1;
  }
  function redrawAbove() {
    for (const key of kept.keys()) if (key[0] === 'a') kept.delete(key);
    if (S.dim === '2d') stage.setLayer(0, 3, { content: aboveContent() });
  }
  function askAgain() {
    aboveTurn += 1;
    partsOff = false;
    areas.clear();
    letPictures(pictures.top);
    letPictures(pictures.bottom);
    redrawAbove();
  }
  // the bare shape in the mask's color, there at once: what is seen until a side is drawn
  const shape = draw((g) => {
    if (!data.outline) return;
    g.fillStyle = `rgb(${boardPalette(colors).mask.color.map((v) => Math.round(v * 255)).join()})`;
    g.beginPath();
    for (const ring of [data.outline.board, ...data.outline.cutouts]) { ring.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.closePath(); }
    g.fill('evenodd');
  }, area);
  stage.setScene([{ layers: [{ content: shape }, { content: nothing() }, { content: nothing() }, { content: nothing() }, { content: nothing() }] }]);
  let drawnAs = '';
  function paint() {
    solidHost.hidden = S.dim !== '3d';
    stage.root.style.visibility = S.dim === '3d' ? 'hidden' : '';
    if (S.dim === '3d') { paintSolid(); return; } // the 2D is drawn when it is seen again
    if (kept.size > 40) kept.clear();
    stage.setFlip(S.side === 'bottom');
    board.classList.toggle('is-xray', S.look === 'xray');
    // another side: never the old one's picture under the new one's marks, however long the drawing takes
    if (drawnAs !== `${S.side}${S.look}`) for (const i of [1, 2, 3, 4]) stage.setLayer(0, i, { content: null });
    drawnAs = `${S.side}${S.look}`;
    stage.setLayer(0, 1, { content: baseContent() });
    stage.setLayer(0, 2, { content: printContent() });
    stage.setLayer(0, 3, { content: aboveContent() });
    stage.setLayer(0, 4, { content: litContent() });
    marks.redraw();
  }

  // --- the 3D half, made when it is first asked for
  let solid = null; // the promise of it
  let solidNow = null;
  let blocksKnown = false; // the 3D has been up once: which parts have no model
  let drawing = Promise.resolve();
  const same = () => (S.part ? model.same(S.part.ref) : []);
  function openSolid() {
    solid ??= Promise.resolve(makeSolid(solidHost, {
      data, model, painter, renderer, palette: colors, models, coarse, theme: dark() ? 'dark' : 'light',
      onPick: (hit) => { if (hit?.part) select({ part: hit.part }); else select(hit && what(hit.x, hit.y, 0.12, hit)); },
      onProblem: (words, error) => { note(words); emit('error', { error }); },
    })).then((made) => {
      if (destroyed) { made.destroy(); return null; }
      solidNow = made;
      return made;
    });
    solid.catch((error) => {
      // no WebGL, or the 3D code didn't come: the 2D is still there, and 3D can be asked for again
      solid = null;
      solidHost.replaceChildren();
      S.dim = '2d';
      refresh();
      note('3D can’t be shown here');
      emit('error', { error });
    });
    return solid;
  }
  function paintSolid() {
    working({ solid: jobs.solid + 1 });
    drawing = openSolid().then((made) => made?.show({ side: S.side, look: S.look, layers: shownLayers(), show: { ...S.show, paste: shown('paste') }, part: S.part, pad: S.pad, net: S.net, same: same(), apart: S.apart })).then(() => {
      if (solidNow && !blocksKnown) { blocksKnown = true; if (S.part) panel.refresh(); } // the card may say now that a part has no model
    })
      .catch(() => {}).finally(() => working({ solid: jobs.solid - 1 }));
  }
  // drawing that takes a moment is shown to be going on
  let slow = null;
  let going = false;
  const jobs = { flat: false, solid: 0 }; // the 2D says when it starts and stops; the 3D is counted
  function working(change) {
    Object.assign(jobs, change);
    const was = going;
    going = jobs.flat || jobs.solid > 0;
    if (was === going) return;
    clearTimeout(slow);
    if (going) slow = setTimeout(() => { busy.hidden = false; }, 250); else busy.hidden = true;
    fade();
  }
  const dark = () => (root.dataset.theme ? root.dataset.theme === 'dark' : root.closest('[data-theme]') ? root.closest('[data-theme]').dataset.theme === 'dark' : Boolean(globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches));

  const marks = createMarks(stage, model, () => ({
    side: S.side, part: S.part, pad: S.pad, same: same(), hot: S.hot, pin1: S.show.pin1, names: S.show.names,
  }));

  // --- the bar
  const pressed = (node, on) => node.setAttribute('aria-pressed', String(Boolean(on)));
  /** A side; in 3D straight from above or below, also when it was that side already. */
  const look = (to) => { set({ side: to }); if (S.dim === '3d') solidNow?.view(to); };
  const fit = () => (S.dim === '3d' ? solidNow?.fit() : stage.fit());
  const bar = {
    flat: button({ title: 'Flat ( 2 )', 'aria-label': 'Flat', on: { click: () => set({ dim: '2d' }) } }, '2D'),
    solid: button({ title: 'In space ( 3 )', 'aria-label': 'In space', on: { click: () => set({ dim: '3d' }) } }, '3D'),
    top: button({ title: 'Top side ( T )', 'aria-label': 'Top side', on: { click: () => look('top') } }, 'Top'),
    bottom: button({ title: 'Bottom side, turned over ( B )', 'aria-label': 'Bottom side', on: { click: () => look('bottom') } }, 'Bottom'),
    real: button({ title: 'As the board comes back', 'aria-label': 'The real board', on: { click: () => set({ look: 'real' }) } }, 'Real'),
    xray: button({ title: 'Through all copper layers ( X )', 'aria-label': 'X-ray', on: { click: () => set({ look: 'xray' }) } }, 'X-ray'),
    parts: button({ title: 'With its parts or without', 'aria-label': 'Parts on the board', on: { click: () => press('parts') } }, 'Parts'),
    paste: button({ title: 'Solder paste: what the stencil lets through. By itself while the parts are off', 'aria-label': 'Solder paste', on: { click: () => press('paste') } }, 'Paste'),
    layers: button({ title: 'What is shown ( L )', 'aria-label': 'What is shown', 'aria-expanded': 'false', on: { click: () => popup(pop.hidden) } }, icon('layers')),
    measure: button({ title: 'Measure: two points ( M )', 'aria-label': 'Measure', on: { click: () => measuring(stage.tool !== 'measure') } }, icon('measure')),
    fit: button({ title: 'The whole board ( 0 )', 'aria-label': 'The whole board', on: { click: fit } }, icon('fit')),
    list: button({ title: 'Parts and nets', on: { click: () => listed(body.classList.contains('is-wide')) } }, icon('list')),
  };
  const set3 = (label, ...nodes) => h('span', { class: 'bdv-set', role: 'group', 'aria-label': label }, nodes);
  const pop = h('div', { class: 'bdv-pop', role: 'group', 'aria-label': 'Layers and marks', hidden: true });
  const busy = h('div', { class: 'bdv-busy', hidden: true });
  board.append(busy, tag, pop);
  main.append(h('div', { class: 'bdv-bar' }, makeSolid ? set3('View', bar.flat, bar.solid) : null, set3('Side', bar.top, bar.bottom), set3('Look', bar.real, bar.xray), above ? set3('On it', bar.parts, bar.paste) : null, set3('Tools', bar.layers, bar.measure, bar.fit, bar.list)));

  function popup(open) {
    pop.hidden = !open;
    bar.layers.setAttribute('aria-expanded', String(open));
    if (open) switches();
  }
  function switches() {
    const swatch = (color) => {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('class', 'bdv-swatch');
      svg.setAttribute('viewBox', '0 0 15 15');
      const r = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      for (const [k, v] of Object.entries({ x: 1, y: 1, width: 13, height: 13, rx: 3, fill: color })) r.setAttribute(k, v);
      svg.append(r);
      return svg;
    };
    const one = (key, name, on, color, click, off = '') => {
      const node = button({ data: { switch: key }, title: off || name, 'aria-label': name, disabled: Boolean(off), on: { click } }, swatch(color), name);
      pressed(node, on);
      return node;
    };
    const faceColors = { copper: '#d9a93e', holes: '#6b747d', mask: '#3d8b5a', silk: '#ffffff', paste: '#aab4bd', pin1: '#ff3ea5', names: '#ffffff', parts: '#8d96a0', cover: '#c3cad1' };
    const plain = (key) => one(key, SWITCH_NAMES[key], shown(key), faceColors[key], () => press(key), FACE_LAYERS.includes(key) && key !== 'holes' ? data.faces[S.side].missing[key] ?? '' : '');
    const focus = pop.contains(document.activeElement) ? document.activeElement.dataset.switch : null;
    const drawn = S.look === 'xray'
      ? [...model.layers.map((l) => one(l, layerName(model.layers, l), shownLayers().includes(l), xrayColor(model.layers, l), () => {
        const now = new Set(shownLayers());
        if (!now.delete(l)) now.add(l);
        set({ layers: now.size === model.layers.length ? null : model.layers.filter((x) => now.has(x)) });
      })), ...(S.dim === '3d' ? [] : ['silk', 'paste'].map(plain))]
      : FACE_LAYERS.map(plain);
    const slider = S.dim === '3d' && S.look === 'xray' ? h('label', { class: 'bdv-apart', title: 'Take the layers apart' }, 'Apart',
      h('input', { class: 'bdv-range', type: 'range', min: 0, max: 1, step: 0.02, 'aria-label': 'Layers apart', data: { switch: 'apart' }, on: { input: (e) => { S.apart = Number(e.target.value); paint(); changed(); } } })) : null;
    if (slider) slider.lastChild.value = String(S.apart);
    pop.replaceChildren(...drawn, ...(slider ? [h('hr'), slider] : []), h('hr'), ...(S.dim === '3d' ? ['parts', ...(solidNow?.report().covers.length ? ['cover'] : []), 'pin1'] : [...(above && S.look !== 'xray' ? ['parts'] : []), 'pin1', 'names']).map(plain));
    if (focus) [...pop.children].find((n) => n.dataset?.switch === focus)?.focus();
  }
  function listed(on) { body.classList.toggle('is-wide', !on); pressed(bar.list, on); }
  function measuring(asked) {
    const on = asked && S.dim === '2d';
    stage.setTool(on ? 'measure' : 'pan');
    pressed(bar.measure, on);
    say();
  }

  // --- what is said over the board
  const DRAWS = /D0?[13]\*/; // a flash or a stroke
  const pasteWords = (from) => {
    const { layers: files, missing } = data.faces[from];
    if (unread.has(from)) return 'The solder paste file can’t be read';
    if (!files.paste) return missing?.paste || 'No solder paste layer in the files';
    return DRAWS.test(files.paste) ? null : `The stencil has no opening on the ${from}`;
  };
  let noted = null;
  let passing = false;
  /** Something about the drawing that passes: 4 seconds after the drawing is done, or a slow computer would never show it. */
  function note(words) {
    broken = words;
    passing = true;
    say();
    fade();
  }
  function fade() {
    clearTimeout(noted);
    if (!passing || going) return; // working() comes back here
    noted = setTimeout(() => { passing = false; broken = ''; if (!destroyed) say(); }, 4000);
  }
  function say(words = null) {
    let text = words;
    const m = stage.getMeasure();
    if (problem || broken) text = problem || broken;
    else if (text == null && stage.tool === 'measure') text = m ? measureText(m) : 'Press two points';
    else if (text == null && S.pad) text = [S.part.ref, S.pad.number && ` pad ${S.pad.number}`, S.net && ' · ', ...(S.net ? netText(S.net) : [])].filter(Boolean);
    else if (text == null && S.net) text = netText(S.net);
    // a side without its paste would look like one on which nothing is printed
    else if (text == null && above && S.look === 'real' && S.dim === '2d' && shown('paste')) text = pasteWords(S.side);
    tag.hidden = !text?.length;
    tag.classList.toggle('is-problem', Boolean(problem || broken));
    tag.replaceChildren(...(Array.isArray(text) ? text : text ? [text] : []));
  }

  // --- choosing
  const panel = createPanel(side, model, {
    select: (what) => { select(what, { fromList: true }); reveal(); },
    zoom: () => zoomTo(),
    clear: () => select(null),
    hover: (part) => { S.hot = part; marks.redraw(); },
    follow: (link) => emit('follow', link),
    more: () => more({ list: 'nets' }),
  }, { links, facts, later: netsLater, isBlock: (ref) => solidNow?.isBlock(ref) });

  /** Chooses { part, pad, net } (names; a pad brings its net) or null. Returns whether the board has it. */
  function select(what, { fromList = false, quiet = false } = {}) {
    const part = what?.part ? model.part(what.part) : null;
    const pad = part && what.pad != null ? model.pad(part.ref, what.pad) : null;
    const net = part ? (pad?.net || null) : what?.net && model.net(what.net) ? what.net : null;
    problem = '';
    Object.assign(S, { part, pad, net, hot: null });
    if (part && !pad && S.dim === '2d') S.side = part.side; // in 3D one looks at it from where one is
    if (pad && !pad.layers.includes(model.outer[S.side]) && S.look !== 'xray') S.side = pad.layers.includes(model.outer.top) ? 'top' : 'bottom';
    panel.set({ part, pad, net }, { fromList });
    refresh();
    if (!quiet) emit('select', { part: part?.ref ?? null, pad: pad?.number ?? null, net });
    return Boolean(!what || part || net);
  }
  const chosenBounds = () => {
    if (S.part) return S.part.bounds;
    return S.net ? model.netBounds(S.net) : null;
  };
  function zoomTo() {
    const b = chosenBounds();
    if (!b) return;
    if (S.dim === '3d') { solidNow?.zoomTo({ ref: S.part?.ref, bounds: b }); return; }
    const size = Math.max(b.maxX - b.minX, b.maxY - b.minY);
    stage.zoomTo(b, { minMm: Math.max(size * (S.part ? 2.2 : 1), 2.5), pad: 0.1 });
  }
  /** Brings what was chosen in a list into view: moved there, and closer when it would be too small to see. */
  function reveal() {
    const b = chosenBounds();
    if (!b) return;
    if (S.dim === '3d') { // the part glows: only turned over when it is on the far side
      if (S.part) { S.side = S.part.side; solidNow?.face(S.side); refresh(); }
      return;
    }
    const mm = stage.mmPerPx();
    const size = Math.max(b.maxX - b.minX, b.maxY - b.minY);
    if (S.part && size / mm < 16) { stage.zoomTo(b, { minMm: size * 14, pad: 0 }); return; }
    const [x0, y0] = stage.toScreen(b.minX, b.maxY);
    const [x1, y1] = stage.toScreen(b.maxX, b.minY);
    const [w, high] = [board.clientWidth, board.clientHeight];
    if (Math.min(x0, x1) >= 0 && Math.max(x0, x1) <= w && Math.min(y0, y1) >= 0 && Math.max(y0, y1) <= high) return;
    if (!S.part || size / mm > Math.min(w, high)) stage.zoomTo(b, { minMm: size, pad: 0.12 });
    else { const v = stage.getView(); stage.setView({ ...v, cx: (b.minX + b.maxX) / 2, cy: (b.minY + b.maxY) / 2 }); }
  }
  /** What a press at a point means: a pad first, then the part there, then a track, a via or an area. In 3D the press knows its side or layer. */
  function what(x, y, slack, { side = S.side, layer = null } = {}) {
    const near = layer ? [layer] : side !== S.side ? [model.outer[side]].filter(Boolean) : S.side === 'bottom' ? inView().reverse() : inView();
    const hit = model.copperAt(x, y, near, slack);
    const part = model.partAt(x, y, side) ?? model.partAt(x, y, side, slack);
    if (hit?.kind === 'pad' && hit.ref && model.part(hit.ref)) return { part: hit.ref, pad: hit.number };
    if (part && !(S.look === 'xray' && hit && hit.kind !== 'zone')) return { part: part.ref };
    return hit?.net ? { net: hit.net } : null;
  }
  const reach = (e) => (e.event.pointerType === 'touch' ? 10 : 5) * stage.mmPerPx();
  stage.on('click', (e) => {
    if (!pop.hidden) popup(false);
    if (stage.tool === 'measure') return;
    select(what(e.x, e.y, reach(e)));
  });
  stage.on('measure', () => say());

  // the mouse over the board says what is there
  let over = null;
  let waiting = 0;
  stage.on('move', (e) => {
    if (e.event.pointerType !== 'mouse' || stage.tool === 'measure') return;
    over = e;
    waiting ||= requestAnimationFrame(() => {
      waiting = 0;
      if (!over || destroyed) return;
      const w = what(over.x, over.y, reach(over));
      const part = w?.part ? model.part(w.part) : null;
      if (part !== S.hot) { S.hot = part; marks.redraw(); }
      if (!w) return say();
      const pad = part && w.pad != null ? model.pad(part.ref, w.pad) : null;
      const net = pad?.net || w.net;
      return say(part ? [part.ref, pad?.number ? ` pad ${pad.number}` : ` ${part.value}`, net ? ' · ' : '', ...(net ? netText(net) : [])] : netText(net));
    });
  });
  stage.on('leave', () => { over = null; if (S.hot) { S.hot = null; marks.redraw(); } say(); });

  // --- keys, wherever the focus is in the viewer but in a box to type in
  root.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.target.closest?.('input, textarea, select')) return;
    const v = stage.getView();
    const flat = S.dim === '2d';
    const move = (x, y) => stage.setView({ ...v, cx: v.cx + (x * (S.side === 'bottom' ? -1 : 1) * 60) / v.s, cy: v.cy + (y * 60) / v.s });
    const zoom = (k) => stage.setView({ ...v, s: v.s * k });
    const step = (by) => { const g = S.part && model.same(S.part.ref); if (g?.length > 1) { select({ part: g[(g.indexOf(S.part) + by + g.length) % g.length].ref }); reveal(); } };
    const keys = {
      ...(flat ? {
        ArrowLeft: () => move(-1, 0), ArrowRight: () => move(1, 0), ArrowUp: () => move(0, 1), ArrowDown: () => move(0, -1),
        '+': () => zoom(1.4), '=': () => zoom(1.4), '-': () => zoom(1 / 1.4),
      } : {
        ArrowLeft: () => solidNow?.turn(-1, 0), ArrowRight: () => solidNow?.turn(1, 0), ArrowUp: () => solidNow?.turn(0, 1), ArrowDown: () => solidNow?.turn(0, -1),
        '+': () => solidNow?.turn(0, 0, 1 / 1.25), '=': () => solidNow?.turn(0, 0, 1 / 1.25), '-': () => solidNow?.turn(0, 0, 1.25),
      }),
      ...(makeSolid ? { 2: () => set({ dim: '2d' }), 3: () => set({ dim: '3d' }) } : {}),
      0: fit, t: () => look('top'), b: () => look('bottom'), x: () => set({ look: S.look === 'xray' ? 'real' : 'xray' }),
      m: () => measuring(stage.tool !== 'measure'), l: () => popup(pop.hidden), z: zoomTo, n: () => step(1), p: () => step(-1),
      '/': () => { listed(true); panel.focusSearch(); },
      Escape: () => { if (!pop.hidden) { popup(false); bar.layers.focus(); } else if (stage.tool === 'measure') measuring(false); else if (S.part || S.net) select(null); else return false; return true; },
    };
    const act = keys[e.key.length === 1 ? e.key.toLowerCase() : e.key];
    if (!act || act() === false) return;
    e.preventDefault();
  });

  // --- the state
  /** Asks the page for the nets, with a link to what was wanted; again when nothing came for a while. */
  let wanted = null;
  function more(what = {}) {
    if (!netsLater) return;
    if (wanted) { Object.assign(wanted, what); return; } // still the same press or link
    if (Date.now() - asked < 10_000) return;
    asked = Date.now();
    wanted = { ...what };
    note('Loading the nets');
    // a moment later: a link given at the start asks before anybody can listen
    setTimeout(() => { const link = { ...linkNow(), ...wanted }; wanted = null; if (!destroyed) emit('more', { want: 'nets', link }); });
  }
  function refresh() {
    pressed(bar.flat, S.dim === '2d');
    pressed(bar.solid, S.dim === '3d');
    bar.measure.disabled = S.dim === '3d';
    if (S.dim === '3d' && stage.tool === 'measure') measuring(false);
    pressed(bar.top, S.side === 'top');
    pressed(bar.bottom, S.side === 'bottom');
    pressed(bar.real, S.look === 'real');
    pressed(bar.xray, S.look === 'xray');
    pressed(bar.parts, S.show.parts);
    pressed(bar.paste, shown('paste'));
    bar.paste.disabled = S.dim === '2d' && S.look === 'xray';
    bar.parts.disabled = S.dim === '2d' && S.look === 'xray';
    bar.real.disabled = !painted;
    bar.real.title = noFace || 'As the board comes back';
    bar.xray.disabled = !model.layers.length && !netsLater;
    if (!model.layers.length && !netsLater) bar.xray.title = data.missing.nets;
    if (!pop.hidden) switches();
    paint();
    say();
    changed();
  }
  function set({ side: to, look, layers, show, dim, apart } = {}) {
    if (to) S.side = to === 'bottom' ? 'bottom' : 'top';
    if (look === 'xray' && netsLater) more({ look: 'xray' });
    if (look === 'real' && painted) noFace = ''; // asked for again: tried again
    if (look) S.look = (look === 'xray' && model.layers.length) || !painted ? 'xray' : 'real';
    if (layers !== undefined) S.layers = layers && model.layers.some((l) => !layers.includes(l)) ? model.layers.filter((l) => layers.includes(l)) : null;
    if (dim === '2d' && S.dim === '3d' && !to && S.part && !S.pad) S.side = S.part.side; // back to the side the part is on
    if (dim) S.dim = dim === '3d' && makeSolid ? '3d' : '2d';
    if (Number.isFinite(apart)) S.apart = Math.min(1, Math.max(0, apart));
    if (show) for (const key of Object.keys(SWITCHES)) if (typeof show[key] === 'boolean' || (key === 'paste' && show[key] === null)) S.show[key] = show[key];
    refresh();
  }
  const getState = () => ({ part: S.part?.ref ?? null, pad: S.pad ? String(S.pad.number) : null, net: S.part ? null : S.net, side: S.side, look: S.look, layers: S.layers && [...S.layers], show: { ...S.show }, region: stage.getRegion(), dim: S.dim, apart: S.apart });
  /** Shows a state (getState(), or parseBoardState() of a link). Something the board doesn't have is said, not guessed. */
  function setState(s = {}) {
    const wantedNow = s.part || s.net;
    if (wantedNow || 'part' in s || 'net' in s) select(wantedNow ? s : null, { quiet: true });
    const found = !wantedNow || S.part || S.net;
    const lost = found && s.part && s.pad && !S.pad;
    // a link that names no side: the part's own, else the top
    set({ side: s.side ?? ('side' in s ? S.part?.side ?? 'top' : undefined), look: s.look ?? undefined, layers: s.layers, show: s.show, dim: s.dim, apart: s.apart });
    if (s.region !== undefined) stage.setRegion(s.region);
    if (s.region === null && wantedNow && found) reveal();
    if (s.list === 'nets') panel.show('nets');
    // what only the nets can answer is asked for, not denied
    if (netsLater && (s.net && !s.part || lost)) more({ ...(s.part ? { part: s.part, pad: String(s.pad) } : { net: s.net }), ...(s.look === 'xray' ? { look: 'xray' } : {}) });
    else if (!found) problem = `${wantedNow} is not on this board`;
    else if (lost) problem = `${s.part} has no pad ${s.pad}`;
    say();
  }
  /** The state as a link; a part on the bottom that is looked at from the top says so. */
  const linkNow = () => ({ ...formatBoardState(getState()), ...(S.part?.side === 'bottom' && S.side === 'top' ? { side: 'top' } : {}) });
  let saying = null;
  function changed() {
    clearTimeout(saying);
    saying = setTimeout(() => { if (!destroyed) emit('change', { state: getState(), link: linkNow() }); }, 200);
  }
  stage.on('view', changed);
  stage.on('busy', (e) => working({ flat: e.busy }));
  stage.on('error', ({ error }) => {
    letGo();
    if (S.look === 'real') {
      // no WebGL here, or a layer that can't be read: the copper needs neither
      noFace = 'The real board can’t be drawn here';
      if (model.layers.length) { set({ look: 'xray' }); note(noFace); } else broken = noFace;
    }
    say();
    emit('error', { error });
  });

  listed(options.list !== false);
  if (options.state) setState(options.state); else refresh();

  return {
    root, stage, model,
    select: (item) => { const ok = select(item, { quiet: true }); if (ok && item) reveal(); return ok; },
    getState, setState,
    /** Asks `links` and `facts` again for the card on show: what a page knows about a part has changed. */
    refresh: () => panel.refresh(),
    /** What `above` gives is another picture now, or the first. */
    again: askAgain,
    /** The state as a link's parameters: { part: 'U1', side: 'bottom', ... }. */
    link: linkNow,
    zoomTo, fit,
    setTheme(next) { if (next) root.dataset.theme = next; else delete root.dataset.theme; solidNow?.setTheme(dark() ? 'dark' : 'light'); },
    /** Resolves once what is on show is drawn. */
    async ready() { if (S.dim === '3d') await drawing; else await stage.ready(); },
    /** The 3D half (its viewer and what it matched), or null while it wasn't opened. */
    get solid() { return solidNow; },
    on(name, fn) {
      if (!listeners.has(name)) listeners.set(name, new Set());
      listeners.get(name).add(fn);
      return () => listeners.get(name).delete(fn);
    },
    destroy() {
      destroyed = true;
      letPictures(pictures.top);
      letPictures(pictures.bottom);
      clearTimeout(saying);
      clearTimeout(slow);
      clearTimeout(noted);
      solidNow?.destroy();
      cancelAnimationFrame(waiting);
      marks.remove();
      stage.destroy();
      letGo();
      root.remove();
      listeners.clear();
    },
  };
}

