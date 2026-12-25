# boarddd

2D and 3D PCB rendering for the browser, shared by [kipr](https://github.com/CoolNamesAllTaken/kipr) (KiCad
PR review) and internal tools. Framework-free ES modules, no build step, `.d.ts` typings.

- **`boarddd/gerber`**: the 2D Gerber/Excellon renderer (WebGL2 + wasm): realistic board faces, layer
  and drill diffs, layer roles, board outlines, view math, contour tracing.
- **`boarddd/view2d`**: the 2D board stage on `boarddd/gerber`: pan/zoom, synced panes, layer stack,
  compare modes (side by side, diff, onion, swipe), ink diff of SVG sheets, measure, overlays, picking.
- **`boarddd/boardview`**: the board viewer: real faces, an X-ray of the copper, parts and nets chosen on the board or in
  a list, links; also in a closed frame. See [docs/boardview.md](docs/boardview.md).
- **`boarddd/boardview3d`**: its 3D half (three.js): the board with its parts by name, nets on every layer, layers taken
  apart; and the board's real face as a sheet under one part.
- **`boarddd/geom`**: pure geometry, no three.js: coordinate frames, outlines and winding, round
  holes and stadium slots, hole budget, KiCad pad shapes (shape offset, rotation, roundrect, ...).
- **`boarddd/board`**: the board solid from an outline and drills (plated barrels, caps, UVs), face
  textures from Gerbers via `boarddd/gerber`, copper-diff textures.
- **`boarddd/footprint`**: one KiCad footprint on a small board: pads, copper, silk, courtyard; one placed
  component of a board model on a slice of its board (`buildComponent`).
- **`boarddd/models`**: GLB and STEP loading (occt in a Worker), units/up-axis detection, colour
  space, matching meshes to reference designators.
- **`boarddd/scene`**: `createViewer`: renderer, camera, controls, camera-relative lighting, render on
  demand, view cube, view presets, capture; `cameraLighting` for pages with their own three.js scene.
- **`boarddd/model`**: the normalised board model `boarddd/board@1` (`board.json`): typings,
  `validateBoard`, `footprintToBoard`. The schema is `schema/board.schema.json`; see
  [docs/model.md](docs/model.md).
- **`boarddd/impedance`**: closed-form PCB transmission-line impedance (microstrip, solder mask,
  stripline, CPW/CPWG, edge-coupled pairs), width synthesis and validity flags, plus a 2D field solver for
  any cross-section (`solveCrossSection`, also in a Worker); the same code is `boarddd.impedance` in
  Python (the solver needs the `field` extra). `analyzeNet` follows a net or pair over the real copper
  (`boarddd/copper`) and returns its impedance section by section (`boarddd/impedance@1`: structure, references,
  flags, discontinuities, a summary against the class target). Loss and frequency dependence for both tiers
  (`lineLoss`, `sectionLoss`): Djordjevic-Sarkar dielectrics, skin effect with Hammerstad/Huray roughness,
  Kirschning-Jansen dispersion, RLGC(f), dB/mm, Touchstone `.s2p`/`.s4p`, and per-net loss in `analyzeNet`
  (`frequency`). See [docs/impedance.md](docs/impedance.md).
- **`boarddd/copper`**: the copper model `boarddd/copper@1` (`copper.json`: tracks and arcs, vias, zone fills
  with holes, keepouts, pads as copper, net ties, plane coverage, all with nets): `validateCopper`, and
  `copperFromGerbers` for Gerber X2 uploads in the browser. Server side, `boarddd.io.kicad.read_kicad_copper`
  and `boarddd.io.gerber_copper` write it. See [docs/copper.md](docs/copper.md).
- **`boarddd/nets`**: nets by group: net-name patterns (`USB_D*`, `*_{P,N}`, `re:…`) and tracks like a picked one
  (same width on the layer; a pair: same gap), in JS and Python (`boarddd.nets`). The Python readers give net
  classes and impedance targets from KiCad, Eagle, IPC-2581, ODB++ and an impedance file. See [docs/nets.md](docs/nets.md).

The Python package in [`python/`](python/README.md) (same repository, same version tag) holds the
server-side readers and owns the board model. Readers are server-side (Python), renderers are
browser-side (JS); see [CONTRIBUTING.md](CONTRIBUTING.md).

Status: phase 1.

## API

### `boarddd/gerber`

```js
import { createGerberRenderer, groupBoardLayers, renderFaceRaster, renderLayerDiff, parseExcellon } from 'boarddd/gerber';
const renderer = await createGerberRenderer(canvas);   // loads the committed wasm next to the core
```

