// boarddd/boardview: what a board answers about its parts and nets: which pads a part has, what a net connects, which
// parts are the same, what lies at a point, what a search finds. Pure; built once per board.
import { inFill, signedArea } from '../copper/geometry.js';
import { copperHitIndex, trackPath } from '../impedance/ui/pick.js';
import { netScore } from '../impedance/ui/netpick.js';
import { partCorners } from './data.js';

const natural = (a, b) => a.localeCompare(b, 'en', { numeric: true });
const prefix = (ref) => /^[^\d]*/.exec(ref)[0];

/** What KiCad writes for characters it keeps out of names. */
const KICAD_ESCAPES = { slash: '/', backslash: '\\', lt: '<', gt: '>', colon: ':', dblquote: '"', quote: "'", bar: '|', space: ' ', brace: '{' };

/**
 * A net's name as a person reads it: no leading slash, a net KiCad named after a pin as "U1 · NTC", an unconnected pin as
 * "U1 · pin 9, not connected". `~{RESET}` keeps its marks (see netParts()).
 */
export function netLabel(name) {
  // searched, not matched: a name from a file may be any length and made to keep a pattern busy
  const label = String(name ?? '').replace(/\{(slash|backslash|lt|gt|colon|dblquote|quote|bar|space|brace)\}/g, (_all, word) => KICAD_ESCAPES[word]);
  if (label.lastIndexOf('/') === 0) return label.slice(1);
  if (!label.endsWith(')')) return label;
  if (label.startsWith('unconnected-(')) {
    const inner = label.slice('unconnected-('.length, -1);
    const ref = inner.indexOf('-');
    const pad = inner.lastIndexOf('-Pad');
    const number = inner.slice(pad + 4);
    return ref >= 0 && pad > ref && !number.includes(')') ? `${inner.slice(0, ref)} · pin ${number}, not connected` : label;
  }
  if (label.startsWith('Net-(')) {
    const inner = label.slice('Net-('.length, -1);
    const pin = inner.lastIndexOf('-');
    const word = inner.slice(pin + 1);
    return pin >= 0 && !word.includes(')') ? `${inner.slice(0, pin)} · ${word.startsWith('Pad') ? word.slice(3) : word}` : label;
  }
  return label;
}

/** A label in pieces, the overlined ones marked: "~{CS}_A" -> [{ text: 'CS', over: true }, { text: '_A', over: false }]. */
export function netParts(label) {
  const out = [];
  let at = 0;
  for (;;) {
    const from = label.indexOf('~{', at);
    const to = from < 0 ? -1 : label.indexOf('}', from);
    if (to < 0) break;
    if (from > at) out.push({ text: label.slice(at, from), over: false });
    out.push({ text: label.slice(from + 2, to), over: true });
    at = to + 1;
  }
  if (at < label.length) out.push({ text: label.slice(at), over: false });
  return out;
}

const unconnected = (name) => /^unconnected-\(/.test(name);
const padArea = (p) => (p.polygons ?? []).reduce((s, ring) => s + Math.abs(signedArea(ring)), 0);
const area2 = (b) => (b.maxX - b.minX) * (b.maxY - b.minY);
const inBounds = (b, x, y, slack = 0) => x >= b.minX - slack && x <= b.maxX + slack && y >= b.minY - slack && y <= b.maxY + slack;

function boundsOf(points) {
  const b = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity };
  for (const [x, y] of points) {
    b.minX = Math.min(b.minX, x); b.maxX = Math.max(b.maxX, x);
    b.minY = Math.min(b.minY, y); b.maxY = Math.max(b.maxY, y);
  }
  return b.maxX >= b.minX ? b : null;
}

/** Whether the point lies in a convex ring. */
function inRing(ring, x, y) {
  let sign = 0;
  for (let i = 0; i < ring.length; i += 1) {
    const [ax, ay] = ring[i];
    const [bx, by] = ring[(i + 1) % ring.length];
    const side = (bx - ax) * (y - ay) - (by - ay) * (x - ax);
    if (Math.abs(side) < 1e-9) continue;
    if (sign && Math.sign(side) !== sign) return false;
    sign = Math.sign(side);
  }
  return true;
}

