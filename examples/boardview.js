// The board viewer on KiCad's RoyalBlue54L-Feather demo: its fab files read here, its parts from the board@1 the Python
// reader wrote. ?zip=/path.zip opens a board file from this server instead. What is chosen is kept after the #.
import { boardFromGerbers, createBoardView, parseBoardState, readBoardZip } from 'boarddd/boardview/index.js';

const FAB = '../fixtures/royalblue54L_feather/fab/RoyalBlue54L-Feather-';
const FILES = ['Edge_Cuts.gbr', 'F_Cu.gbr', 'B_Cu.gbr', ...[1, 2, 3, 4, 5, 6].map((i) => `In${i}_Cu.gbr`), ...['F', 'B'].flatMap((s) => ['Mask', 'Silkscreen', 'Paste'].map((k) => `${s}_${k}.gbr`)), 'PTH.drl', 'NPTH.drl'];

const query = new URLSearchParams(location.search);
async function board() {
  if (query.has('zip')) return readBoardZip(await (await fetch(query.get('zip'))).arrayBuffer());
  const texts = await Promise.all(FILES.map(async (name) => ({ name: `RoyalBlue54L-Feather-${name}`, text: await (await fetch(FAB + name)).text() })));
  const { components } = await (await fetch('../fixtures/royalblue54L_feather/board.json')).json();
  return boardFromGerbers(texts, { name: 'RoyalBlue54L Feather', colors: { mask: 'blue', silkscreen: 'white', finish: 'enig' }, parts: query.has('bare') ? null : components });
}

const t0 = performance.now();
const data = await board();
const t1 = performance.now();
const solid = async (...args) => (await import('boarddd/boardview3d/index.js')).createSolidView(...args); // three.js only when 3D is opened
const models = query.has('zip') ? null : async () => ({ glb: await (await fetch('data/royalblue54L_feather/board.glb')).arrayBuffer() });
const view = createBoardView(document.getElementById('view'), { data, solid, ...(models ? { models } : {}), theme: query.get('theme'), state: parseBoardState(new URLSearchParams(location.hash.slice(1))) });
view.on('change', ({ link }) => history.replaceState(null, '', `#${new URLSearchParams(link)}`));
await view.ready();
window.boardview = { view, times: { read: t1 - t0, shown: performance.now() - t1 } };
