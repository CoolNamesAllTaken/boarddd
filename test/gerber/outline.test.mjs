import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  boardCutouts,
  boardOutline,
  flashPoints,
  gerberExtents,
  outlineContours,
  pickBoard,
  ringsToGerber,
  signedArea,
} from "../../src/gerber/outline.js";
import { profileOnly } from "../../src/gerber/layers.js";

const mm = (value) => String(Math.round(value * 1e6));
const header = "%FSLAX46Y46*%\n%MOMM*%\n%ADD10C,0.1*%\nD10*\nG01*\n";
// A stroke per edge, in shuffled order and directions, as exporters write them.
const segment = ([x1, y1], [x2, y2]) => `X${mm(x1)}Y${mm(y1)}D02*\nX${mm(x2)}Y${mm(y2)}D01*\n`;

test("stitches shuffled strokes into the board, flattens arcs and finds cutouts", () => {
  // 40 x 30 board whose top-right corner is a 5 mm radius arc, with a 4 x 2 slot.
  const text =
    header +
    segment([40, 0], [0, 0]) +
    segment([0, 30], [35, 30]) +
    segment([0, 0], [0, 30]) +
    segment([40, 25], [40, 0]) +
    // counter-clockwise arc from (40,25) to (35,30) about (35,25), mode on its own line
    `X${mm(40)}Y${mm(25)}D02*\nG03*\nX${mm(35)}Y${mm(30)}I${mm(-5)}J0D01*\nG01*\n` +
    segment([10, 10], [14, 10]) +
    segment([14, 12], [10, 12]) +
    segment([14, 10], [14, 12]) +
    segment([10, 12], [10, 10]) +
    "M02*\n";
  const contours = outlineContours(text);
  assert.equal(contours.length, 2);
  const board = pickBoard(contours);
  const cornerArea = 25 - (Math.PI * 25) / 4;
  assert.ok(Math.abs(board.area - (1200 - cornerArea)) < 0.05, `area ${board.area}`);
  assert.deepEqual(board.bounds, { minX: 0, maxX: 40, minY: 0, maxY: 30 });
  const arcPoint = board.points.find(([x, y]) => x > 35 && x < 40 && y > 25 && y < 30);
  assert.ok(arcPoint && Math.abs(Math.hypot(arcPoint[0] - 35, arcPoint[1] - 25) - 5) < 1e-6);

  const outline = boardOutline(text);
  assert.ok(signedArea(outline.outer) > 0, "outer is counter-clockwise");
  assert.equal(outline.holes.length, 1);
  assert.ok(signedArea(outline.holes[0]) < 0, "holes are clockwise");
  assert.ok(Math.abs(Math.abs(signedArea(outline.holes[0])) - 8) < 1e-9);
});

test("an outline drawn twice is one board, and duplicated slots are one cutout", () => {
  const square = segment([0, 0], [10, 0]) + segment([10, 0], [10, 10]) + segment([10, 10], [0, 10]) + segment([0, 10], [0, 0]);
  const slot = segment([2, 2], [4, 2]) + segment([4, 2], [4, 3]) + segment([4, 3], [2, 3]) + segment([2, 3], [2, 2]);
  const contours = outlineContours(header + square + square + slot + slot + "M02*\n");
  assert.equal(contours.length, 4);
  assert.equal(contours[0].points.length, 4, "a closed loop stops instead of going round again");
  const board = pickBoard(contours);
  assert.equal(boardCutouts(contours, board).length, 1);
});

test("pickBoard prefers the loop matching a stated board size over a sheet border", () => {
  const sheet = segment([-100, -100], [200, -100]) + segment([200, -100], [200, 100]) + segment([200, 100], [-100, 100]) + segment([-100, 100], [-100, -100]);
  const board = segment([0, 0], [20, 0]) + segment([20, 0], [20, 15]) + segment([20, 15], [0, 15]) + segment([0, 15], [0, 0]);
  const text = header + sheet + board + "M02*\n";
  assert.equal(boardOutline(text).bounds.maxX, 200, "largest loop without a size");
  const picked = boardOutline(text, { width: 20, height: 15 });
  assert.deepEqual(picked.bounds, { minX: 0, maxX: 20, minY: 0, maxY: 15 });
  assert.equal(picked.holes.length, 0);
  assert.deepEqual(gerberExtents(text), { minX: -100, maxX: 200, minY: -100, maxY: 100 });
});