/** References of two-pad parts that go either way round: resistors, inductors, fuses, crystals, switches, jumpers, test points... */
const EITHER_WAY = /^(R|RN|RT|NTC|PTC|TH|L|FB|FL|F|C|Y|X|XTAL|SW|S|JP|SB|SJ|NT|TP|H|MH|MP|E|AE|ANT)$/i;
/** Words for a part with a plus or a cathode, in its value, number, package or description ("CP_EIA-3216", "LED_0603"). */
const HAS_A_DIRECTION = /\b(diode|led|photodiode|zener|schottky|tvs|rectifier|cp|cpol|tant|tantalum|elec|electrolytic|aluminum|aluminium|polymer|polari[sz]ed|supercap|supercapacitor|edlc|battery|coin cell)\b/i;
/** What says that a capacitor goes either way: its dielectric or a chip size (or KiCad's package names, C_... beside CP_...). */
const CERAMIC = /\b(ceramic|mlcc|x[5678][rstuv]|c0g|cog|np0|npo|y5v|z5u|u2j|film)\b|(^|[^0-9])(008004|01005|0201|0402|0603|0805|1206|1210|1808|1812|1825|2220|2225)([^0-9]|$)/i;
const NO_DIRECTION = /\b(non|not|un) ?polari[sz]ed\b|\bnonpolari[sz]ed\b/i;

/**
 * Whether a part may be put in the wrong way round: more than two pads, or two that may differ. A mark too many costs a look, one
 * too few a board: a two-pad part counts as going either way only when its reference says what it is, and no word speaks against it.
 * A part's own `polar` comes first. null: nothing to tell by (a capacitor with no more than its value).
 */
function isPolar(part, pads) {
  if (part.polar != null) return part.polar;
  const numbers = new Set(pads.length ? pads.map((p) => String(p.number ?? '')) : Object.keys(part.pads ?? {})); // without the copper, as the list names them
  if (numbers.size > 2) return true;
  if (numbers.size < 2) return false;
  if ([...numbers].some((n) => /^([AK]|[+-]|anode|cathode)$/i.test(n))) return true;
  const words = `${part.value} ${part.mpn} ${part.package} ${part.description}`.slice(0, 2000).replace(/[^A-Za-z0-9]+/g, ' ');
  if (HAS_A_DIRECTION.test(words) && !NO_DIRECTION.test(words)) return true;
  // a capacitor by any library's name: only what says ceramic or film goes either way
  if (/^C$/i.test(prefix(part.ref)) && !NO_DIRECTION.test(words) && !CERAMIC.test(words) && !part.package.startsWith('C_')) return part.package || part.description ? true : null;
  return !EITHER_WAY.test(prefix(part.ref));
}

/** Whether one list of numbers comes before another. */
function before(a, b) {
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return a[i] < b[i];
  return false;
}

