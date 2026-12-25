// boarddd/boardview: one side of a board as it comes back from the fab, from its Gerber layers: the one piece every
// page draws with (a canvas under a part, a texture on a 3D sheet, the viewer's stage). Which layers are on is the
// caller's; a layer that is off is drawn as if it had never been there.
import { renderFaceRaster } from '../gerber/board.js';
import { ringsToGerber } from '../gerber/outline.js';
import { draw, inTurn } from '../view2d/content.js';

/** The layers of a face there can be switches for. */
export const FACE_LAYERS = Object.freeze(['copper', 'holes', 'mask', 'silk', 'paste']);
/** On at first: paste hides the pads. */
export const FACE_AT_FIRST = Object.freeze(['copper', 'holes', 'mask', 'silk']);

/** Hole colors: the hole, the ring of a plated one, the ring of a bare one. */
const HOLES = Object.freeze({ open: '#15181b', plated: '#d9b64a', bare: '#8a8f94' });

const outlines = new WeakMap();
function outlineSource(outline) {
  if (!(outline?.board?.length >= 3)) return null;
  if (!outlines.has(outline)) outlines.set(outline, ringsToGerber([outline.board, ...(outline.cutouts || [])]));
  return outlines.get(outline);
}

const rendererOf = async (renderer) => (typeof renderer === 'function' ? renderer() : renderer);

/**
 * `bounds` (board mm) of one side as a canvas with the layers in `show`. Seen from the top in the board's own frame, the
 * bottom too: whoever shows it turns it over.
 *   renderer  a GerberRenderer, a promise of one, or a function returning either
 *   face      { side, outline: { board, cutouts }, holes: [{ x, y, d, plated, filled, x2?, y2? }], layers: { copper, mask,
 *             silk, paste } } (Gerber text or null); gentoo/board-face@1 is one
 *   show      any of FACE_LAYERS (an array or a Set)
 *   palette   boardPalette() or its options (the board's own colors)
 *   clip      cut at the board's edge (pads and silkscreen drawn past it are milled away); false: as the files have it
 *   width, height  the canvas in pixels; else `pxPerMm`, at most `maxPx` along the longer side
 */
export async function facePicture(renderer, face, { bounds, show = FACE_AT_FIRST, palette = {}, holes = {}, clip = true, maxPx = 1600, pxPerMm = 100, width = null, height = null } = {}) {
  const wMm = bounds.maxX - bounds.minX;
  const hMm = bounds.maxY - bounds.minY;
  const scale = Math.min(pxPerMm, maxPx / Math.max(wMm, hMm, 0.01));
  const w = width ?? Math.max(1, Math.round(wMm * scale));
  const h = height ?? Math.max(1, Math.round(hMm * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const context = canvas.getContext('2d');
  if (clip && face.outline?.board?.length >= 3) {
    const path = new Path2D();
    for (const ring of [face.outline.board, ...(face.outline.cutouts || [])]) {
      ring.forEach(([x, y], i) => path[i ? 'lineTo' : 'moveTo'](((x - bounds.minX) * w) / wMm, ((bounds.maxY - y) * h) / hMm));
      path.closePath();
    }
    context.clip(path, 'evenodd');
  }
  const on = new Set(show);
  const layer = (key) => (on.has(key) && face.layers?.[key]) || null;
  const board = { outline: outlineSource(face.outline), copper: layer('copper'), mask: layer('mask'), silk: layer('silk'), paste: layer('paste'), drills: [] };
  if (board.outline || board.copper || board.mask || board.silk || board.paste) {
    const drawn = await rendererOf(renderer);
    await inTurn(drawn, async () => {
      const made = await renderFaceRaster(drawn, board, { bounds, side: face.side, width: w, height: h, flatten: false, paste: Boolean(board.paste), palette });
      context.drawImage(made.canvas, 0, 0, w, h);
    });
  }
  if (on.has('holes')) paintHoles(context, face.holes || [], bounds, w / wMm, { ...HOLES, ...holes });
  return canvas;
}

/** The open holes, dark, with the plating's ring: a hole cut out of a picture shows whatever is behind it, which is no hole. */
function paintHoles(context, holes, bounds, scale, colors) {
  const at = (x, y) => [(x - bounds.minX) * scale, (bounds.maxY - y) * scale];
  context.save();
  context.lineCap = 'round';
  // the rings first, then the holes: a hole's ring never covers its neighbor
  for (const ring of [true, false]) {
    for (const plated of [true, false]) {
      const byWidth = new Map();
      for (const hole of holes) {
        if (hole.filled || !(hole.d > 0) || Boolean(hole.plated) !== plated) continue;
        const width = hole.d + (ring ? (plated ? 0.1 : 0.06) : 0);
        if (!byWidth.has(width)) byWidth.set(width, []);
        byWidth.get(width).push(hole);
      }
      context.strokeStyle = ring ? (plated ? colors.plated : colors.bare) : colors.open;
      for (const [width, list] of byWidth) {
        context.lineWidth = width * scale;
        context.beginPath();
        for (const hole of list) {
          const from = at(hole.x, hole.y);
          const to = hole.x2 == null ? from : at(hole.x2, hole.y2);
          context.moveTo(from[0], from[1]);
          context.lineTo(to[0] + 0.001, to[1]);
        }
        context.stroke();
      }
    }
  }
  context.restore();
}

/** The same picture as content for a view2d stage (drawn again, sharp, at every zoom). `rect`: its area, default the stage's bounds. */
export function faceContent(renderer, face, { show = FACE_AT_FIRST, palette = {}, holes = {}, clip = true, rect = null } = {}) {
  const on = [...show];
  return draw(async (context, job) => {
    const canvas = await facePicture(renderer, face, { bounds: job.rect, show: on, palette, holes, clip, width: job.width, height: job.height });
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.drawImage(canvas, 0, 0);
  }, rect);
}