| | |
|---|---|
| `createGerberRenderer`, `GerberRenderer`, `renderGerberToCanvas`, `renderGerberToPng`, `calculateFitView`, `projectToCanvas`, `unprojectFromCanvas`, `viewExtent` | the upstream core ([wasm-gerber-viewer](https://github.com/dsafdsaf132/wasm-gerber-viewer), vendored) |
| `board.js`: `renderBoard`, `renderFaceRaster`, `faceRasterSize`, `addBoardLayers`, `selectFace` | a realistic face: laminate, copper, mask, finish, silk, see-through holes; an outline with a drawing sheet or a doubled board is drawn as the board alone (`outlineRings`) |
| `diff.js`: `renderLayerDiff`, `analyzeLayerDiff`, `analyzeBoardDiff`, `measureLayers`, `geometryText`, ... | removed red, added green, unchanged dim, in one shared frame |
| `drills.js`: `parseExcellon`, `diffHoles`, `holesToGerber`, `holesToExcellon`, `holeMask`, `cutHoles`, `dropEmptyTools`, `withoutEmptyTools`, ... | holes as data; KiCad's zero-diameter tools dropped before the wasm sees them |
| `layers.js`: `layerRole`, `groupBoardLayers`, `withoutProfile`, `hasGeometry`, `plotsProfile` | which layer a file is; outline strokes plotted on other layers |
| `outline.js`: `boardOutline`, `outlineContours`, `gerberExtents`, `ringsToGerber` | the board shape as polygons (mm) |
| `palette.js`, `view.js`, `contour.js`, `raster.js` | board colours; world ⇄ pixel math and shared frames; raster → outlines; pixel readback |
| `boarddd/gerber/contour-worker.js` | `traceLayer` in a module worker |

The upstream core (`index.js`, `shared.js`) and the Rust crate are vendored from our fork
(CoolNamesAllTaken/wasm-gerber-viewer) into `third_party/wasm-gerber-renderer/` by `scripts/sync-fork.sh`,
MIT © dsafdsaf132 (LICENSE there). The other modules in `src/gerber/` moved here from the fork at `92976b5`
and are boarddd's own. The wasm is built by `scripts/build-wasm.sh` (Rust from the crate's
`rust-toolchain.toml`, wasm-pack 0.14.0) and committed in `third_party/wasm-gerber-renderer/core/wasm/`
with `BUILD.json`; CI checks that its source hash matches the crate and that the crate builds. Consumers
need no Rust. To update: `bash scripts/sync-fork.sh [fork checkout] [ref]`, `bash scripts/build-wasm.sh`,
commit `third_party/` (or run the CI workflow by hand with `commit` on a branch).

### `boarddd/view2d`

```js
import { createStage, createCompare, face, faceBoard, layers, layerStack, image } from 'boarddd/view2d';
const stage = createStage(el, { renderer, bounds });             // world = board mm, y up; flip: true mirrors x
const cmp = createCompare(stage, { base: face(faceBoard(baseFiles, 'top')), head: face(faceBoard(headFiles, 'top')), mode: 'side' });
cmp.setMode('swipe'); cmp.setSwipe(0.3);                          // side, diff, onion, swipe, base, head
const s = formatViewState(cmp.getState());                        // { z, mode, sw, op }: keep it in the URL
```

| | |
|---|---|
| `createStage(el, opts)` | panes sharing one view; wheel / drag / pinch, double-click fits; `setScene`, `setView` / `setRegion` / `zoomTo` / `fit`, `toScreen` / `toWorld`, `setTool('measure')`, `addOverlay`, `on(view / click / move / measure / render / error)`, `ready`, `capture`. `paddingPx` (fit margin in px), `interactive: false` (a picture: no pan / zoom, pointer events go through), `pixelSnap` (tiles at the screen's own resolution on the device pixel grid: crisp at rest), `minRender` (a px/mm floor for tiles: sharper zoom-in, pixel diffs that don't coarsen when zoomed out) |
| `face`, `layers`, `diff`, `image`, `inkdiff`, `draw` | pane content: a realistic face, single-colour layers, the GPU layer diff, an SVG / image over a mm rect, its ink diff, app drawing |
| `layers(list, { outline, substrate, holes, rect })`, `repeat(content, placements, rect)` | a board in an app's own colours (`inverted: true` layers fill to the outline, clipped to it, laminate inside, holes cut through; `rect`: its own area, e.g. a drawing sheet past the board); content drawn once and placed at turned / moved copies (a panel) |
| `createCompare(stage, { base, head, diff?, underlay? })` | compare modes; the diff defaults to the layer diff of layer stacks or the ink diff of images |
| `layerStack`, `faceBoard`, `layerColor`, `sortLayers` | files → paint order, KiCad colours, default visibility; files → a face for `face()` |
| `addOverlay({ space: 'world' \| 'screen', draw })` | app markers: an SVG group in mm moved with the view, or in pane px redrawn per view |
| `createHitIndex`, `segmentShape`, `rectShape`, `circleShape`, `polygonShape` | picking: `index.at(e.x, e.y, 4 * stage.mmPerPx())` in a click handler |
| `formatViewState`, `parseViewState`, `formatRegion`, `sameRegion` | view state as short strings |
| `inkDiff`, `inkMask`, `regions`, ...; `fitBounds`, `zoomAt`, `regionOf`, ... | the pure pieces (pixel diff, view maths) |

Strict CSP (`style-src 'self'`): `createStage(el, { injectCss: false })` and ship `STAGE_CSS` in the
page's stylesheet. `on('busy')` says when a re-render is scheduled or running (a pan that needs none is
not busy); `PaneSpec.className` and `data-side` are hooks for app CSS.