/** The board's index over boardData(). */
export function boardModel(data) {
  const copper = data.copper;
  const layers = copper?.layers ?? [];
  const outer = { top: layers[0] ?? null, bottom: layers.length > 1 ? layers[layers.length - 1] : null };
  const padsOf = new Map();
  for (const pad of copper?.pads ?? []) {
    if (!pad.ref) continue;
    if (!padsOf.has(pad.ref)) padsOf.set(pad.ref, []);
    padsOf.get(pad.ref).push(pad);
  }
  const numberOrder = (a, b) => natural(String(a.number ?? ''), String(b.number ?? ''));
  for (const list of padsOf.values()) list.sort(numberOrder);

  // --- parts
  const parts = data.parts.map((given) => {
    const pads = padsOf.get(given.ref) ?? [];
    const ring = partCorners(given);
    const seen = ring ?? pads.flatMap((p) => (p.polygons ?? []).flat());
    const bounds = boundsOf(seen);
    const first = pads.find((p) => /^A?1$/i.test(String(p.number ?? '')));
    const pin1 = given.pin1 !== undefined ? given.pin1 : first?.at ?? null;
    return { ...given, pin1, bounds, ring: ring ?? (bounds && [[bounds.minX, bounds.minY], [bounds.maxX, bounds.minY], [bounds.maxX, bounds.maxY], [bounds.minX, bounds.maxY]]), polar: isPolar(given, pads) };
  }).sort((a, b) => natural(prefix(a.ref), prefix(b.ref)) || natural(a.ref, b.ref));
  const byRef = new Map(parts.map((p) => [p.ref, p]));
  const boardArea = area2(data.bounds) || 1;
  // a part as large as the board (its edge, a shield, a logo) is in the list, but doesn't take every click
  const pickable = parts.filter((p) => p.bounds && area2(p.bounds) < 0.6 * boardArea).sort((a, b) => area2(a.bounds) - area2(b.bounds));

  const kind = (p) => `${p.mpn || p.value}|${p.package}|${p.fitted}`;
  const groupMap = new Map();
  for (const p of parts) {
    const key = p.mpn || p.value ? kind(p) : `ref ${p.ref}`;
    if (!groupMap.has(key)) groupMap.set(key, []);
    groupMap.get(key).push(p);
  }
  const groups = [...groupMap.values()].sort((a, b) => (b[0].fitted - a[0].fitted) || natural(a[0].ref, b[0].ref));
  const groupOf = new Map(groups.flatMap((g) => g.map((p) => [p.ref, g])));

  // --- nets
  const nets = new Map();
  const net = (name) => {
    if (!nets.has(name)) nets.set(name, { name, label: netLabel(name), pads: [], tracks: [], vias: [], zones: [], layers: new Set(), padCount: 0, length: 0, bounds: null, unconnected: unconnected(name) });
    return nets.get(name);
  };
  for (const p of copper?.pads ?? []) if (p.net) { const n = net(p.net); n.pads.push(p); for (const l of p.layers) n.layers.add(l); }
  for (const t of copper?.tracks ?? []) {
    if (!t.net) continue;
    const n = net(t.net);
    n.tracks.push(t);
    n.layers.add(t.layer);
    const path = trackPath(t);
    for (let i = 1; i < path.length; i += 1) n.length += Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]);
  }
  for (const v of copper?.vias ?? []) if (v.net) net(v.net).vias.push(v);
  for (const z of copper?.zones ?? []) if (z.net) { const n = net(z.net); n.zones.push(z); n.layers.add(z.layer); }
  // a pad as a person counts them: a through-hole pad drawn on every layer, or a thermal pad with its vias, is one
  for (const n of nets.values()) n.padCount = new Set(n.pads.map((p, i) => (p.ref ? `${p.ref}|${p.number}` : i))).size;
  const netList = [...nets.values()].sort((a, b) => (a.unconnected - b.unconnected) || natural(a.label, b.label));

  function netBounds(name) {
    const n = nets.get(name);
    if (!n) return null;
    n.bounds ??= boundsOf([
      ...n.pads.flatMap((p) => [p.at, ...(p.polygons ?? []).flat()]), ...n.tracks.flatMap((t) => [t.start, t.end]),
      ...n.vias.map((v) => v.at), ...n.zones.flatMap((z) => z.fill.flatMap((f) => f.outline)),
    ]);
    return n.bounds;
  }

  // --- what lies at a point
  const indexes = new Map();
  const indexOf = (layer) => {
    if (!indexes.has(layer)) indexes.set(layer, copperHitIndex(copper, { layers: [layer] }));
    return indexes.get(layer);
  };
  const RANK = { pad: 0, via: 1, track: 2, zone: 3 };
  /** The copper at a point among `on` (layers, the one looked at first), or null: a pad, a via, a track, then an area. */
  function copperAt(x, y, on, slack = 0) {
    if (!copper) return null;
    let best = null;
    on.forEach((layer, depth) => {
      for (const shape of indexOf(layer).all(x, y, slack)) {
        const d = shape.data;
        const away = shape.distance(x, y);
        if (d.kind === 'zone' && (away > 0 || !zoneAt(d, layer, x, y))) continue;
        const score = [away > 0 ? 1 : 0, RANK[d.kind], depth, away];
        if (!best || before(score, best.score)) best = { ...d, layer, score };
      }
    });
    if (!best) return null;
    const { score: _score, ...hit } = best;
    return hit;
  }
  function zoneAt(d, layer, x, y) {
    return (nets.get(d.net)?.zones ?? copper.zones ?? []).some((z) => z.layer === layer && z.net === d.net && z.fill.some((f) => inFill([x, y], f)));
  }
  /** The smallest part whose own area holds the point on `side`, or null. */
  const partAt = (x, y, side, slack = 0) => pickable.find((p) => p.side === side && inBounds(p.bounds, x, y, slack) && (slack > 0 || inRing(p.ring, x, y))) ?? null;

  // --- search
  /** { parts, nets } that match, best first: a reference, a value, a part number, a package, a description, a net's name. */
  function search(query, { limit = 60 } = {}) {
    const q = String(query ?? '').trim().toLowerCase();
    if (!q) return { parts: [], nets: [] };
    const rate = (fields) => {
      let best = null;
      fields.forEach((field, i) => {
        if (!field) return;
        const n = field.toLowerCase();
        const s = n === q ? 0 : n.startsWith(q) ? 1 : n.includes(q) ? 2 : null;
        if (s != null && (best == null || s * 10 + i < best)) best = s * 10 + i;
      });
      return best;
    };
    const rank = (list, score, name) => list.map((item) => ({ item, s: score(item) })).filter((r) => r.s != null)
      .sort((a, b) => a.s - b.s || natural(name(a.item), name(b.item))).slice(0, limit).map((r) => r.item);
    const fuzzy = (n) => { const s = netScore(n.label, q); return s != null && s <= 3 ? s : null; };
    return {
      parts: rank(parts, (p) => rate([p.ref, p.value, p.mpn, p.package, p.note, p.description]), (p) => p.ref),
      nets: rank(netList, fuzzy, (n) => n.label),
    };
  }

  return {
    data, copper, layers, outer, parts, groups, nets: netList,
    part: (ref) => byRef.get(ref) ?? null,
    pads: (ref) => padsOf.get(ref) ?? [],
    /** A part's pad by its number: the largest, where a number is there more than once (a thermal pad and its vias). */
    pad: (ref, number) => (padsOf.get(ref) ?? []).filter((p) => String(p.number ?? '') === String(number)).sort((a, b) => padArea(b) - padArea(a))[0] ?? null,
    net: (name) => nets.get(name) ?? null,
    netBounds,
    /** The parts of the same kind (part number or value, package, fitted), the part itself among them. */
    same: (ref) => groupOf.get(ref) ?? [],
    /** What a net connects: [{ ref, numbers, part }], parts in order. */
    goesTo(name) {
      const found = new Map();
      for (const p of nets.get(name)?.pads ?? []) {
        if (!found.has(p.ref)) found.set(p.ref, new Set());
        found.get(p.ref).add(String(p.number ?? ''));
      }
      return [...found].map(([ref, numbers]) => ({ ref, numbers: [...numbers].sort(natural), part: byRef.get(ref) ?? null })).sort((a, b) => natural(a.ref, b.ref));
    },
    /** Where pin 1 is on the part as it lies on the board, seen from the top: 'top left', 'left', ...; '' when not known. */
    pin1Corner(ref, { flip = false } = {}) {
      const p = byRef.get(ref);
      if (!p?.pin1 || !p.bounds) return '';
      const { minX, maxX, minY, maxY } = p.bounds;
      const dx = ((p.pin1[0] - (minX + maxX) / 2) / (maxX - minX || 1)) * (flip ? -1 : 1);
      const dy = (p.pin1[1] - (minY + maxY) / 2) / (maxY - minY || 1);
      return [dy > 0.18 ? 'top' : dy < -0.18 ? 'bottom' : '', dx > 0.18 ? 'right' : dx < -0.18 ? 'left' : ''].filter(Boolean).join(' ');
    },
    copperAt, partAt, search,
  };
}
