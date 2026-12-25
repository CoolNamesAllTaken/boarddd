import { createBoardView, facePicture, type BoardData, type BoardFace } from "boarddd/boardview";
import { boundsOf, createFaceSheet, createSolidView, onBoard } from "boarddd/boardview3d";
import { createGerberRenderer } from "boarddd/gerber";
import { Scene } from "three";

declare const host: HTMLElement;
declare const data: BoardData;
declare const face: BoardFace;

const view = createBoardView(host, { data, solid: createSolidView, models: async () => ({ glb: await (await fetch("board.glb")).arrayBuffer() }) });
createBoardView(host, { data, solid: async (...args) => (await import("boarddd/boardview3d")).createSolidView(...args) });
view.setState({ dim: "3d", apart: 0.5, look: "xray" });
const blocks: number | undefined = view.solid?.report().blocks;

const renderer = createGerberRenderer(document.createElement("canvas"), {});
const under = { at: [1, 0, -5, 0, 1, -5] as [number, number, number, number, number, number], window: [-2, -2, 2, 2] as [number, number, number, number], name: "U1" };
const sheet = createFaceSheet(under, { picture: (bounds, show: Set<"copper" | "mask"> | undefined) => facePicture(renderer, face, { bounds, show }), redraw: () => {} });
new Scene().add(sheet.group);
sheet.show(new Set(["copper"] as const));
const name: string = sheet.under.name;
const [x] = onBoard(under.at, 0, 0);
boundsOf(under).minX.toFixed(x);
void blocks; void name;