Render on demand: a pan or zoom moves drawn tiles with a CSS transform; content is redrawn only after the
view settles and its resolution is off by more than ~15 % (whole bounds within a pixel budget, plus the
visible area when zoomed further). One frame per renderer at a time (`inTurn`). No fetch, workers or
`import.meta`: inputs are text / images, so a classic-script bundle works from file://. Demo:
`examples/view2d.html`. Ported from kipr (`panzoom.js`, `compare.js`, `inkdiff.js`, `viewstate.js`,
`layout.js`, `board.js`) and gentoo (`guide/stage.js`, `viewer.js`).

### `boarddd/boardview`

```js
import { createBoardView, readBoardZip } from 'boarddd/boardview';

const view = createBoardView(el, { data: await readBoardZip(bytes) });   // or boardFromGerbers(files), boardData({...})
view.select({ part: 'U1', pad: 33 });
```

A whole board to look at: top and bottom, X-ray, parts, nets, search, pin 1, measuring, keys and fingers. It fetches and
stores nothing. `facePicture()` draws one side of a board for any other page. [docs/boardview.md](docs/boardview.md);
example: `examples/boardview.html`.

### `boarddd/geom` (pure, no three.js)

| | |
|---|---|
| `kicadToBoard(x, y)`, `boardToKicad(x, y)` | KiCad mm (y down) ⇄ board frame (y up) |
| `kicadModelMatrix({offset, rotate, scale})` | a footprint `(model ...)` placement as KiCad's 3D viewer does it (column-major 4×4) |
| `slotPoints(x1, y1, x2, y2, r)`, `ringPoints(cx, cy, r)`, `loopAt(ends, r)` | hole outlines: stadium slots (never ellipses), circles |
| `usableHoles(holes, outline, budget = 400)` | which drills can be punched (clear of the edge and cutouts, not filled; largest first past the budget) |
| `fillHoles(holes, upTo)`, `drillSizes(holes)` | filled and capped (VIPPO) holes: every plated round hole up to a drill diameter, vias and pad holes alike (unplated holes and slots stay open); the sizes there are to choose from, with counts |
| `padOutline(pad)`, `padCopperLoops(pad)`, `padDrillSlot(pad)`, `padDrillLoop(pad)`, `padToKicad(pad, p)`, `padCopperSides(pad)`, `padHasCopper(pad)` | KiCad pad semantics: shape offset moves the copper not the hole, rotation, roundrect, chamfers, trapezoid, custom primitives, oval drills along their long axis. Checked against pcbnew. |
| `clearance`, `loopBounds`, `counterClockwise`, `strokeLoops`, `rectOutline`, `outlinesDiffer`, ... | loops |

### `boarddd/board`

```js
import { buildBoard, buildGerberBoard, readFabFiles, paintFaces, paintCopperDiff } from 'boarddd/board';

// a bare board from an outline and drills (board mm, y up): body (top/bottom/walls) + plated barrels
const board = buildBoard({ outline: { board: [[0, 0], [50, 0], [50, 30], [0, 30]] },
                           holes: [{ x: 10, y: 10, diameter: 1, plated: true }, { x: 20, y: 10, x2: 23, y2: 10, diameter: 1 }] });
scene.add(board.group);

// a board painted from its Gerbers + Excellon files. gerber = null: boarddd/gerber (or inject another
// implementation); renderer = null: one shared renderer (defaultRenderer()), or pass your own GerberRenderer
const head = await buildGerberBoard(null, null, files /* [{name, text}] */, { thickness: 1.6 });

// copper diff against another revision, in the same frame (same UVs): swap it onto the faces
const diff = await paintCopperDiff(null, null, { base: readFabFiles(null, baseFiles), head: head.fab }, head.painted);
head.setFaces({ top: diff.top, bottom: diff.bottom });
```

The solid spans z = 0 (bottom face) to z = thickness (top face). Meshes carry `userData.group`
(`board`, `barrels`) for visibility toggles. `dispose()` frees what boarddd created.

```js
// filled and capped vias: plated round holes up to 0.3 mm drill are not drilled, and the faces are painted
// without them, so the pad copper (under the mask, or finished in a mask opening) covers both ends
const vippo = await buildGerberBoard(null, null, files, { thickness: 1.6, fillUpTo: 0.3 });   // or fillFab(fab, 0.3)

// solder paste as solids: each face's paste Gerber traced from a raster in the faces' frame and extruded
// 0.12 mm (PASTE_THICKNESS) off it; meshes in group 'paste'
const paste = await buildPaste(null, null, head.fab, head.painted, { thickness: 1.6 });
head.group.add(paste.group);
```

### `boarddd/footprint`

