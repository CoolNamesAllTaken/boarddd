// boarddd/boardview3d: the board's real face on a sheet under a part, in a scene whose frame is the part's own (mm, z 0 the
// board's surface the part stands on, the part unturned). `at` carries the part's frame from the board's, so the board under
// a bottom part is seen from below and under a turned part it is turned.
import * as THREE from 'three';

/** The sheet lies this far over the surface, mm: over drawn pads, under anything one can see of a part. */
const LIFT = 0.012;

/** [X, Y] on the board of a point of the part's frame; `at` = [a, b, c, d, e, f]: x = aX + bY + c, y = dX + eY + f. */
export function onBoard(at, x, y) {
  const [a, b, c, d, e, f] = at;
  const det = a * e - b * d;
  return [(e * (x - c) - b * (y - f)) / det, (a * (y - f) - d * (x - c)) / det];
}

/** The board's box (its own frame, mm) that covers the part's window: `under` = { at, window: [x0, y0, x1, y1] }. */
export function boundsOf(under) {
  const [x0, y0, x1, y1] = under.window;
  const corners = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([x, y]) => onBoard(under.at, x, y));
  const xs = corners.map((p) => p[0]);
  const ys = corners.map((p) => p[1]);
  return { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
}

/**
 * A sheet with the board's face for `under`.
 *   picture(bounds, show, under)  a promise of the canvas for a box of the board: boardview's facePicture() with the page's
 *                                 renderer and face; `show` is what show() was given (undefined at first)
 *   redraw                        called when there is something new to see
 * Returns { group, ready, show(layers), setUnder(under), under, colorAt(x, y), dispose() }. An older picture that comes late
 * is dropped.
 */
export function createFaceSheet(under, { picture, redraw = () => {}, anisotropy = 1 } = {}) {
  const group = new THREE.Group();
  group.name = 'board-face';
  let shown;
  let now = under;
  let turn = 0;
  let sheet = null;

  /** Four corners of the window, each with its place in the picture: whatever `at` does, the picture follows. */
  function geometryOf(which, bounds) {
    const [x0, y0, x1, y1] = which.window;
    const corners = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(corners.flatMap(([x, y]) => [x, y, LIFT]), 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(corners.flatMap(([x, y]) => {
      const [X, Y] = onBoard(which.at, x, y);
      return [(X - bounds.minX) / (bounds.maxX - bounds.minX), (Y - bounds.minY) / (bounds.maxY - bounds.minY)];
    }), 2));
    geometry.setIndex([0, 1, 2, 0, 2, 3]);
    return geometry;
  }

  function clear() {
    if (!sheet) return;
    group.remove(sheet);
    sheet.geometry.dispose();
    sheet.material.map.dispose();
    sheet.material.dispose();
    sheet = null;
  }

  async function paint() {
    turn += 1;
    const mine = turn;
    const which = now;
    const bounds = boundsOf(which);
    const canvas = await picture(bounds, shown, which);
    if (mine !== turn) return;
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = anisotropy;
    // cut out at the board's edge, not blended: a blended sheet is drawn after a pin 1 dot and hides it
    const made = new THREE.Mesh(geometryOf(which, bounds), new THREE.MeshBasicMaterial({
      map: texture, alphaTest: 0.5, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8,
    }));
    made.name = 'board-face-sheet';
    clear();
    sheet = made;
    group.add(sheet);
    redraw();
  }

  return {
    group,
    ready: paint(),
    /** Draw it with these layers (whatever `picture` understands). Resolves once it is drawn. */
    show(layers) { shown = layers; return paint(); },
    /** The same sheet at another place of the board. */
    setUnder(next) { now = next; return paint(); },
    get under() { return now; },
    /** The [r, g, b, a] drawn at a point of the part's frame, or null before there is a picture. */
    colorAt(x, y) {
      if (!sheet) return null;
      const canvas = sheet.material.map.image;
      const bounds = boundsOf(now);
      const [X, Y] = onBoard(now.at, x, y);
      const px = Math.floor(((X - bounds.minX) / (bounds.maxX - bounds.minX)) * canvas.width);
      const py = Math.floor(((bounds.maxY - Y) / (bounds.maxY - bounds.minY)) * canvas.height);
      return [...canvas.getContext('2d').getImageData(px, py, 1, 1).data];
    },
    dispose() { turn += 1; clear(); },
  };
}
