// boarddd/boardview: see index.js and docs/boardview.md. Board mm, y up, seen from the top.
import type { Copper, CopperPad, Track, Via, Zone } from '../copper/copper.js';
import type { BoardPalette, BoardPaletteOptions } from '../gerber/palette.js';
import type { GerberRenderer, RendererOptions } from '../../third_party/wasm-gerber-renderer/core/index.js';
import type { Bounds, DrawContent, Region, Stage } from '../view2d/index.js';

export type Point = [number, number];
export type BoardSide = 'top' | 'bottom';
export type RendererSource = GerberRenderer | Promise<GerberRenderer> | (() => GerberRenderer | Promise<GerberRenderer>);

// --- face.js: one side of a board as a picture
export type FaceLayer = 'copper' | 'holes' | 'mask' | 'silk' | 'paste';
export type FaceHole = { x: number; y: number; d: number; plated?: boolean; filled?: boolean; x2?: number | null; y2?: number | null };
export type FaceOutline = { board: Point[]; cutouts?: Point[][] };
/** One side of a board: Gerber text per layer, null where there is none (`missing` says why). gentoo/board-face@1 is one. */
export type BoardFace = {
  side: BoardSide;
  outline: FaceOutline | null;
  holes?: FaceHole[];
  layers: Partial<Record<'copper' | 'mask' | 'silk' | 'paste', string | null>>;
  missing?: Partial<Record<string, string>>;
};
export type FaceOptions = {
  /** Which layers are on (default FACE_AT_FIRST). One that is off is drawn as if it had never been there. */
  show?: Iterable<FaceLayer>;
  /** The board's own colors. */
  palette?: BoardPalette | BoardPaletteOptions;
  /** CSS colors of a hole, a plated one's ring and a bare one's. */
  holes?: { open?: string; plated?: string; bare?: string };
  /** Cut at the board's edge (default true). */
  clip?: boolean;
};
export declare const FACE_LAYERS: readonly FaceLayer[];
export declare const FACE_AT_FIRST: readonly FaceLayer[];
/** `bounds` of a side as a canvas, seen from the top in the board's frame (the bottom too: whoever shows it turns it over). */
export declare function facePicture(
  renderer: RendererSource,
  face: BoardFace,
  options: FaceOptions & { bounds: Bounds; maxPx?: number; pxPerMm?: number; width?: number | null; height?: number | null },
): Promise<HTMLCanvasElement>;
/** The same picture as content for a view2d stage. */
export declare function faceContent(renderer: RendererSource, face: BoardFace, options?: FaceOptions & { rect?: Bounds | null }): DrawContent;