```js
import { parseKicadFootprint, buildFootprint } from 'boarddd/footprint';
const fp = parseKicadFootprint(await (await fetch('USB_C_Receptacle.kicad_mod')).text());
const built = buildFootprint(fp, { thickness: 1.6, margin: 1 });   // board = courtyard + 1 mm (or Edge.Cuts)
scene.add(built.group);                     // userData.group: board, copper, barrels, paste, silk, fab, courtyard
const m = new THREE.Matrix4().fromArray(built.modelMatrix(fp.models[0]));   // where its STEP goes
```

`faces: {top, bottom}` paints the board faces with pictures over `uvBounds` (e.g. kipr's per-layer
renders composited), and `decals: {silk, fab, courtyard}` (each `{top, bottom}` pictures over the same
bounds) adds them as transparent sheets in those groups: the way to show text, which the graphics
sheets leave out. `paste: true` adds each pad's paste layers as 0.12 mm deposits on the copper (group
`paste`; paste margins are not applied), and `fillUpTo: mm` fills and caps plated round pad holes up to
that drill (e.g. thermal vias in an exposed pad: no hole, no barrel).

The standard way to draw a part on its pads: `buildComponent(board, ref)` takes a board model (`board.json`)
and a component's reference and builds its footprint on a slice of the board, in the footprint's frame:

```js
import { buildComponent } from 'boarddd/footprint';
const built = buildComponent(board, 'K1', { boardOpacity: 0.5 });  // thickness from board.stackup
scene.add(built.group);                     // part's own face on top (z = thickness), footprint origin at (0, 0)
built.group.matrix.fromArray(built.matrix); // or: where it sits in the board frame (bottom parts turned over)
```

Every pad is drawn on each copper face it is on (`F.Cu`, `B.Cu`, `*.Cu`), plated holes get a barrel, and
the board's own drills in the slice (vias, mounting holes; `drills: false` leaves them out) are punched
through it with their pads' holes, slots included. Copper meshes carry `userData.pad` and `userData.side`
(`top`/`bottom`). `boardOpacity` below 1 makes the slice see-through, so far-face pads and barrels show
from any side. `buildFootprint` takes the same `holes` (board frame of the footprint, as `parseExcellon`
gives them) and `boardOpacity`. `componentMatrix(component, thickness)` and `boardToComponent` are the
two frames' maps.

`parseKicadFootprint` reads pads, graphics (flattened to polylines) and models from a `.kicad_mod`
(KiCad 6 to 10, and the old `module` form). Pad objects are also kipr's `geom.json` pads.
Text is not drawn.

### `boarddd/models`

```js
import { loadGLB, loadSTEP, prepareModel } from 'boarddd/models';

// a kicad-cli GLB: oriented (z up, mm), board bodies told apart, components named
const s = prepareModel(await loadGLB('board.glb'), components /* [{ref, x, y, side}], KiCad mm (y down) */,
                       { boardSize: [w, h], boardOrigin: [x0, y0] /* optional */ });
viewer.add(s.root);
s.comps.get('U1');            // {objects, meshes, box, bottom}
s.parts.substrate;            // also mask, copper, silk: hide them under a Gerber-built board
s.report;                     // {method: 'name'|'position'|'mixed', matched, ambiguous, unmatched, up, scale, ...}

// STEP through occt-import-js (LGPL-2.1, not bundled: pass its URLs; it runs in a Worker)
const part = await loadSTEP('part.step', { occt: { js: '.../occt-import-js.js', wasm: '.../occt-import-js.wasm' } });

// a board GLB from `python -m boarddd.step.glb` (no CAD kernel in the browser): a group per
// instance named as the STEP names it, in the STEP frame (mm, z up), like stepToObject(..., {center: false})
const draco = new DRACOLoader().setDecoderPath({ js: '.../draco_wasm_wrapper.js', wasm: '.../draco_decoder.wasm' });
const { object, nodes } = await loadBoardGLB('coarse.glb', { dracoLoader: draco });
await upgradeBoardGLB(object, 'full.glb', { dracoLoader: draco });   // the same meshes, finer
```

- Matching: names first (`R5`, `R5_1`, `R5 (2)`; never `R11` → `R1`), then positions: the export origin
  is fitted (from the named nodes, else a Hough vote), and a node goes to a part only if it is clearly
  nearer that part than any other node and than any other part; mutual-nearest pairs settle the rest.
  A part with `assembly: true` and a `box` claims the solids inside it (a module).
- Panels: the copies of a board export under the same designator. Give each copy its own `ref` and the
  exported one as `name` (`{ref: 'R7·2', name: 'R7', x, y}`): a node named `R7` goes to the nearest copy
  once the origin is fitted.
- Placements already in the model's own frame (y up, e.g. measured by a server from the same STEP):
  `mapNodesToRefs(nodes, comps, { frame: 'board', offset: {x: 0, y: 0}, byName: false, joinExtras: false })`
  skips the flip, the origin fit, name matching and extra-piece joining; module `box` may be 3D
  `[x0, y0, z0, x1, y1, z1]` (nodes carry `cz`).
