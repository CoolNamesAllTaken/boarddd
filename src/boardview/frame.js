// boarddd/boardview/frame.js: the viewer in a closed frame (sandbox="allow-scripts", no network, no storage, no origin of
// its own). It runs as it is loaded and speaks with the page around it by messages alone; `scripts/build-boardview-frame.mjs`
// makes one file of it (`--3d`: the same with the 3D view). Every message is { boardview: 1, type, ... }.
//
//   to the frame     open   { wasm, board, link?, theme?, list?, links?, later?, above?, glb?, dracoDecoder? }
//                             wasm, board: ArrayBuffers (the renderer's wasm_gerber_processor_bg.wasm, a board file as
//                             readBoardZip() takes it); link: { part: 'U1', ... }; links: { part: [{ id, label, title }],
//                             net: [...] }, buttons on the cards; with 3D: glb: the model (else the board file's
//                             board.glb), later: ['nets']: a board file without nets.json, which can still come; dracoDecoder: { js, wasm } for a Draco-compressed one (three's
//                             draco_wasm_wrapper.js and draco_decoder.wasm)
//                    show   { link }     another part, net or side of the board on show
//                    theme  { theme }    'light', 'dark' or null
//                    above  { id, picture }   the parts of the area asked for, an ImageBitmap, or null: nothing yet; { again: true }: ask once more
//   from the frame   ready               it listens
//                    opened { name, parts, nets, missing }
//                    change { link }     what is on show now, for the page's own address
//                    select { part, pad, net }
//                    follow { id, part?, mpn?, value?, net? }
//                    more   { want: 'nets', link }   somebody wants the X-ray or a net and the nets came `later`: send open again with
//                             the whole board and this link
//                    above  { id, side, rect, width, height }   with `above: true` in open: the page draws the parts as seen from above
//                             (createBoardView's `above`), at every zoom
//                    hand                somebody pressed something in here (at most once a second)
//                    free                after that press nothing in here waits for typing: the page may take the focus (it may come
//                             more than once for one press)
//                    error  { message }
import { runFrame } from './frame-run.js';

runFrame();
