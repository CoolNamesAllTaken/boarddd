# `boarddd/boardview`: the board viewer

One board in a page: its two faces as they come back from the fab, an X-ray of every copper layer, its parts and nets.
Press a part, a pad or a trace on the board, or find it in the list beside it: the other follows. No framework, no build
step. It fetches nothing and stores nothing: the page hands in the data and keeps a link if it wants one.

```js
import { createBoardView, parseBoardState, readBoardZip } from 'boarddd/boardview';

const data = await readBoardZip(bytes);                    // or boardData({...}), or boardFromGerbers(files)
const view = createBoardView(host, { data, state: parseBoardState(new URLSearchParams(location.hash.slice(1))) });
view.on('change', ({ link }) => history.replaceState(null, '', `#${new URLSearchParams(link)}`));
view.select({ part: 'U1', pad: 33 });                      // or { net: 'GND' }, or null
```

`examples/boardview.html` is that page, on KiCad's RoyalBlue54L-Feather. `host` needs a height.

## What it does

| | mouse, finger | key |
|---|---|---|
| choose a part, its pad and net, a trace's net | press it on the board or in the list | |
| the next of the same parts | press the row again | `N` `P` |
| find a part (reference, value, number) or a net | the box over the list | `/`, `Enter` |
| top, bottom (turned over) | Top, Bottom | `T` `B` |
| the real board, all copper layers | Real, X-ray | `X` |
| the real board with its parts or without, and with its solder paste, when the page draws the parts (`above`) | Parts, Paste | |
| layers, pin 1 marks, names on or off | ▤ | `L` |
| measure between two points | ruler | `M` |
| move, zoom | drag, wheel, two fingers | arrows, `+` `-` |
| the whole board, the chosen part | the corners, the target on the card | `0` `Z` |
| let go | ✕ | `Esc` |
| flat, in space (with the 3D half) | 2D, 3D | `2` `3` |
| turn the board in 3D | drag, two fingers, the cube | arrows |
| take the layers apart (3D, X-ray) | ▤, Apart | |

- A net lights up over the dimmed board: bright on the layers in view, fainter on the others.
- Parts of the same kind (number or value, and package) are lit up with the chosen one.
- Pin 1 is marked where it matters: more than two pads, or two that may differ. A two-pad part has no mark only when its
  reference says it goes either way (R, C, L, Y, SW, ...) and its value, number, package and description name nothing with a
  direction (tantalum, CP_..., LED, ...). A capacitor needs a word for ceramic or film, or a chip size, to go unmarked; one with nothing but
  a value has no mark, and its card says where pin 1 is. A part's own `polar` overrides that. `pin1` absent: pad 1 (or A1). `pin1: null`: not known, and no mark.
- Under 640 px of its own width (not the window's) the list goes below the board.
- One board at a time: on a panel's files, copies that share their references are one part.
- What the files don't have is said ("No net names in the files"), never made up.
- Without WebGL the real faces can't be drawn; the X-ray needs only a 2D canvas and takes over.

## The data

All in board mm, y up, seen from the top; the bottom is not mirrored.

| | |
|---|---|
| `boardData({ name, colors, outline, holes, top, bottom, copper, parts, ... })` | from pieces. `top`, `bottom`: faces as below. `copper`: `boarddd/copper@1` ([copper.md](copper.md)). `parts`: `{ ref, value, mpn, description, note, package, side, x, y, rotation, fitted, pin1, polar, height_mm, box }`, or a board@1's `components`. `box` is `[x0, y0, x1, y1]` about the part's origin, unturned, as one looks at the part (a bottom part from below); without it, the box round its pads. `note`: a word beside the part in the list ("by hand") |
| `readBoardZip(bytes)` | from the zip a server writes: `board.json` (`name`, `outline`, `holes`, `thickness_mm`, `colors`, `missing`: why a file isn't there, by its name), `top\|bottom/{copper,mask,silk,paste}.gbr`, `nets.json` (copper@1), `parts.json`. Other files are left alone |
| `models` in `boardData()`, or `board.glb` in the zip | the design tool's 3D model, for the 3D view |
| `boardFromGerbers([{ name, text }], { parts, colors, size })` | from fab files. Names of nets and parts come from the Gerbers' X2 attributes |
| `boardModel(data)` | the index the viewer works on: `part`, `pads`, `net`, `goesTo(net)`, `same(ref)`, `copperAt`, `partAt`, `search` |

A drawing sheet plotted on the outline layer is not taken for the board: the job file's size decides, or `size`, or else the
smallest outline that holds the holes and pads. For a panel with nothing on its rails, give the size.

## The picture of a face, for other pages

`facePicture()` is the one piece that draws a side of a board, for a page that wants it under a part, on a 3D sheet or in
print; the viewer uses it too.

```js
const canvas = await facePicture(renderer, face, { bounds, show: ['copper', 'holes', 'mask'], palette: { mask: 'black' } });
```

`renderer` is a `GerberRenderer`, a promise of one, or a function that returns either. `face` is `{ side, outline: { board,
cutouts }, holes: [{ x, y, d, plated, filled, x2?, y2? }], layers: { copper, mask, silk, paste } }` with Gerber text.
`show` takes from `FACE_LAYERS`; `FACE_AT_FIRST` is everything but the paste. The canvas is at most `maxPx` (1600) at up to
`pxPerMm` (100), or exactly `width` × `height`. The bottom is drawn as seen from the top: whoever shows it turns it over.
`faceContent(renderer, face, { show, palette })` is the same picture as content for a `boarddd/view2d` stage, drawn again
at every zoom.

## The parts on the real board

The viewer has no pictures of parts. A page that has their models hands in `above`, and the bar gets a switch **Parts**:

```js
const view = createBoardView(host, { data, above: async ({ side, rect, width, height }) => canvas });   // or null: nothing yet
view.again();                                                                                            // now there is, or more
```

The board never waits for them: `ready()` is without the parts, and what was drawn last stands, stretched, until the sharper one is there. An
ImageBitmap handed in is the viewer's: it closes it. After null, or a fault, nothing is asked before `again()`.

`rect` is the area in board mm, `width` × `height` the pixels wanted: it is asked at every zoom, so the parts are as sharp as the board. The
picture is clear where no part is and lies as the faces do: the bottom as seen from the top, the viewer turns it over. It stands over
the print and under the marks and nets. Without its parts the link has `off=parts`.

Beside it is a switch **Paste**: what the stencil lets through, under the parts. It is there by itself while the parts are off, so that a bare board
shows at once which pads get paste and which don't (test points, the panes between the windows of a thermal pad); once somebody presses the switch
that counts: `with=paste` or `off=paste` in the link. A side whose files have no paste layer says so, and so does one whose stencil has no opening:
a board without its paste would look like one on which nothing is printed.

## In 3D: `boarddd/boardview3d`

The 3D half is a module of its own, because it needs three.js; without it the viewer has no 3D switch.

```js
const view = createBoardView(host, {
  data,
  solid: async (...args) => (await import('boarddd/boardview3d')).createSolidView(...args),   // loaded when 3D is opened
  models: async () => ({ glb: await (await fetch(url)).arrayBuffer() }),                      // default: data.models
});
```

- The board is a solid with its real faces (the same `facePicture()`), its holes open. Parts are matched to the model's bodies
  by name, else by place (`boarddd/models`); `view.solid.report()` says how many. The model's own board is not shown.
- A part without a body gets a plain gray block, as large as its box and as high as its `height_mm`, and its card says "size only,
  not a model": it never looks like a real part. So does a body whose node in the model says `extras: { size_only: true }`: a box
  a server put in for want of a shape. Without a height there is none: the chosen part is marked on the board itself.
- A body over more than half of the board (a shield, a lid) would hide everything: it has a switch of its own, off at first,
  and is seen through when it is chosen.
- A press on a body chooses the part, one on a face the pad, trace or area there. A net glows on every layer in the X-ray;
  its parts stay solid, the others turn to glass.
- In the X-ray every layer is a sheet; `apart` (0 to 1) takes them apart, with the vias between them. A press goes through to
  the first trace or pad on the line of sight.
- A model is read alone: one that names buffers or pictures elsewhere is refused, nothing is fetched for it.
- A Draco-compressed model needs three's decoder: `{ glb, dracoLoader }`.

For a page that shows one part in three.js: `createFaceSheet(under, { picture })` lays the board's real face under it, in the
part's own frame. `under` is `{ at: [a, b, c, d, e, f], window: [x0, y0, x1, y1] }` (board to part: x = aX + bY + c, y = dX + eY +
f); `picture(bounds, show, under)` returns the canvas, usually `facePicture()`'s.

## A link

`view.link()` and the `change` event give what is on show as short strings; only what differs from a freshly opened board.

`part` `pad` `net` · `side=bottom` (without it: the side the part is on, else the top) · `look=xray` · `on=F.Cu,In1.Cu` (X-ray layers) · `off=mask,silk` `with=paste,names`
(switches) · `z=cx,cy,w` (the area on show) · `list=nets` · `dim=3d` `apart=0.5`

`parseBoardState(params)` reads them back and leaves out what it can't read. A part, pad or net that the board doesn't have
is said over the board. Which design it is stays the page's business.

## In a closed frame

For a page that must not trust what draws customer files: a frame with `sandbox="allow-scripts"` has no origin, no storage and,
by its policy, no network. The page fetches the board and the renderer's wasm and hands both in.

```sh
node scripts/build-boardview-frame.mjs --out boardview-frame.html      # one file; .js: the script alone; --3d: with 3D
```

Policy: `default-src 'none'; script-src 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'unsafe-inline'; img-src blob: data:`,
and `worker-src blob:` for a Draco-compressed model. Messages, all `{ boardview: 1, type, ... }`:

| to the frame | |
|---|---|
| `open` | `wasm`, `board` (ArrayBuffers: `wasm_gerber_processor_bg.wasm`, the zip); `link`, `theme`, `list`, `links: { part: [{ id, label }], net: [...] }`, `later: ['nets']`; with 3D `glb` (else the zip's `board.glb`) and `dracoDecoder: { js, wasm }` for a compressed one |
| `show` | `link` |
| `theme` | `light`, `dark` or null |
| `above` | `id`, `picture` (an ImageBitmap, or null: nothing yet); or `again: true`: there is another picture now |

| from the frame | |
|---|---|
| `ready` | it listens: send `open` |
| `opened` | `name`, `parts`, `nets`, `missing` |
| `change` | `link` |
| `select` | `part`, `pad`, `net` |
| `follow` | a button of `links` was pressed: `id`, and `part`, `mpn`, `value` or `net` |
| `more` | `want: 'nets'`, `link`: see below |
| `hand` | somebody pressed something in the frame; at most once a second, never for a key |
| `free` | after that press (a right click too) nothing in the frame waits for typing: the page may take the focus back; may come more than once for one press |
| `above` | with `above: true` in `open`: `id`, `side`, `rect`, `width`, `height`: draw the parts there and answer. Without an answer in 20 s there are none, and it is said |
| `error` | `message` |

**Nets without names.** Gerbers without X2 attributes name no nets; `boarddd.connectivity` traces them from the copper as N1, N2 …
A server says so in `nets.json`: `meta: { names: 'x2' | 'mixed' | 'geometry' }` (its summary's word). The list of nets and a search
that finds nothing then say that the files name none, or not all: nobody shall look for a name that can't be there. Without the word
nothing is said, and the viewer never guesses by the name (a designer may call a net N1).

**The nets later.** `nets.json` and the inner layers are most of a board file. A page can hand in the file without them and
`later: ['nets']` (in the frame's `open`, or as an option of `createBoardView`): the faces, parts and pin 1 are there, X-ray and the list
of nets stay pressable. When somebody presses one, or a link asks for a net, `more` comes with the link of what was wanted: open the
whole file with that link.

## Looks

Colors are CSS variables on `.bdv` (`--bdv-bg`, `--bdv-card`, `--bdv-fg`, `--bdv-muted`, `--bdv-line`, `--bdv-accent`,
`--bdv-mark`, `--bdv-pin`, ...); light at first, dark by the system or `data-theme="dark"` on the viewer or above it.
Pin 1's dots in 3D have `--bdv-pin` as well, written as `#rrggbb`, `rgb(0, 128, 96)`, `hsl()` or a name (another form leaves
them the default color); a page that changes it later calls `view.setTheme()`.
`links: (item) => [{ label, href }]` puts links on a part's or a net's card, `facts: (item) => [{ label, text }]` lines;
`view.refresh()` asks both again. Under a policy without inline styles:
`injectCss: false`, with `BOARD_VIEW_CSS` and view2d's `STAGE_CSS` in the page's stylesheet.
