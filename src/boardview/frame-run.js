// boarddd/boardview: what runs in a closed frame; see frame.js for the messages. `solid`: the 3D half, when the frame's file
// carries it; `draco(bytes)`: three's Draco decoder made from what the page hands in.
import * as glue from '../../third_party/wasm-gerber-renderer/core/wasm/wasm_gerber_processor.js';
import { readBoardZip } from './data.js';
import { parseBoardState } from './state.js';
import { createBoardView } from './view.js';

export function runFrame({ solid = null, draco = null } = {}) {
  const outside = globalThis.parent;
  let origin = '*';
  let view = null;
  let opening = 0;
  const asked = new Map(); // what the page is to draw of the parts
  let number = 0;
  const say = (type, more = {}) => outside.postMessage({ boardview: 1, type, ...more }, origin);
  const message = (error) => String(error?.message || error).slice(0, 500);

  async function open({ wasm, board, glb = null, dracoDecoder = null, link = null, theme = null, list = true, links = null, later = [], above = false }) {
    opening += 1;
    const mine = opening;
    const data = await readBoardZip(board);
    if (mine !== opening) return; // another board was handed in meanwhile
    view?.destroy();
    let host = document.getElementById('boardview');
    if (!host) {
      host = document.createElement('div');
      host.id = 'boardview';
      document.body.append(host);
    }
    host.style.position = 'fixed';
    host.style.inset = '0';
    const dracoLoader = dracoDecoder && draco ? draco(dracoDecoder) : null;
    const packed = data.models;
    const models = async () => {
      const found = glb ? { glb } : await (typeof packed === 'function' ? packed() : packed);
      return found && { ...found, dracoLoader };
    };
    const next = createBoardView(host, {
      data, theme, list, solid, models, later: Array.isArray(later) ? later : [],
      state: link ? parseBoardState(link) : null,
      rendererOptions: { wasmModule: glue, wasmInitInput: { module_or_path: wasm } },
      above: above ? (job) => new Promise((resolve, reject) => {
        number += 1;
        const id = number;
        const late = setTimeout(() => { asked.delete(id); reject(new Error('no answer')); }, 20_000);
        asked.set(id, (picture) => { clearTimeout(late); asked.delete(id); resolve(picture); });
        say('above', { id, ...job });
      }) : null,
      links: links ? (item) => (item.part ? links.part : links.net) ?? [] : null,
    });
    view = next;
    next.on('change', (e) => say('change', { link: e.link }));
    next.on('select', (e) => say('select', e));
    next.on('more', (e) => say('more', e));
    next.on('follow', ({ id, item }) => say('follow', { id, ...item }));
    next.on('error', ({ error }) => say('error', { message: message(error) }));
    await next.ready();
    if (view === next) say('opened', { name: data.name, parts: next.model.parts.length, nets: next.model.nets.length, missing: data.missing });
  }

  globalThis.addEventListener('message', (event) => {
    if (event.source !== outside || event.data?.boardview !== 1) return;
    const { type, ...rest } = event.data;
    if (event.origin && event.origin !== 'null') origin = event.origin;
    if (type === 'open') open(rest).catch((error) => say('error', { message: message(error) }));
    else if (type === 'show') view?.setState(parseBoardState(rest.link ?? {}));
    else if (type === 'theme') view?.setTheme(rest.theme);
    else if (type === 'above') { if (rest.again) view?.again(); else if (asked.has(rest.id)) asked.get(rest.id)(rest.picture ?? null); else rest.picture?.close?.(); }
  });
  // Somebody is there: for a page that signs out without a hand. A press alone counts, no key: a scanner types too.
  let hand = -Infinity;
  globalThis.addEventListener('pointerdown', (event) => {
    if (!event.isTrusted || event.timeStamp - hand < 1000) return;
    hand = event.timeStamp;
    say('hand');
  }, true);
  // After this press nobody types in here: the page may take the focus back (a scanner types into whatever has it). A right
  // click and a drag that ends outside bring no click, so three events are heard and one press may say it more than once. With a
  // finger the focus comes only after pointerup, and through a label (the magnifier) only after the click: what was pressed
  // counts as well as what has the focus.
  const typing = (el) => Boolean((el?.closest?.('label')?.control ?? el)?.closest?.('input:not([type=range]), textarea, select'));
  for (const type of ['click', 'pointerup', 'contextmenu']) {
    globalThis.addEventListener(type, (event) => {
      if (event.isTrusted && !typing(event.target) && !typing(document.activeElement)) say('free');
    });
  }
  say('ready');
}
