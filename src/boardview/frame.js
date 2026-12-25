// boarddd/boardview/frame.js: the viewer in a closed frame (sandbox="allow-scripts", no network, no storage, no origin of
// its own). It runs as it is loaded and speaks with the page around it by messages alone; `scripts/build-boardview-frame.mjs`
// makes one file of it. Every message is { boardview: 1, type, ... }.
//
//   to the frame     open   { wasm, board, link?, theme?, list?, links? }   wasm, board: ArrayBuffers (the renderer's
//                             wasm_gerber_processor_bg.wasm, a board file as readBoardZip() takes it); link: { part: 'U1', ... };
//                             links: { part: [{ id, label, title }], net: [...] }, buttons on the cards
//                    show   { link }     another part, net or side of the board on show
//                    theme  { theme }    'light', 'dark' or null
//   from the frame   ready               it listens
//                    opened { name, parts, nets, missing }
//                    change { link }     what is on show now, for the page's own address
//                    select { part, pad, net }
//                    follow { id, part?, mpn?, value?, net? }
//                    error  { message }
import * as glue from '../../third_party/wasm-gerber-renderer/core/wasm/wasm_gerber_processor.js';
import { readBoardZip } from './data.js';
import { parseBoardState } from './state.js';
import { createBoardView } from './view.js';

const outside = globalThis.parent;
let origin = '*';
let view = null;
let opening = 0;
const say = (type, more = {}) => outside.postMessage({ boardview: 1, type, ...more }, origin);
const message = (error) => String(error?.message || error).slice(0, 500);

async function open({ wasm, board, link = null, theme = null, list = true, links = null }) {
  const mine = ++opening;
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
  const next = createBoardView(host, {
    data, theme, list,
    state: link ? parseBoardState(link) : null,
    rendererOptions: { wasmModule: glue, wasmInitInput: { module_or_path: wasm } },
    links: links ? (item) => (item.part ? links.part : links.net) ?? [] : null,
  });
  view = next;
  next.on('change', (e) => say('change', { link: e.link }));
  next.on('select', (e) => say('select', e));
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
});
say('ready');
