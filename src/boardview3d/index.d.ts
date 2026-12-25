// boarddd/boardview3d: see index.js and docs/boardview.md. Needs three.js.
import type { Group } from 'three';
import type { SolidView, SolidViewOptions } from '../boardview/index.js';
import type { Bounds } from '../view2d/index.js';

/** The 3D half of the board viewer: createBoardView(host, { solid: createSolidView }). */
export declare function createSolidView(host: HTMLElement, options: SolidViewOptions): SolidView;

/** From the board's frame to a part's own: x = aX + bY + c, y = dX + eY + f. */
export type BoardToPart = [a: number, b: number, c: number, d: number, e: number, f: number];
/** What lies under a part: `window` is [x0, y0, x1, y1] in the part's frame. */
export type FaceUnder = { at: BoardToPart; window: [number, number, number, number] };
export type FaceSheet<Under extends FaceUnder = FaceUnder, Layers = unknown> = {
  readonly group: Group;
  /** Resolves once the first picture is on. */
  readonly ready: Promise<void>;
  show(layers: Layers): Promise<void>;
  setUnder(under: Under): Promise<void>;
  readonly under: Under;
  colorAt(x: number, y: number): [number, number, number, number] | number[] | null;
  dispose(): void;
};
/** The board's face on a sheet under a part, in a scene whose frame is the part's (mm, z 0 the board's surface). */
export declare function createFaceSheet<Under extends FaceUnder = FaceUnder, Layers = unknown>(
  under: Under,
  options: { picture: (bounds: Bounds, show: Layers | undefined, under: Under) => Promise<HTMLCanvasElement>; redraw?: () => void; anisotropy?: number },
): FaceSheet<Under, Layers>;
/** [X, Y] on the board of a point of the part's frame. */
export declare function onBoard(at: BoardToPart, x: number, y: number): [number, number];
/** The board's box that covers the part's window. */
export declare function boundsOf(under: FaceUnder): Bounds;
