import { boardData, boardFromGerbers, createBoardView, facePicture, faceContent, formatBoardState, parseBoardState, readBoardZip, type BoardFace } from "boarddd/boardview";
import { createGerberRenderer } from "boarddd/gerber";
import { createStage } from "boarddd/view2d";

declare const host: HTMLElement;
declare const bytes: ArrayBuffer;

const face: BoardFace = { side: "bottom", outline: { board: [[0, 0], [1, 0], [1, 1]] }, layers: { copper: "", mask: null } };
const renderer = createGerberRenderer(document.createElement("canvas"), {});
const picture: Promise<HTMLCanvasElement> = facePicture(renderer, face, { bounds: { minX: 0, maxX: 1, minY: 0, maxY: 1 }, show: new Set(["copper", "holes"] as const), palette: { mask: "black" } });
createStage(host, { renderer }).setScene([{ layers: [{ content: faceContent(() => renderer, face, { show: ["mask"] }) }] }]);

const data = await readBoardZip(bytes);
boardData({ outline: face.outline, bottom: face, parts: [{ ref: "U1", pin1: null, box: [0, 0, 1, 1] }] });
boardFromGerbers([{ name: "a.gbr", text: "" }], { size: [10, 20] });
const view = createBoardView(host, { data, state: parseBoardState(new URLSearchParams("part=U1")), links: (item) => (item.mpn ? [{ label: "Part", href: `/parts/${item.mpn}` }] : null) });
view.on("change", ({ link }) => { const part: string | undefined = link.part; void part; });
const ok: boolean = view.select({ part: "U1", pad: 3 });
view.stage.setLayer(0, 0, { content: null });
formatBoardState(view.getState());
// @ts-expect-error there is no such side
view.setState({ side: "left" });
// @ts-expect-error a viewer needs its data
createBoardView(host, {});
void picture; void ok;
