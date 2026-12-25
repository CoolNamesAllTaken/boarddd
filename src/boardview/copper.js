// boarddd/boardview: copper drawn from a copper@1 document on a 2D canvas: the X-ray (every layer in its own color, one
// through the other, its areas thin so that the tracks of every layer show) and a net lit up over a dimmed board.
import { signedArea } from '../copper/geometry.js';
import { trackPath } from '../impedance/ui/pick.js';
import { draw } from '../view2d/content.js';

/** X-ray colors from the top copper to the bottom one: top red, bottom blue, the inner ones in between. */
export const XRAY_COLORS = Object.freeze({ top: '#e8604a', bottom: '#5b8def', inner: Object.freeze(['#45b36b', '#e0b03a', '#b06ad8', '#39b8b2', '#d9822b', '#9aa83a']) });

export function xrayColor(layers, layer) {
  const i = layers.indexOf(layer);
  if (i <= 0) return XRAY_COLORS.top;
  if (i === layers.length - 1) return XRAY_COLORS.bottom;
  return XRAY_COLORS.inner[(i - 1) % XRAY_COLORS.inner.length];
}

function addRing(path, ring, ccw) {
  if (ring.length < 3) return;
  const forward = signedArea(ring) > 0 === ccw;
  for (let i = 0; i < ring.length; i += 1) {
    const [x, y] = ring[forward ? i : ring.length - 1 - i];
    if (i) path.lineTo(x, y); else path.moveTo(x, y);
  }
  path.closePath();
}

/** Copper as { fill: Path2D, strokes: [[width, Path2D]] } in board mm: areas and pads to fill, tracks to stroke. */
export function copperPaths({ zones = [], pads = [], tracks = [] }) {
  const fill = new Path2D();
  // outlines one way round, holes the other: filled "nonzero", overlapping pieces join
  for (const z of zones) for (const f of z.fill) { addRing(fill, f.outline, true); for (const hole of f.holes ?? []) addRing(fill, hole, false); }
  for (const p of pads) for (const ring of p.polygons ?? []) addRing(fill, ring, true);
  const widths = new Map();
  for (const t of tracks) {
    if (!widths.has(t.width)) widths.set(t.width, new Path2D());
    const path = widths.get(t.width);
    trackPath(t).forEach(([x, y], i) => (i ? path.lineTo(x, y) : path.moveTo(x, y)));
  }
  return { fill, strokes: [...widths] };
}

export function paintCopper(g, paths, color) {
  g.fillStyle = color;
  g.strokeStyle = color;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.fill(paths.fill, 'nonzero');
  for (const [width, path] of paths.strokes) { g.lineWidth = width; g.stroke(path); }
}

const ringsPath = (outline) => {
  const path = new Path2D();
  for (const ring of [outline.board, ...outline.cutouts]) {
    ring.forEach(([x, y], i) => (i ? path.lineTo(x, y) : path.moveTo(x, y)));
    path.closePath();
  }
  return path;
};

/** Paints `paint(g)` in one go at `alpha`: overlapping pieces inside it don't add up. */
function atOnce(g, job, alpha, paint) {
  const scratch = document.createElement('canvas');
  scratch.width = job.width;
  scratch.height = job.height;
  const s = scratch.getContext('2d');
  s.setTransform(g.getTransform());
  paint(s);
  g.save();
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.globalAlpha = alpha;
  g.drawImage(scratch, 0, 0);
  g.restore();
  scratch.width = 0; // its memory at once: Safari keeps few of them
}

function board(g, outline, rect, color) {
  g.fillStyle = color;
  if (outline) g.fill(ringsPath(outline), 'evenodd');
  else g.fillRect(rect.minX, rect.minY, rect.maxX - rect.minX, rect.maxY - rect.minY);
}

/** Nothing past the board's edge: pads drawn over it are milled away. */
const cut = (g, outline) => { if (outline) g.clip(ringsPath(outline), 'evenodd'); };

