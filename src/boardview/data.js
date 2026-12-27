// boarddd/boardview: what the viewer is handed, in one shape, whoever has it: the pieces themselves, the zip a server
// writes, or a set of fab files. Bytes and objects in, no fetch. Everything is optional but a shape or some copper; what
// the files don't have is said (`missing`), never made up.
import { copperFromGerbers } from '../copper/gerber.js';
import { parseExcellon } from '../gerber/drills.js';
import { groupBoardLayers, profileOnly } from '../gerber/layers.js';
import { boardOutline } from '../gerber/outline.js';
import { createZipBytesJobTree } from '../gerber/odb-zip.js';

const SIDES = ['top', 'bottom'];
const PAINTED = ['copper', 'mask', 'silk', 'paste'];
const NET_NAMES = ['x2', 'mixed', 'geometry']; // boarddd.connectivity's words: all named by the files, some, none
const MISSING = { copper: 'No copper in the files', mask: 'No soldermask in the files', silk: 'No silkscreen in the files', paste: 'No solder paste layer in the files' };

const point = (p) => (Array.isArray(p) && p.length >= 2 && p.every(Number.isFinite) ? [p[0], p[1]] : null);
const text = (v) => (v == null ? '' : String(v));

function boxOf(points) {
  let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity;
  for (const [x, y] of points) {
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  return x1 >= x0 ? { minX: x0, maxX: x1, minY: y0, maxY: y1 } : null;
}

/**
 * A part's own box ([x0, y0, x1, y1] as one looks at the part, unturned, about its origin) as its four corners on the board, seen from the
 * top: a part on the bottom is turned over (y the other way) before it is turned.
 */
export function partCorners(part) {
  const box = part.box;
  if (!box) return null;
  const a = ((part.rotation || 0) * Math.PI) / 180;
  const [c, s] = [Math.cos(a), Math.sin(a)];
  const over = part.side === 'bottom' ? -1 : 1;
  return [[box[0], over * box[1]], [box[2], over * box[1]], [box[2], over * box[3]], [box[0], over * box[3]]].map(([x, y]) => [part.x + x * c - y * s, part.y + x * s + y * c]);
}

function onePart(p) {
  const box = Array.isArray(p.box) && p.box.length === 4 && p.box.every(Number.isFinite) ? p.box : null;
  return {
    ref: text(p.ref),
    value: text(p.value),
    mpn: Array.isArray(p.mpn) ? text(p.mpn[0]?.mpn ?? p.mpn[0]) : text(p.mpn),
    description: text(p.description),
    note: text(p.note),
    package: text(p.package ?? p.footprint).replace(/^.*:/, ''),
    side: p.side === 'bottom' ? 'bottom' : 'top',
    x: Number.isFinite(p.x) ? p.x : null,
    y: Number.isFinite(p.y) ? p.y : null,
    rotation: Number.isFinite(p.rotation) ? p.rotation : null,
    fitted: p.fitted ?? p.populate ?? true,
    pin1: p.pin1 === undefined ? undefined : point(p.pin1),
    polar: typeof p.polar === 'boolean' ? p.polar : null,
    height_mm: Number.isFinite(p.height_mm) ? p.height_mm : null,
    box: box && Number.isFinite(p.x) && Number.isFinite(p.y) ? box : null,
    pads: p.pads && typeof p.pads === 'object' ? p.pads : null,
  };
}

/**
 * The viewer's data from its pieces:
 *   name, revision, thickness_mm, colors { mask, silkscreen, finish }
 *   outline  { board, cutouts } (board mm, y up), else a face's
 *   holes    [{ x, y, d, plated, filled, x2?, y2? }], else a face's
 *   top, bottom  a face as facePicture() takes it
 *   copper   boarddd/copper@1 (nets, tracks, pads): without it there are no nets and no X-ray
 *   parts    [{ ref, value, mpn, description, note (a word beside it in the list, 'by hand'), package, side, x, y, rotation, fitted, pin1, box, pads: { number: net } }], or
 *            board@1 components; without it, one part per reference the pads name
 *   models   for the 3D view: { glb } (bytes of the design tool's model), or a function that returns it
 * Returns { name, revision, thickness_mm, colors, outline, holes, bounds, faces: { top, bottom }, copper, netNames, parts, models, missing };
 * `netNames`: whether the files name the nets, as the copper's `meta.names` says it; null: not said, taken as named.
 */
export function boardData({ name = '', revision = '', thickness_mm = null, colors = {}, outline = null, holes = null, top = null, bottom = null, copper = null, parts = null, models = null, missing = {} } = {}) {
  const given = { top, bottom };
  const shape = [outline, top?.outline, bottom?.outline].find((o) => o?.board?.length >= 3) ?? null;
  const rings = shape && { board: shape.board, cutouts: shape.cutouts ?? [] };
  const drilled = holes ?? top?.holes ?? bottom?.holes ?? [];
  const faces = {};
  const gaps = { ...missing };
  for (const side of SIDES) {
    const layers = given[side]?.layers ?? {};
    faces[side] = {
      side, outline: rings, holes: given[side]?.holes ?? drilled,
      layers: Object.fromEntries(PAINTED.map((key) => [key, layers[key] || null])),
      missing: Object.fromEntries(PAINTED.filter((key) => !layers[key]).map((key) => [key, given[side]?.missing?.[key] || MISSING[key]])),
    };
  }
  if (!copper) gaps.nets = gaps.nets || 'No nets in the files';
  else if (!copper.pads?.some((p) => p.net) && !copper.tracks?.some((t) => t.net)) gaps.nets = gaps.nets || 'No net names in the files';
  let list = parts ? parts.map(onePart).filter((p) => p.ref) : null;
  if (!list?.length) list = partsFromPads(copper);
  if (!list.length) gaps.parts = gaps.parts || 'No parts in the files';
  const bounds = (rings && boxOf(rings.board)) || (copper && copperBox(copper)) || (drilled.length ? boxOf(drilled.map((h) => [h.x, h.y])) : null) || { minX: 0, maxX: 100, minY: 0, maxY: 100 };
  if (!rings) gaps.outline = gaps.outline || 'No board outline in the files';
  return { name: text(name), revision: text(revision), thickness_mm, colors: colors ?? {}, outline: rings, holes: drilled, bounds, faces, copper, netNames: NET_NAMES.includes(copper?.meta?.names) ? copper.meta.names : null, parts: list, models, missing: gaps };
}

function copperBox(copper) {
  const points = [];
  for (const t of copper.tracks ?? []) points.push(t.start, t.end);
  for (const p of copper.pads ?? []) for (const r of p.polygons ?? []) points.push(...r);
  for (const z of copper.zones ?? []) for (const f of z.fill) points.push(...f.outline);
  return boxOf(points);
}

/** Without a parts list: one part for every reference the pads carry (Gerber X2 has them). */
function partsFromPads(copper) {
  const found = new Map();
  for (const pad of copper?.pads ?? []) {
    if (!pad.ref) continue;
    if (!found.has(pad.ref)) found.set(pad.ref, []);
    found.get(pad.ref).push(pad);
  }
  const outer = copper?.layers?.[copper.layers.length - 1];
  return [...found].map(([ref, pads]) => {
    const b = boxOf(pads.flatMap((p) => (p.polygons ?? []).flat().concat([p.at])));
    const x = (b.minX + b.maxX) / 2;
    const y = (b.minY + b.maxY) / 2;
    const low = pads.every((p) => p.layers.length === 1 && p.layers[0] === outer) && copper.layers.length > 1;
    return { ...onePart({ ref, side: low ? 'bottom' : 'top', x, y }), box: [b.minX - x, b.minY - y, b.maxX - x, b.maxY - y] }; // about its middle: the same turned over
  });
}

/**
 * The viewer's data from the zip a server writes: board.json ({ outline, holes, thickness_mm, colors, missing, name? }),
 * top|bottom/{copper,mask,silk,paste}.gbr, nets.json (copper@1), parts.json (a list, or { parts }), board.glb (the 3D model). Files it doesn't know
 * are left alone; one it can't read is an error that names it.
 */
export async function readBoardZip(bytes) {
  const tree = createZipBytesJobTree(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes), { archiveName: 'the board file', root: '' });
  const read = async (path) => (tree.resolve(path) ? tree.readText(path) : null);
  const json = async (path) => {
    const source = await read(path);
    if (source == null) return null;
    try { return JSON.parse(source); } catch (error) { throw new Error(`${path} in the board file can't be read`, { cause: error }); }
  };
  const [board, copper, parts, ...layers] = await Promise.all([
    json('board.json'), json('nets.json'), json('parts.json'),
    ...SIDES.flatMap((side) => PAINTED.map((key) => read(`${side}/${key}.gbr`))),
  ]);
  if (!board) throw new Error('This is not a board file: there is no board.json in it');
  // what is missing is said by the file's name, in the server's words
  const why = (file) => (typeof board.missing?.[file] === 'string' ? board.missing[file].slice(0, 200) : undefined);
  const face = (at) => ({ layers: Object.fromEntries(PAINTED.map((key, i) => [key, layers[at + i]])), missing: Object.fromEntries(PAINTED.map((key) => [key, why(`${SIDES[at / PAINTED.length]}/${key}.gbr`)])) });
  const { missing: _files, ...rest } = board;
  const missing = why('nets.json') ? { nets: why('nets.json') } : {};
  // the design tool's model, if the server put it in: unpacked when the 3D view asks for it
  const models = tree.resolve('board.glb') ? async () => ({ glb: await tree.readBytes('board.glb') }) : null;
  return boardData({ ...rest, missing, copper, models, parts: Array.isArray(parts) ? parts : parts?.parts ?? null, top: face(0), bottom: face(PAINTED.length) });
}