- Units and up axis are measured (thinnest axis is up; the size that fits `boardSize`, else metres
  below 2 units) unless `units` / `up` are given. The substrate's bottom is seated on z = 0.
- STEP colours are used the way KiCad's viewer uses them (occt returns linear RGB; boarddd re-encodes
  to the file's values), with a polygon offset against coplanar footprint copper.
- Meshes carry `userData.group` (`model`, `board`, `mask`, `copper`, `silk`) and `userData.ref`.
- `readStep(src, { fallback: false })` rejects (`err.workerCrashed`) instead of retrying on the main thread
  when the Worker dies; `stepToObject(data, { center: false })` keeps occt's absolute vertices with each
  group at the origin. STEP materials are shared per colour: clone before changing one mesh's.
- Classic-script bundles: `import.meta.url` is gone, so pass `workerUrl` (e.g. a blob URL of
  `src/models/step_worker.js`) or `occtFactory` to run occt on the main thread.
- Pure helpers (`mapNodesToRefs`, `matchByPosition`, `splitBoardBodies`, `measureBoard`, `detectUp`,
  `detectScale`, `stepColorToLinear`, ...) run under node.

### `boarddd/scene`

```js
import { createViewer } from 'boarddd/scene';
const v = createViewer(el, { controls: 'trackball' /* or 'orbit' */, theme: 'light', onPick: (hit) => {} });
v.add(board.group, s.root);   // board frame, z up
v.setView('top');             // bottom, front (side), back, left, right, iso, isoBottom; fits the content
v.fit();                      // refit from the current direction
v.setTheme('dark');
const png = v.capture({ width: 1200, height: 800, transparent: true });
await v.flyTo(part.box, { minSize: 4 });   // eased camera move to frame a box, same direction
await v.focus('U3');          // orbit around a part (ref, object(s) or box); null: the content's centre
const shot = v.captureObjects([partGroup], { width: 512, height: 512 });   // that part alone, framed
v.on('context', (hit, { clientX, clientY }) => {});   // right click or touch long-press
v.setPanes([[baseGroup], [headGroup]]);   // side by side with ONE camera (null: one view again)
v.requestRender();            // after changing objects yourself
v.dispose();                  // frees GL (content included) and removes the canvas
```

- Renders on demand: no animation loop; frames are drawn while the controls move and then stop.
- Lit from the viewer's side (`lighting: 'camera'`, the default): a headlight just above-left of the
  eye, a hemisphere fill whose sky is the screen's up, and a generated room environment (no network)
  that turns with the camera, under neutral tone mapping. Whatever faces you is lit, the underside and
  the bottom pads included, and metals reflect the same studio from any side. `lighting: 'kicad'` is the
  older rig (world-fixed key and fill, reflections fixed to the board). Light/dark gradient
  backgrounds. Near/far are fitted to the content every frame.
- Own three.js scene: `const l = cameraLighting(renderer, scene)` once, `l.update(camera)` before each
  `renderer.render` (once per camera when several viewports share the scene), `l.dispose()`.
