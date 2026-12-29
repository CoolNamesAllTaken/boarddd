# The `[step]` extra: boarddd's OpenCascade STEP engine

```bash
pip install "boarddd[step] @ git+https://github.com/CoolNamesAllTaken/boarddd@vX.Y.Z#subdirectory=python"
```

`boarddd.step` has two halves and something between them:

| | modules | needs |
|---|---|---|
| text | `text` (assembly tree, refdes, placements, extents), `slim` (a STEP without the board dressing), `modelfile` (sniffing), `registration` (STEP frame ⇄ placements) | stdlib |
| numpy | `index` (where every entity is, a product cut out), `slimfile` (a STEP file made small) | numpy |
| engine | `occ`, `split`, `measure`, `fingerprint`, `work`, `cache`, `hlr`, `cli`, `glb`, `slimcheck` | the `[step]` extra: cadquery-ocp, numpy, shapely (DracoPy for `glb`) |

Importing an engine module without the extra raises an `ImportError` that names it:
`boarddd.step.split needs the [step] extra (OCP, numpy, shapely not installed): pip install 'boarddd[step]'`.
The text half never needs it.

## What it does

```python
from boarddd.step.split import split

assembly = split("board.step", pos="board-pos.csv")   # pos: any pick-and-place file boarddd.io.pos reads
assembly.board.thickness, assembly.seat_z               # 1.51, 0.085 for a KiCad 1.6 mm board
for ref, c in assembly.components.items():
    c.side, c.transform, c.offset                       # component frame -> board, the model's own offset
    c.measurements.size, c.measurements.own_height, c.measurements.face_types   # exact B-rep numbers
    c.fingerprint.frame_key                             # which model version this is
    c.step_bytes(), c.glb_bytes()                       # the model alone, component frame (GLB: metres, Y up)
```

```bash
python -m boarddd.step.cli split board.step --pos pos.csv --out parts/    # per-ref .step/.glb + measurements.json
```