// --- data.js: what a viewer is handed
export type PartInput = {
  ref: string;
  value?: string | null;
  /** A part number, or board@1's list of them. */
  mpn?: string | Array<{ mpn?: string } | string> | null;
  description?: string | null;
  /** A word beside the part in the list ('by hand'); the search finds it. */
  note?: string | null;
  package?: string | null;
  footprint?: string | null;
  side?: BoardSide;
  x?: number;
  y?: number;
  /** Degrees counter-clockwise, seen from the top. */
  rotation?: number;
  fitted?: boolean;
  populate?: boolean;
  /** A point on the board; null: looked for and not known; absent: pad 1 (or A1). */
  pin1?: Point | null;
  /** Whether it matters which way round it goes; absent: told from its pads and name. */
  polar?: boolean;
  height_mm?: number | null;
  /** [x0, y0, x1, y1] about its own origin, unturned; null or absent: the box around its pads. */
  box?: [number, number, number, number] | null;
  /** { number: net name }. */
  pads?: Record<string, string> | null;
};
export type BoardPart = {
  ref: string; value: string; mpn: string; description: string; note: string; package: string; side: BoardSide;
  x: number | null; y: number | null; rotation: number | null; fitted: boolean; pin1: Point | null | undefined; polar: boolean | null;
  height_mm: number | null; box: [number, number, number, number] | null; pads: Record<string, string> | null;
};
/** The design tool's 3D model: GLB bytes or address, or a three.js object. `dracoLoader`: three's DRACOLoader for a compressed one. */
export type BoardModels = { glb?: ArrayBuffer | Uint8Array | string | URL | null; object?: unknown; dracoLoader?: unknown };
export type BoardModelsSource = BoardModels | null | (() => BoardModels | null | Promise<BoardModels | null>);
export type BoardColors = { mask?: string | null; silkscreen?: string | null; finish?: string | null };
export type BoardInput = {
  name?: string; revision?: string; thickness_mm?: number | null; colors?: BoardColors;
  outline?: FaceOutline | null; holes?: FaceHole[] | null;
  top?: Partial<BoardFace> | null; bottom?: Partial<BoardFace> | null;
  copper?: Copper | null; parts?: PartInput[] | null; models?: BoardModelsSource; missing?: Record<string, unknown>;
};
export type BoardData = {
  name: string; revision: string; thickness_mm: number | null; colors: BoardColors;
  outline: { board: Point[]; cutouts: Point[][] } | null; holes: FaceHole[]; bounds: Bounds;
  faces: Record<BoardSide, BoardFace>; copper: Copper | null; parts: BoardPart[]; models: BoardModelsSource;
  /** What the files don't have, in words: { nets?, parts?, outline?, ... }. */
  missing: Record<string, string>;
  /** Whether the files name the nets: all ('x2'), some ('mixed'), none ('geometry': traced from the copper); null: not said. */
  netNames: 'x2' | 'mixed' | 'geometry' | null;
};
export declare function boardData(input?: BoardInput): BoardData;
/** From the zip a server writes: board.json, top|bottom/{copper,mask,silk,paste}.gbr, nets.json, parts.json, board.glb. */
export declare function readBoardZip(bytes: ArrayBuffer | Uint8Array): Promise<BoardData>;
/** From fab files; `size` ([width, height] mm) helps tell the board from a drawing sheet. */
export declare function boardFromGerbers(
  files: Array<{ name: string; text: string; plated?: boolean }>,
  options?: { name?: string; colors?: BoardColors; parts?: PartInput[] | null; thickness_mm?: number | null; size?: [number, number] | null },
): BoardData;
/** A part's box as its four corners on the board, or null. */
export declare function partCorners(part: Pick<BoardPart, 'box' | 'x' | 'y' | 'rotation'>): Point[] | null;

// --- model.js: parts and nets
/** `polar`: whether it matters which way round it goes; null: nothing to tell by, no mark, but the card names pin 1. */
export type ModelPart = Omit<BoardPart, 'pin1'> & { pin1: Point | null; bounds: Bounds | null; ring: Point[] | null };
export type ModelNet = {
  name: string; label: string; pads: CopperPad[]; tracks: Track[]; vias: Via[]; zones: Zone[]; layers: Set<string>;
  /** Pads as a person counts them: one per part and number. */
  padCount: number;
  /** Millimeters of track. */
  length: number; bounds: Bounds | null;
  /** KiCad's name for a pin that goes nowhere. */
  unconnected: boolean;
};
export type CopperHit = { kind: 'pad' | 'via' | 'track' | 'zone'; net: string; layer: string; width: number | null; track: number | null; ref?: string; number?: string };
export type BoardModel = {
  data: BoardData; copper: Copper | null; layers: string[]; outer: Record<BoardSide, string | null>;
  parts: ModelPart[]; groups: ModelPart[][]; nets: ModelNet[];
  part(ref: string): ModelPart | null;
  pads(ref: string): CopperPad[];
  pad(ref: string, number: string | number): CopperPad | null;
  net(name: string): ModelNet | null;
  netBounds(name: string): Bounds | null;
  same(ref: string): ModelPart[];
  goesTo(net: string): Array<{ ref: string; numbers: string[]; part: ModelPart | null }>;
  pin1Corner(ref: string, options?: { flip?: boolean }): string;
  copperAt(x: number, y: number, layers: string[], slack?: number): CopperHit | null;
  partAt(x: number, y: number, side: BoardSide, slack?: number): ModelPart | null;
  search(query: string, options?: { limit?: number }): { parts: ModelPart[]; nets: ModelNet[] };
};
export declare function boardModel(data: BoardData): BoardModel;
export declare function netLabel(name: string | null | undefined): string;
export declare function netParts(label: string): Array<{ text: string; over: boolean }>;

