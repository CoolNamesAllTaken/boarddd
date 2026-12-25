// boarddd/boardview/frame.js: the viewer in a closed frame (sandbox="allow-scripts", no network, no storage, no origin of
// its own). It runs as it is loaded and speaks with the page around it by messages alone; `scripts/build-boardview-frame.mjs`
// makes one file of it (`--3d`: the same with the 3D view). Every message is { boardview: 1, type, ... }.
//
//   to the frame     open   { wasm, board, link?, theme?, list?, links?, glb?, dracoDecoder? }
//                             wasm, board: ArrayBuffers (the renderer's wasm_gerber_processor_bg.wasm, a board file as
//                             readBoardZip() takes it); link: { part: 'U1', ... }; links: { part: [{ id, label, title }],
//                             net: [...] }, buttons on the cards; with 3D: glb: the model (else the board file's
//                             board.glb), dracoDecoder: { js, wasm } for a Draco-compressed one (three's
//                             draco_wasm_wrapper.js and draco_decoder.wasm)
//                    show   { link }     another part, net or side of the board on show
//                    theme  { theme }    'light', 'dark' or null
//   from the frame   ready               it listens
//                    opened { name, parts, nets, missing }
//                    change { link }     what is on show now, for the page's own address
//                    select { part, pad, net }
//                    follow { id, part?, mpn?, value?, net? }
//                    error  { message }
import { runFrame } from './frame-run.js';

runFrame();