/** The copper of a board model, drawn from paths that are made once per board. */
export function createCopperPainter(model) {
  const byLayer = new Map();
  const copper = model.copper ?? {};
  const layerPaths = (layer) => {
    if (!byLayer.has(layer)) {
      byLayer.set(layer, {
        areas: copperPaths({ zones: (copper.zones ?? []).filter((z) => z.layer === layer) }),
        lines: copperPaths({ pads: (copper.pads ?? []).filter((p) => p.layers.includes(layer)), tracks: (copper.tracks ?? []).filter((t) => t.layer === layer) }),
      });
    }
    return byLayer.get(layer);
  };
  const drills = (g, vias, color) => {
    g.fillStyle = color;
    g.beginPath();
    for (const v of vias) {
      const r = (v.drill ?? v.diameter / 2) / 2;
      g.moveTo(v.at[0] + r, v.at[1]);
      g.arc(v.at[0], v.at[1], r, 0, 2 * Math.PI);
    }
    g.fill();
  };
  const rings = (g, vias, color, only = null) => {
    g.fillStyle = color;
    g.beginPath();
    for (const v of vias) {
      if (only && !only(v)) continue;
      g.moveTo(v.at[0] + v.diameter / 2, v.at[1]);
      g.arc(v.at[0], v.at[1], v.diameter / 2, 0, 2 * Math.PI);
    }
    g.fill();
  };
  const spans = (v, layer) => {
    const i = model.layers.indexOf(layer);
    return i >= model.layers.indexOf(v.span[0]) && i <= model.layers.indexOf(v.span[1]);
  };

  return {
    /** The board seen through: `on` (copper layers), the side looked at on top. */
    xray(on, { side = 'top', colors = {}, alpha = 0.85, areaAlpha = 0.26, rect }) {
      const want = new Set(on);
      const order = model.layers.filter((l) => want.has(l));
      if (side === 'top') order.reverse();
      return draw((g, job) => {
        cut(g, model.data.outline);
        board(g, model.data.outline, rect, '#10151a');
        for (const layer of order) {
          const color = colors[layer] ?? xrayColor(model.layers, layer);
          const { areas, lines } = layerPaths(layer);
          g.globalAlpha = areaAlpha;
          paintCopper(g, areas, color);
          g.globalAlpha = 1;
          atOnce(g, job, alpha, (s) => {
            paintCopper(s, lines, color);
            rings(s, copper.vias ?? [], color, (v) => spans(v, layer));
          });
        }
        drills(g, copper.vias ?? [], '#05070a');
        g.fillStyle = '#05070a';
        for (const h of model.data.holes) {
          if (h.filled || !(h.d > 0) || h.x2 != null) continue;
          g.beginPath();
          g.arc(h.x, h.y, h.d / 2, 0, 2 * Math.PI);
          g.fill();
        }
      }, rect);
    },
    /** One layer alone on nothing (a sheet in 3D): its areas thin, its tracks and pads solid. */
    layer(layer, { color = xrayColor(model.layers, layer), alpha = 0.95, areaAlpha = 0.3, rect }) {
      return draw((g, job) => {
        cut(g, model.data.outline);
        const { areas, lines } = layerPaths(layer);
        g.globalAlpha = areaAlpha;
        paintCopper(g, areas, color);
        g.globalAlpha = 1;
        atOnce(g, job, alpha, (s) => { paintCopper(s, lines, color); rings(s, copper.vias ?? [], color, (v) => spans(v, layer)); });
      }, rect);
    },
    /** One net's copper on one layer, on nothing. */
    net(name, layer, { color = '#ffd23f', areaAlpha = 0.4, rect }) {
      const n = model.net(name);
      return draw((g) => {
        if (!n) return;
        cut(g, model.data.outline);
        g.globalAlpha = areaAlpha; // thin: a ground plane would hide all that lies under it
        paintCopper(g, copperPaths({ zones: n.zones.filter((z) => z.layer === layer) }), color);
        g.globalAlpha = 1;
        paintCopper(g, copperPaths({ pads: n.pads.filter((p) => p.layers.includes(layer)), tracks: n.tracks.filter((t) => t.layer === layer) }), color);
        rings(g, n.vias, color, (v) => spans(v, layer));
      }, rect);
    },
    /** `nets` lit up over the dimmed board: the copper of `near` (layers in view) bright, the rest of the net fainter. */
    lit(nets, { near = null, color = '#ffd23f', dim = 0.62, rect }) {
      const list = nets.map((n) => model.net(n)).filter(Boolean);
      const front = (layer) => !near || near.includes(layer);
      const areas = (test) => copperPaths({ zones: list.flatMap((n) => n.zones.filter((z) => test(z.layer))) });
      const lines = (test) => copperPaths({
        pads: list.flatMap((n) => n.pads.filter((p) => p.layers.some(test))),
        tracks: list.flatMap((n) => n.tracks.filter((t) => test(t.layer))),
      });
      const vias = list.flatMap((n) => n.vias);
      let made = null;
      return draw((g, job) => {
        const behind = (layer) => !front(layer);
        made ??= { far: near && { areas: areas(behind), lines: lines(behind) }, areas: areas(front), lines: lines(front) };
        cut(g, model.data.outline);
        g.save();
        g.globalAlpha = dim;
        board(g, model.data.outline, rect, '#000');
        g.restore();
        if (made.far) {
          // a plane on another layer lies under everything: thin, or the board would be one yellow sheet
          g.save();
          g.globalAlpha = 0.14;
          paintCopper(g, made.far.areas, color);
          g.restore();
          atOnce(g, job, 0.42, (s) => paintCopper(s, made.far.lines, color));
        }
        paintCopper(g, made.areas, color);
        paintCopper(g, made.lines, color);
        rings(g, vias, color);
        drills(g, vias, '#14181c');
      }, rect);
    },
  };
}