// --- copper.js: copper on a 2D canvas
export type CopperPaths = { fill: Path2D; strokes: Array<[number, Path2D]> };
export declare const XRAY_COLORS: Readonly<{ top: string; bottom: string; inner: readonly string[] }>;
export declare function xrayColor(layers: string[], layer: string): string;
export declare function copperPaths(copper: { zones?: Zone[]; pads?: CopperPad[]; tracks?: Track[] }): CopperPaths;
export declare function paintCopper(context: CanvasRenderingContext2D, paths: CopperPaths, color: string): void;
export type CopperPainter = {
  xray(layers: string[], options: { side?: BoardSide; colors?: Record<string, string>; alpha?: number; areaAlpha?: number; rect: Bounds }): DrawContent;
  /** One layer, or one net's copper on one layer, on nothing (a sheet in 3D). */
  layer(layer: string, options: { color?: string; alpha?: number; areaAlpha?: number; rect: Bounds }): DrawContent;
  net(name: string, layer: string, options: { color?: string; areaAlpha?: number; rect: Bounds }): DrawContent;
  lit(nets: string[], options: { near?: string[] | null; color?: string; dim?: number; rect: Bounds }): DrawContent;
};
export declare function createCopperPainter(model: BoardModel): CopperPainter;

// --- state.js: a link
export type SwitchName = FaceLayer | 'pin1' | 'names' | 'parts' | 'cover';
export type BoardViewState = {
  part?: string | null; pad?: string | null; net?: string | null;
  /** null: the side the part is on, without a part the top. */
  side?: BoardSide | null;
  look?: 'real' | 'xray';
  /** X-ray: the copper layers on show; null: every one. */
  layers?: string[] | null;
  /** `paste: null`: by itself (while the parts are off, where the page draws them). */
  show?: Partial<Record<Exclude<SwitchName, 'paste'>, boolean> & { paste: boolean | null }>;
  region?: Region | null;
  /** The list beside the board; null: the parts, or what is chosen. */
  list?: 'nets' | null;
  dim?: '2d' | '3d';
  /** 3D X-ray: how far the layers are taken apart, 0..1. */
  apart?: number;
};
export type LinkKey = 'part' | 'pad' | 'net' | 'side' | 'look' | 'on' | 'off' | 'with' | 'z' | 'list' | 'dim' | 'apart';
export type BoardLink = Partial<Record<LinkKey, string>>;
export declare const LINK_KEYS: readonly LinkKey[];
export declare const SWITCHES: Readonly<Record<Exclude<SwitchName, 'paste'>, boolean> & { paste: boolean | null }>;
export declare function formatBoardState(state?: BoardViewState): BoardLink;
export declare function parseBoardState(params: URLSearchParams | Record<string, string | undefined> | null | undefined): Required<BoardViewState>;