/**
 * The viewer's data from fab files ([{ name, text }]: Gerbers and Excellon drills), for a board nobody has read on a server.
 * Net names, references and pads come from the Gerbers' X2 attributes: without them there is a picture and the copper alone.
 */
export function boardFromGerbers(files, { name = '', colors = {}, parts = null, thickness_mm = null, size = null } = {}) {
  const list = files.map((f) => ({ name: f.name, source: f.text, content: f.text, plated: f.plated }));
  const grouped = groupBoardLayers(list);
  const holes = grouped.drills.flatMap((d) => parseExcellon(d.source, { plated: d.plated ?? !/NPTH/i.test(d.name) }).map((h) => ({
    x: h.x, y: h.y, d: h.diameter, plated: h.plated, filled: false, ...(h.x2 == null ? {} : { x2: h.x2, y2: h.y2 }),
  })));
  const copper = grouped.top.copper || grouped.bottom.copper ? copperFromGerbers(files.map((f) => ({ name: f.name, text: f.text }))) : null;
  const around = copper?.pads.length ? [...holes.map((h) => [h.x, h.y]), ...copper.pads.map((p) => p.at)] : []; // what lies on the board tells it from a drawing sheet
  const shape = grouped.outline && boardOutline(profileOnly(grouped.outline.source), { around, ...(size ? { width: size[0], height: size[1] } : {}) });
  const face = (side) => ({ layers: Object.fromEntries(PAINTED.map((key) => [key, grouped[side][key]?.source ?? null])) });
  return boardData({ name, colors, thickness_mm, outline: shape && { board: shape.outer, cutouts: shape.holes }, holes, top: face('top'), bottom: face('bottom'), copper, parts });
}