const box = (x0, y0, x1, y1) => segment([x0, y0], [x1, y0]) + segment([x1, y0], [x1, y1]) + segment([x1, y1], [x0, y1]) + segment([x0, y1], [x0, y0]);

test("without a size, what lies on the board tells it from a drawing sheet", () => {
  // the sheet's double border, its title block and a 20 x 15 board with a slot
  const text = header + box(-100, -100, 200, 100) + box(-98, -98, 198, 98) + box(100, -98, 198, -60) + box(0, 0, 20, 15) + box(5, 5, 8, 7) + "M02*\n";
  const contours = outlineContours(text);
  const pads = [[1, 1], [19, 14], [10, 9], [-0.3, 7]]; // one pad hangs over the edge (castellated)
  assert.deepEqual(pickBoard(contours, { around: pads }).bounds, { minX: 0, maxX: 20, minY: 0, maxY: 15 });
  assert.equal(boardOutline(text, { around: pads }).holes.length, 1, "its slot stays its cutout");
  assert.equal(pickBoard(contours, { around: [] }), contours[0], "nothing on the board: the largest loop, as before");
  assert.equal(pickBoard(contours, { around: [[1, 1], [500, 500]] }), contours[0], "a point outside every loop decides nothing");
  assert.deepEqual(pickBoard(contours, { width: 296, height: 196, around: pads }).bounds.maxX, 198, "a stated size comes first");
});

test("where it is not plain that there is a sheet, it is the largest loop, as ever", () => {
  const circle = (cx, cy, r) => Array.from({ length: 24 }, (_, i) => [cx + r * Math.cos((i * Math.PI) / 12), cy + r * Math.sin((i * Math.PI) / 12)]).map((p, i, all) => segment(p, all[(i + 1) % 24])).join("");
  // an aluminum LED board: its one drill hole is drawn on the outline layer as well
  const led = outlineContours(header + box(0, 0, 40, 30) + circle(20, 15, 1.6) + "M02*\n");
  assert.equal(led.length, 2);
  assert.equal(pickBoard(led, { around: [[20, 15]] }), led[0], "one hole");
  assert.equal(pickBoard(led, { around: [[20, 15], [2, 2], [38, 28]] }), led[0], "and with its pads");
  // a panel of one: rails around a board whose edge is drawn, nothing on the rails
  const panel = outlineContours(header + box(0, 0, 30, 34) + box(5, 5, 25, 29) + "M02*\n");
  assert.equal(pickBoard(panel, { around: [[6, 6], [24, 28], [15, 15]] }), panel[0]);
  // pads in one corner of a loop say little about it
  const corner = outlineContours(header + box(0, 0, 300, 200) + box(10, 10, 110, 90) + "M02*\n");
  assert.equal(pickBoard(corner, { around: [[12, 12], [14, 13], [13, 15]] }), corner[0]);
});

test("a copper layer's flashes are its pads, the coordinates modal", () => {
  assert.deepEqual(flashPoints(`${header}X${mm(1)}Y${mm(2)}D03*\nX${mm(3)}D03*\nX${mm(9)}Y${mm(9)}D02*\nX${mm(8)}D01*\nY${mm(4)}D03*\nM02*\n`), [[1, 2], [3, 2], [8, 4]]);
});

test("a frame's window with loose boards in it is not the board", () => {
  const text = header + box(0, 0, 100, 60) + box(5, 5, 95, 55) + box(10, 10, 40, 50) + box(50, 10, 80, 50) + "M02*\n";
  const contours = outlineContours(text);
  const pads = [[12, 12], [30, 40], [52, 12], [70, 40]];
  assert.equal(pickBoard(contours, { around: pads }), contours[0], "two boards in a frame: the frame");
});