- **`split`** reads a board STEP (KiCad, Altium and other exporters' trees) into its board body and components.
  A board is read from its text when it can be (`index`: a numpy byte-offset index, each distinct product cut
  out into a STEP of its own), so the tracks and zones of a big export are never handed to OpenCascade and a
  model seen on an earlier board comes from the cache. With a pick-and-place file, each component frame is
  its footprint anchor and rotation and the model's own offset is recovered; the fit is
  `boarddd.step.registration` (the same fit the 3D view's alignment uses), with a 0.01 mm outlier floor
  because a STEP and a pos file from one export agree to the micron.
- **`measure`**: bounding box, height above the board and above the seat, volume, area, centroid, inertia,
  face types, from the exact B-rep.
- **`fingerprint`**: `shape_key` (what the solid is), `frame_key` (where it sits in its footprint),
  `brep_key` (every face) and `color_key`; `same(a, b)` compares with tolerances.
- **`hlr`**: four-view SVG line drawings and overlay diffs of two models (OCCT hidden-line removal); CSS
  variables `--boarddd-step-*` theme them.
- **`glb`**: the whole board as one compact GLB per level of detail, for viewers that should not read the STEP
  (`python -m boarddd.step.glb board.step --out dir/` writes `coarse.glb`, `full.glb`, `summary.json`). Each
  distinct product is cut out of the text and tessellated once (`LODS`: coarse 0.2 mm / 1.0 rad, full 0.02 mm /
  0.5 rad); its mesh is shared by every instance; faces of one colour are one primitive; one node per top-level
  instance, named as the STEP names it (KiCad: the designator), its placement as the matrix. Under a root node
  that turns mm Z-up into glTF's metres Y-up, everything is in the STEP's frame. Draco
  (`KHR_draco_mesh_compression`, 14-bit positions, 10-bit normals; `--compression quantize` for
  `KHR_mesh_quantization` and no decoder). Levels share nodes, meshes and primitives, so a viewer swaps geometry
  (`boarddd/models` `loadBoardGLB` / `upgradeBoardGLB`). Material `extras.step_color` is the STEP's colour, so
  the viewer colours parts as from the STEP. With `cache=`, tessellations are kept per product
  (`VERSION` and the levels are in the key). A KiCad export of 33 MB (289 instances, 65 products) is about
  1 MB (full) in 40 s, 0.75 GB.
- **`work`**: models are worked out in a process pool (`BOARDDD_STEP_WORKERS`, default 3). Applications add
  per-model work with `work.register_hook(name, function)`: the result is in `model.extras[name]` and in the
  cache.
- **`cache`**: a content-addressed, write-once model cache (`BOARDDD_STEP_CACHE`, or `cache=`), safe for
  concurrent writers.

Settings (environment): `BOARDDD_STEP_WORKERS`, `BOARDDD_STEP_CACHE`, `BOARDDD_STEP_MAX_MB` (2048),
`BOARDDD_STEP_MAX_ENTITIES` (40 million), `BOARDDD_STEP_MAX_OCCT_MB` (400), `BOARDDD_GL_LIBDIR`. magpie's
`MAGPIE_*` names are still read. The cache keeps magpie's entry layout under a version of its own
(`boarddd-step-cache/1`), so a magpie cache is not reused.

## A big STEP file made small

```bash
python -m boarddd.step.slimfile board.step board.step.gz      # or .stpz, or plain .step; reads all of them too
python -m boarddd.step.slimcheck board.step board.step.gz     # OpenCascade's word that every part is the same
```

```python
from boarddd.step.slimfile import NotSlimmed, run, slim_file

report = slim_file("board.step", "board.step.gz")              # in this process
try:
    report = run("upload.step", "upload.step.gz", memory_mb=2048, seconds=300, unpacked_mb=400)  # in its own, limited
except NotSlimmed as why:                                        # TooBig is one: keep the original, nothing was written
    ...
report.before, report.after, report.target_bytes, report.parts, report.models, report.films, report.heaviest
```

What makes an exported board big is hardly ever the shape of its parts:

- **the board's own films**, each a body: pads, silkscreen, solder mask, tracks, zones, vias (KiCad: `<board>_pad`
  and so on, unnamed instances beside `<board>_PCB`; a `gap_pad` in some other assembly is a part). They go. The board body (`<board>_PCB`: outline, holes, thickness) is under one percent of the
  file and stays as it is, so the board's plane, outline and offset are found as before;
- **the same point, direction, axis, plane or colour written again at every use.** It is stored once and referred to.

Every part keeps its faces, edges, solids, numbers, name, designator, place and colours: no face is simplified, no
number rounded. KiCad's demo boards, exported with KiCad 10 and its stock models:

| export | STEP | gzipped | slimmed | gzipped |
|---|---|---|---|---|
| CM5 MINIMA with pads, silkscreen, mask, all copper | 58.9 MB | 10.2 MB | 0.8 MB | 0.16 MB |
| royalblue54L_feather, the same | 46.6 MB | 8.1 MB | 2.1 MB | 0.42 MB |
| pic_programmer with pads, silkscreen, mask | 11.0 MB | 2.0 MB | 2.0 MB | 0.41 MB |
| royalblue54L_feather, parts and board only | 4.7 MB | 0.9 MB | 2.8 MB | 0.56 MB |

(4, 7, 54 and 47 parts: the first two boards name some models KiCad's STEP library doesn't have.) Boards of 300 parts
and 60 MB come to about 19 MB, 3.5 to 4 MB gzipped, in 10 to 25 seconds and 0.3 GB; 350 MB took two minutes and 1.4 GB
(a busy machine).

What it won't do unasked: a module whose model is itself an exported board has films of its own. They belong to the part,
and stay; `inside=("silkscreen", "soldermask")` (`--inside`) takes them out where one module is most of the file. For a
file that is one part's model and not a board, say `films=()` (`--films ''`): it may be such a module itself. In a
file that measures in more than one unit of length or angle only colours are stored once (`report.mixed_units`): the
same text is not the same circle there. A file it does not fully understand (two DATA sections, an ANCHOR section, an
entity defined twice, text that is not one entity after the other) raises `NotSlimmed`; the result is read again and
compared before it is handed over. `run` works in a folder `.slim-*` beside the target and removes it, also when it
stops the child at a limit.

`slimcheck` has OpenCascade read both files whole, compares every instance, model, face, colour and triangle, and passes
them only when every face in the text has been read and compared. The board's own films may be gone; one gone from inside
a part is missing, unless `inside` (`--inside`) says so here too. A board with its copper in it takes minutes.

A model's text `identity` changes with it (the geometry's fingerprints don't), so a slimmed board meets the `cache` as new
once. `step.slim` stays what it was: films out of a text in memory, entity numbers kept, for the browser's kernel.

## libGL

The cadquery-ocp wheel links `libGL.so.1` although nothing is drawn. Install it (`apt-get install -y
--no-install-recommends libgl1`, as CI does), or without root run `python -m boarddd.step.occ fetch-gl`: it
unpacks Debian's three libglvnd libraries (about 170 KB) into `<venv>/lib/boarddd-gl`, and `occ.load()`
preloads them. `python -m boarddd.step.occ check` says whether OCP loads.

## Licences

boarddd is MIT. **OpenCascade (OCCT) is LGPL-2.1** (with the OCCT exception) and reaches boarddd only as the
`cadquery-ocp` wheel that `pip install boarddd[step]` fetches from PyPI: it is never vendored, copied into
`python/src`, or statically linked, and the default install does not include it. Applications that ship it
(a Docker image) take on the LGPL's terms for that wheel, as they would without boarddd: keep it replaceable
and point to its source. numpy and shapely are BSD. The browser path uses occt-import-js (LGPL-2.1, also
external, see the README).

kipr keeps cascadio for its GLB export for now (plan decision D8); magpie keeps its own
application logic and will use this engine (phase G2).

## Where it came from

Copied from magpie (internal `claud/magpie` `3a0374d3`, its `step` package):
`occ`, `split`, `work`, `cache`, `measure`, `fingerprint`, `cli` (its `split` command), `steptext` → `index`,
`render` → `hlr`. Changes: magpie's own pos-file reader and fit (`split_pos`) are replaced by `boarddd.io.pos`
and `boarddd.step.registration` (one fit, with an `outlier_floor_mm` option); magpie's built-in per-model extras
became hooks; settings renamed. Each module's docstring names its source.

## Tests

`python/tests/step/test_step_*.py` skip without the extra; CI's `step` job installs it (pip cache) and sets
`BOARDDD_REQUIRE_STEP=1`, so a missing extra fails instead of skipping. Fixtures (all public):

- `python/tests/step/fixtures_occ/tiny.step` + `tiny-pos.csv`: magpie's synthetic board of KiCad stock
  footprints and models (`make_board.py`): repeated instances, a bottom-side part, a QFN with two
  exposed-pad versions, a model offset, a domed LED;
- `fixtures_occ/tiny-films.step.gz`: the same board with tracks, vias and a zone, exported with every film KiCad can
  write, for `slimfile` and `slimcheck`;
- `fixtures_occ/library/`: three KiCad stock models (R_0402, C_0603, L_0603: identical solids, different
  colours);
- `fixtures/generated/step/royalblue54L_feather.step.gz`: KiCad's royalblue54L_feather demo exported with
  its stock models (`fixtures/generated/step/make.sh`): 47 components, 17 distinct models, checked against
  the board model (`board.json`: every component's side, position and rotation) and against boarddd's
  browser path on the same file (`js_step_dump.mjs`: occt-import-js + `src/models` matching finds the same
  47 designators, the same board surfaces, and component boxes within 0.05 mm);
- `fixtures/generated/step/royalblue54L_feather-excerpt.step`: the same export with the shells emptied, for
  the geometry-free path.