- Orbit around the selected part: `focus(what)` eases `controls.target` to the middle of the part's
  bounding box (every content object with that `userData.ref`) and keeps the camera's direction and
  distance, backing off only when the part would not fit (`frame: true` always frames it, `false` never
  changes the distance). A click on a part with a ref focuses it (`focusOnPick: false` turns that off);
  a click on nothing keeps the centre where it is, so deselecting never moves the view (call
  `focus(null)` to go back to the content's centre). Pan moves the centre as usual; the next selection
  re-targets. Hosts with their own selection (a table row, a search, a link) call `focus(ref)`.
- `flyTo` keeps the view direction unless given one; a press, another flight or
  `prefers-reduced-motion` cuts it short. `captureObjects` hides the rest of the content for one frame
  and puts it and the camera back.
- Context: `onContextPick` / `on('context')` fire on a right click (deferred to the release where the
  system sends `contextmenu` on press, so a right-drag still pans) and on a touch held still for
  550 ms. A right click or a long-press never also fires `onPick`.
- Panes: each listed object shows only in its own pane; the rest shows in all. `fit()` uses a pane's
  aspect and `pick()` reports the pane under the point and only hits what that pane shows.
- The view cube (top right) shows the orientation; click a face to look from it (`on('cube', face => ...)`
  hears which); `cubeAt(clientX, clientY)` says whether a point is on the cube (for hosts with their own
  pointer handling). Bottom is mirrored
  left-right, like KiCad. Importmaps must map `three/addons/` too.

### `boarddd/impedance/ui`

Click a trace, read its impedance: framework-free components on a `boarddd/view2d` stage. Symbols and numbers
on screen; the words are in tooltips.

```js
import { impedancePanel, copperContent } from 'boarddd/impedance/ui';
const stage = createStage(el, { bounds });                              // boarddd/view2d
stage.setScene([{ layers: [{ content: copperContent(copper) }] }]);    // or a Gerber face
const panel = impedancePanel(panelEl, { board, copper, stage });        // board@1 + copper@1
// click a trace: its net and its pair (alt-click: that segment); the panel analyses it in a Worker
panel.on('result', (doc) => doc.summary.z_weighted);                    // the boarddd/impedance@1 document
```

- **Panel:**
  - `⇄ D+ D-   106.8 Ω   ✗ 90 ±10 %   [auto ▾]   F.Cu B.Cu`: the pair, the length-weighted Z (Zdiff for a pair), the
    verdict against the net class target (✓ in, ⚠ near the limit, ✗ out), a structure override that re-runs, and the
    layers.
  - Then Z along the route: hover it, and the stage shows the spot and its section while the cross-section follows.
    `select({ nets, target })` / `setTarget()` hold it to a target other than the net class's (the layer view passes its
    form's); with none, the line is drawn in the accent color, without a band.
  - `IL −1.39 dB  [18 GHz ▾]`: the route's insertion loss at a frequency (5.6 GHz by default, `frequency`), then two
    sparklines over 100 MHz–40 GHz: the route's loss and the hovered section's Z (values in the tooltips; click picks
    that frequency, no re-run).
  - The solved cross-section: εr per dielectric, the copper, the planes, the mask; dimensions on hover.
  - The discontinuities (◎ via, ⇅ reference change, ⊘ plane gap, ⇔ width, ⇹ breakout, ✗ no reference,
    ⚠ plane edge): click one to zoom there.
- **Pieces:** each also works on its own:
  - `copperHitIndex` / `attachPicker` (hover tooltip: net · width · layer);
  - `createHighlight` (the nets over a dimmed board, a section, a marker);
  - `crossSection(el, section, { board })`;
  - `createAnalyzer` (`analyzeNet` in a module Worker, on the main thread from `file://`);
  - `copperContent` (draws a copper@1 document, for boards without Gerbers);
  - `netGroup` (the group box on its own).
- **Group:** `[≋] [USB_D* ] 13 ⇄ [✓] [✕]` at the top of the panel. ≋ selects every track like the picked one (same width
  on the layer; a pair: same gap); typing patterns previews their matches. The matches are chips on the stage and
  in the list; untick one to drop it. ✓ emits `'group'` (`{ source, kind, layer, width, gap, patterns, nets, pairs }`).
- **3D:** `boardPointFromPick(viewer.pick(x, y))` gives the board mm of a pick on the board solid;
  `panel.selectAt(x, y)` selects there.
- **Layer view:** `layerView(el, { board, copper, route: {} })`: one copper layer at a time (the layers above
  ghosted), ▲ ▼ / ↑ ↓ through the stackup with its dielectrics. Click a trace: its segment. Right click or long-press:
  its net on every layer and a form to control it (pair from the names or from the copper, `⇄ pair with…`, structure,
  target, live tier-1 Z and the width for the target; `evaluate` for the app's field-solver figure). ✓ emits
  `'control'` with the draft. Works on plain Gerbers: the nets come from `boarddd.connectivity` (Python, below).
  With `route`, Z along the whole selection's route sits under the board (`routeProfile`): the nets in path order
  through the parts between them (a series resistor, AC caps), vias and parts marked; hovering a selected trace
  draws the cross-section's cut on the board and moves the plot's cursor, hovering the plot puts a dot on the board.
  `examples/layers.html` has CM5 MINIMA from plain Gerbers.
- **Gerber-only uploads:** `copperFromGerbers(files)` (boarddd/copper) gives the copper. `stackupFromJob(gbrjob)`
  (boarddd/model) gives the stackup. Without X2 net attributes, the server finds the nets from the copper:
  `boarddd.connectivity.connect_files(files)` (extra `connect`, shapely; docs/copper.md "Connectivity").
- **Theming:** CSS variables `--bdi-*` on `.bdi-panel` / `.bd2-stage` (light and dark defaults); `IMPEDANCE_UI_CSS`
  for a CSP without inline styles (`injectCss: false`).
- **Example:** `examples/impedance.html` has royalblue54L from its Gerber X2 export (the USB pair) and CM5 MINIMA (the
  100 Ω Ethernet pair).

## Peers

`three` is a peer dependency, imported by the bare specifier `"three"`: map it with an importmap,
or let your bundler resolve it. occt-import-js (for STEP) is passed in by the caller, never imported by
boarddd itself. `boarddd/gerber` loads its wasm from `third_party/wasm-gerber-renderer/core/wasm/`
relative to the module; a bundle that moves the files passes `wasmModuleUrl` (or `wasmModule` +
`wasmInitInput`) to `createGerberRenderer`. Serve `third_party/` alongside `src/`.

```html
<script type="importmap">
{ "imports": { "three": "https://cdn.jsdelivr.net/npm/three@0.185.0/build/three.module.js",
               "three/addons/": "https://cdn.jsdelivr.net/npm/three@0.185.0/examples/jsm/",
               "boarddd/": "https://cdn.jsdelivr.net/gh/CoolNamesAllTaken/boarddd@main/src/" } }
</script>
```

## Using boarddd in your project

Consumers vendor boarddd at a git tag with `scripts/vendor.mjs` (Node ≥ 18, no dependencies; git for
`--ref`). It copies the subpaths you choose, plus whatever they import (`board` brings `geom`,
`gerber` and the vendored gerber core with its committed wasm under `third_party/`), with their
`.d.ts` typings, and by default rewrites the bare `three` / `three/addons/...` imports to relative
paths, so pages work from `file://`, under CSPs that forbid an inline importmap, and offline. It can
fetch three.js and occt-import-js at pinned versions from the npm registry (sha512 checked against
the registry's integrity) and writes `COMMIT` (commit, tag, subpaths, versions, the command) and a
`README.md` into the output.

```sh
node <boarddd>/scripts/vendor.mjs --out <dir> [--ref vX.Y.Z] [--subpaths geom,board,...]
     [--imports relative|bare] [--three <version>|--no-three] [--three-dir <dir>] [--addons a,b]
     [--occt <version>|--no-occt] [--occt-dir <dir>] [--note <file.md>] [--check] [--force]
```

| option | |
|---|---|
| `--out <dir>` | boarddd goes here: `src/<subpath>/`, `third_party/...` if needed, `LICENSE`, `README.md`, `COMMIT`, `VENDORED.json` |
| `--ref <tag\|sha>` | export that commit (`git archive`) of the checkout; without it the working tree is used and must be clean (`--allow-dirty` records `-dirty`) |
| `--source <dir>` | the boarddd checkout (default: the one the script is in) |
| `--subpaths` | exports to take (default all); what they import is added and reported |
| `--imports` | `relative` (default): rewrite to `--three-dir`, which must then hold what boarddd imports (or `--no-three`); `bare`: leave them for an importmap or bundler. `.d.ts` files always keep `'three'` |
| `--three <version\|.tgz>`, `--three-dir` | vendor three.js into `--three-dir` (default `<out>/three`): `three.module.js`, `three.core.js`, `LICENSE`, and in `addons/<dir>/` the addons boarddd imports plus what those import; `--addons exporters/GLTFExporter.js,...` adds more |
| `--occt <version\|.tgz>`, `--occt-dir` | vendor occt-import-js (LGPL-2.1, unmodified `dist/*.js` + `.wasm` + licence) into `--occt-dir` (default `<out>/occt-import-js`); pass those URLs to `loadSTEP` |
| `--note <file>` | Markdown appended to the generated README (how your pages load it) |
| `--check` | write nothing; exit 1 listing missing, changed and stray files (three/occt dirs are checked offline against their manifest and version) |
| `--force` | take over a directory the script didn't write, or discard local edits |

Every directory it writes gets a `VENDORED.json` (file → sha256). Re-running with the same inputs
changes nothing. A run that would overwrite or delete a file the manifest doesn't list, or one edited
since, stops before writing anything; `--force` once adopts an older hand-made vendor directory.
Files dropped from the selection are removed. Exit codes: 0 ok, 1 `--check` found differences, 2 error.

**kipr** (`web/vendor/`, replaces `sync_vendor.bash` + `sync_vendored_renderer.bash`), from the kipr
root with a boarddd clone at `../boarddd` (`git -C ../boarddd fetch --tags`):

```sh
node ../boarddd/scripts/vendor.mjs --ref v0.2.0 --out web/vendor/boarddd \
  --three 0.185.1 --three-dir web/vendor/three \
  --occt 0.0.23 --occt-dir web/vendor/occt-import-js
# CI / before a release: same arguments plus --check (no network needed)
```

`web/vendor/{boarddd,three,occt-import-js}` keep their current layout (three's addons in
`three/addons/<dir>/`), so the symlinks and esbuild bundles stay as they are. The first run needs
`--force` to adopt the directories `sync_vendor.bash` made.

**An app with its own importmap** (it maps three.js itself, so boarddd's imports stay bare), with
boarddd as a submodule at `modules/boarddd` checked out at the tag (or `--source <clone> --ref <sha>`):

```sh
node modules/boarddd/scripts/vendor.mjs \
  --out static/vendor/boarddd \
  --subpaths geom,board,models,scene --imports bare --no-three \
  --note docs/boarddd_vendor_note.md    # how the app's pages load it
```

`board` brings `gerber`, so the vendor dir also has `src/gerber/` and
`third_party/wasm-gerber-renderer/core/` (static URLs such as the contour worker point there).

## Frames

All geometry is in the **board frame**: millimetres, x right, y up (KiCad's y negated; Gerber
coordinates), z up out of the top copper, board bottom face at z = 0 and top face at z = thickness.
`kicadToBoard(x, y)` and `boardToKicad(x, y)` convert points; the viewer uses camera.up = +z.

## Tests

- `npm test`: node tests: `boarddd/gerber` (layer roles, outlines, drills and zero-diameter tools, view
  math, frame backgrounds; ported from the fork), geometry (stadium slots, hole budget, every KiCad pad shape against pcbnew's
  own polygons, kipr's pad-placement golden data), the board solid, the footprint reader/builder;
  `scripts/vendor.mjs` (`test/vendor/`: a temp checkout vendored with relative and with bare imports, imports
  resolving in node with no node_modules, idempotence, `--check`, refusals, sha512 against a local registry);
  `boarddd/view2d` pan/zoom maths, view state, ink diff, hit-testing, layer stack (`test/view2d/`).
- `npm run test:browser`: headless Chromium (SwiftShader WebGL2): slotted holes must show through as
  stadiums in a straight-down render of a footprint and of a Gerber-built board; copper diff colours;
  a blue STEP board reads blue from top and bottom; no frames while idle; view cube clicks; dispose;
  `boarddd/gerber` pixel tests (`gerber-board-diff`, `gerber-drill-empty-tools`, ported from the fork);
  a `vendor.mjs` output loaded with no importmap renders a board and loads the gerber wasm (`test/vendor/`);
  `boarddd/view2d` pixel tests from real screenshots (faces, layer stack, every compare mode on
  pic_programmer base/head and royalblue54L, ink diff of schematic sheets, measure, pick, overlays, view
  state round trip, resharpen / render on demand), the same from an esbuild bundle over file://, and
  `examples/view2d.html`. `V2_SHOTS=dir` saves their screenshots.
  `PW_PORT` changes the server port (several checkouts at once).
- `boarddd/boardview`: the data, the part and net index and links under node (`test/boardview/`); in a browser, on
  royalblue54L_feather: choosing on the board and in the list, nets, X-ray, keys, fingers, a board without names, no WebGL,
  and the built frame under its policy (`PW_SHOTS=dir` saves pictures); the same in 3D (`boardview3d.spec.mjs`). `PW_BROWSER=webkit` runs any browser test there;
  `PW_EXECUTABLE` names the browser.
- `boarddd/model`: `validateBoard` against the shared cases in `fixtures/model/` (pytest runs the same
  file), and the royalblue54L_feather golden `board.json` against boarddd's own `.kicad_mod` parser and
  the drill files.
- `boarddd/impedance`: golden references (Polar, HFSS, Cohn exact, scikit-rf, boarddd's field-solver sweep) and
  JS↔Python parity on `fixtures/impedance/cases.json` and `field-cases.json` (`node fixtures/impedance/make_cases.mjs --check`);
  loss against Polar Si9000e, Pozar, Rogers and scikit-rf with parity on `loss-cases.json` (`make_loss_cases.mjs --check`).
- `boarddd/copper`: `validateCopper` on the shared cases in `fixtures/copper/`, `copperFromGerbers` on the
  royalblue54L_feather and NFC-antenna Gerber exports against the KiCad reader's golden (pytest also checks
  Python = JS on both).
- `boarddd/impedance/ui` (`test/impedance-ui/`): picking, pairs, route slices, the section layout and the gbrjob
  stackup under node; in Chromium on `examples/impedance.html`:
  - a click picks the net and its pair, and the panel's Z matches analyzeNet's;
  - alt-click picks one segment, the profile moves the marker, and a discontinuity zooms;
  - an override re-runs, and the cross-section draws;
  - CM5's 100 Ω pair, the 3D hook, and a `file://` bundle (main thread). `IMP_SHOTS=dir` saves screenshots;
  - ≋ from CM5's Ethernet pair finds the 13 pairs of its 100 Ω class; a dropped chip, patterns as typed.
- `boarddd/nets`: JS↔Python parity on `fixtures/nets/cases.json` (`node fixtures/nets/make_cases.mjs --check`);
  the CAD readers' net classes on `fixtures/cad/` (`python fixtures/cad/make_cad.py --check`).
- Python: `cd python && pip install -e ".[dev]" && pytest` (model, validator, golden board, impedance, copper), `ruff`,
  `python -m boarddd.model --check` (generated schema/typings up to date).
- `npm run typecheck`: the `.d.ts` files, plus `test/types/` (type-level use of `boarddd/gerber` and `boarddd/view2d`).
- Fixtures: `fixtures/` is shared golden data for node, Playwright and pytest (licences in
  `fixtures/LICENSES.md`); `test/fixtures/` holds JS-only inputs (see the READMEs there for sources); `examples/data/` is KiCad demo data
  (KiCad's `demos/royalblue54L_feather`), exported with `scripts/export-demo.sh`.

## Development

```sh
npm install
npm test                      # node --test: test/**/*.test.mjs
npm run test:browser          # playwright, headless Chromium (WebGL2 via SwiftShader)
npm run serve                 # examples at http://127.0.0.1:8417/examples/
npm run check:wasm            # the committed wasm matches third_party/wasm-gerber-renderer/crate
npm run build:wasm            # rebuild it (rustup + wasm-pack, downloaded if missing)
```

## Credits

Ported from gentoo's `viewer3d.js` (PantsForBirds), kipr's `web/project/pcba3d` and
`web/library/js` (CoolNamesAllTaken/kipr). Each module names its sources. `boarddd/gerber` is built
on [wasm-gerber-viewer](https://github.com/dsafdsaf132/wasm-gerber-viewer) by dsafdsaf132 (MIT).