// --- view.js, style.js: the viewer
export type CardItem = { part?: string; mpn?: string; value?: string; net?: string };
export type CardLink = { id?: string; label: string; title?: string; href?: string };
export type CardFact = { label: string; text: string; title?: string };
export type BoardViewOptions = {
  data: BoardData;
  renderer?: RendererSource;
  /** For the renderer it makes itself: `wasmModule` and `wasmInitInput` and nothing is fetched. */
  rendererOptions?: RendererOptions;
  state?: BoardViewState | null;
  palette?: BoardPaletteOptions;
  theme?: 'light' | 'dark' | null;
  list?: boolean;
  /** The 3D half: boardview3d's createSolidView, or a function that loads it first. Without it there is no 3D. */
  solid?: SolidViewFactory | null;
  /** The 3D model (default data.models); a function is called when the 3D is first opened. */
  models?: BoardModelsSource;
  links?: ((item: CardItem) => CardLink[] | null | undefined) | null;
  /** Lines added to a card; one without text is left out. */
  facts?: ((item: CardItem) => CardFact[] | null | undefined) | null;
  /** What is not handed in yet but can be: raises 'more' when somebody wants it. */
  later?: 'nets'[];
  /** The parts as they lie on a side, for the real board: a picture of `rect` (board mm), clear where there is none, seen as the faces are; null: nothing yet. */
  above?: ((job: { side: 'top' | 'bottom'; rect: Bounds; width: number; height: number }) => Promise<CanvasImageSource | null> | CanvasImageSource | null) | null;
  injectCss?: boolean;
};
/** What boardview3d's createSolidView is handed, and what it gives back. */
export type SolidState = {
  side: BoardSide; look: 'real' | 'xray'; layers: string[]; show: Record<SwitchName, boolean>;
  part: ModelPart | null; pad: CopperPad | null; net: string | null; same: ModelPart[]; apart: number;
};
export type SolidPick = { part: string } | { x: number; y: number; side: BoardSide } | { x: number; y: number; layer: string } | null;
export type SolidViewOptions = {
  data: BoardData; model: BoardModel; painter: CopperPainter; renderer: () => GerberRenderer | Promise<GerberRenderer>;
  palette?: BoardPaletteOptions; models?: BoardModelsSource; theme?: 'light' | 'dark'; coarse?: boolean;
  onPick?: (what: SolidPick) => void; onProblem?: (words: string, error: unknown) => void;
};
export type SolidView = {
  /** boarddd/scene's Viewer. */
  readonly viewer: unknown;
  /** Resolves once the parts are in. */
  readonly ready: Promise<void>;
  show(state: SolidState): Promise<void>;
  view(side: BoardSide): void;
  /** Turned over when it is looked at from the other side. */
  face(side: BoardSide): void;
  fit(): void;
  turn(right: number, up: number, closer?: number): void;
  zoomTo(what: { ref?: string | null; bounds?: Bounds | null }): void;
  setTheme(theme: 'light' | 'dark'): void;
  /** Whether a part stands there as a plain block, for want of a model. */
  isBlock(ref: string): boolean;
  /** `bodies`: parts with a model, `blocks`: those shown as a plain block. `covers`: parts over most of the board (a shield, a lid), shown only when switched on or chosen. */
  report(): { bodies: number; blocks: number; covers: string[]; method: string; unmatched: string[] };
  destroy(): void;
};
export type SolidViewFactory = (host: HTMLElement, options: SolidViewOptions) => SolidView | Promise<SolidView>;
export type BoardChoice = { part?: string | null; pad?: string | number | null; net?: string | null };
export type BoardViewEvents = {
  change: { state: BoardViewState; link: BoardLink };
  select: { part: string | null; pad: string | null; net: string | null };
  follow: CardLink & { item: CardItem };
  more: { want: 'nets'; link: BoardLink };
  error: { error: unknown };
};
export type BoardView = {
  readonly root: HTMLDivElement;
  readonly stage: Stage;
  readonly model: BoardModel;
  /** The 3D half, or null while it wasn't opened. */
  readonly solid: SolidView | null;
  /** Chooses a part, one of its pads or a net and brings it into view; false when the board doesn't have it. null: nothing chosen. */
  select(item: BoardChoice | null): boolean;
  getState(): BoardViewState;
  setState(state?: BoardViewState): void;
  /** Asks `links` and `facts` again for the card on show. */
  refresh(): void;
  /** What `above` gives is another picture now, or the first. */
  again(): void;
  link(): BoardLink;
  zoomTo(): void;
  fit(): void;
  setTheme(theme: 'light' | 'dark' | null): void;
  ready(): Promise<void>;
  on<K extends keyof BoardViewEvents>(name: K, fn: (event: BoardViewEvents[K]) => void): () => void;
  destroy(): void;
};
export declare function createBoardView(host: HTMLElement, options: BoardViewOptions): BoardView;
/** The viewer's CSS as createBoardView injects it (with view2d's STAGE_CSS). */
export declare const BOARD_VIEW_CSS: string;