test("a loop inside a cutout is no second cutout", () => {
  const text = header + box(0, 0, 30, 30) + box(5, 5, 25, 25) + box(6, 6, 24, 24) + box(7, 7, 23, 23) + "M02*\n";
  const outline = boardOutline(text);
  assert.equal(outline.holes.length, 1);
  const area = signedArea(outline.outer) - outline.holes.reduce((sum, hole) => sum + Math.abs(signedArea(hole)), 0);
  assert.equal(Math.round(area), 500, "900 less the 400 of the one cutout, not less than nothing");
});

test("a KiCad plot with the drawing sheet is read by its Profile strokes alone", () => {
  // As KiBot plots Edge.Cuts by default: the sheet's border and title block with plain
  // apertures, the board with `.AperFunction,Profile` ones. No board size to go by.
  const sheet = segment([0, 0], [420, 0]) + segment([420, 0], [420, -297]) + segment([420, -297], [0, -297]) + segment([0, -297], [0, 0]) +
    segment([10, -10], [410, -10]) + segment([410, -10], [410, -287]) + segment([410, -287], [10, -287]) + segment([10, -287], [10, -10]);
  const board = segment([100, -100], [130, -100]) + segment([130, -100], [130, -116]) + segment([130, -116], [100, -116]) + segment([100, -116], [100, -100]);
  const text = "%FSLAX46Y46*%\n%MOMM*%\n%ADD10C,0.1*%\n%TA.AperFunction,Profile*%\n%ADD11C,0.05*%\n%TD*%\n" +
    "D10*\nG01*\n" + sheet + "G36*\nX0Y0D02*\nX1000000Y0D01*\nX0Y1000000D01*\nG37*\n" + "D11*\n" + board + "D10*\n" + segment([5, -5], [6, -6]) + "M02*\n";
  const outline = boardOutline(text);
  assert.deepEqual(outline.bounds, { minX: 100, maxX: 130, minY: -116, maxY: -100 });
  assert.equal(outline.holes.length, 0);
  assert.equal(outlineContours(text).length, 1);
  assert.equal(profileOnly(text).includes("X420000000"), false, "the sheet's draws and moves are dropped");
  assert.deepEqual(gerberExtents(profileOnly(text)), { minX: 100, maxX: 130, minY: -116, maxY: -100 });
  assert.equal(profileOnly(header + board), header + board, "no Profile aperture: unchanged");
});

test("reads the KiCad demo Edge_Cuts export", () => {
  const text = readFileSync(
    new URL("../fixtures/pic_programmer/base/pic_programmer-Edge_Cuts.gbr", import.meta.url),
    "utf8",
  );
  const outline = boardOutline(text);
  assert.ok(outline);
  assert.equal(outline.holes.length, 0);
  assert.ok(Math.abs(outline.bounds.minX - 73.66) < 1e-6 && Math.abs(outline.bounds.maxY + 40.64) < 1e-6);
  assert.equal(boardOutline("%FSLAX46Y46*%\n%MOMM*%\nM02*\n"), null);
});

test("ringsToGerber round-trips through boardOutline", () => {
  const outer = [[0, 0], [20, 0], [20, 10], [0, 10]];
  const hole = [[5, 3], [8, 3], [8, 6], [5, 6]];
  const text = ringsToGerber([outer, hole]);
  assert.match(text, /^%FSLAX46Y46\*%/);
  assert.match(text, /%ADD10C,0\.010000\*%/);
  const outline = boardOutline(text);
  assert.ok(outline);
  assert.deepEqual(outline.bounds, { minX: 0, maxX: 20, minY: 0, maxY: 10 });
  assert.equal(outline.holes.length, 1);
  assert.equal(ringsToGerber([]).trim().split("\n").at(-1), "M02*");
});
