// boarddd/gerber: moved from CoolNamesAllTaken/wasm-gerber-viewer packages/wasm-gerber-renderer/outline.d.ts at 92976b5
// (earlier history lives there).
import type { FrameBounds } from "../../third_party/wasm-gerber-renderer/core/index.js";

export type OutlinePoint = [number, number];
export type OutlineContour = { points: OutlinePoint[]; area: number; bounds: FrameBounds };
export type BoardOutline = { outer: OutlinePoint[]; holes: OutlinePoint[][]; bounds: FrameBounds };
/** `around`: every pad and hole we know: without a size they can tell the board from a plotted drawing sheet. */
export type OutlineOptions = {
  tolerance?: number;
  width?: number | null;
  height?: number | null;
  around?: ReadonlyArray<readonly [number, number]> | null;
};

export declare const OUTLINE_TOLERANCE_MM: number;
export declare function signedArea(points: ReadonlyArray<readonly [number, number]>): number;
export declare function outlineContours(text: string, options?: { tolerance?: number }): OutlineContour[];
export declare function pickBoard(
  contours: OutlineContour[],
  options?: Pick<OutlineOptions, "width" | "height" | "around">,
): OutlineContour | null;
export declare function boardCutouts(
  contours: OutlineContour[],
  board: OutlineContour,
  options?: { tolerance?: number },
): OutlineContour[];
export declare function boardOutline(text: string, options?: OutlineOptions): BoardOutline | null;
export declare function gerberExtents(text: string): FrameBounds | null;
/** Where a Gerber flashes, mm: a copper layer's pads and vias. */
export declare function flashPoints(text: string): OutlinePoint[];
/** Closed rings (mm) as a Gerber of hairline strokes, e.g. for `outlineLayerId`. */
export declare function ringsToGerber(rings: ReadonlyArray<ReadonlyArray<readonly [number, number]>>, options?: { width?: number }): string;
