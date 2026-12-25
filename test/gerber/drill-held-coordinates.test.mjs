import assert from "node:assert/strict";
import test from "node:test";

import { parseExcellon } from "../../src/gerber/drills.js";

// Altium writes a coordinate only when it changes, over a slot and a tool change too. The same file and the same
// holes stand in python/tests/io/test_excellon.py (HELD).
const HELD =
  "M48\n;FILE_FORMAT=2:5\nMETRIC,LZ\n;TYPE=PLATED\nT1F00S00C0.300\nT2F00S00C1.000\n%\nT01\nX01Y02\nX03\nY04\nT02\nX05\nY06G85X07\nY08\nG00X01\nM15\nG01Y09\nM16\nG05\nX02\nM30\n";
const HOLES = [
  [1, 2, null, null, 0.3], [3, 2, null, null, 0.3], [3, 4, null, null, 0.3], [5, 4, null, null, 1],
  [5, 6, 7, 6, 1], [7, 8, null, null, 1], [1, 8, 1, 9, 1], [2, 9, null, null, 1],
];

test("a coordinate left out is the last one given, over a slot and a tool change too", () => {
  assert.deepEqual(parseExcellon(HELD).map((h) => [h.x, h.y, h.x2, h.y2, h.diameter]), HOLES);
});

test("a coordinate nobody gave yet is no hole", () => {
  const text = "M48\nMETRIC\nT1C0.3\n%\nT1\nX5.0\nX1.0Y2.0\nX3.0\nM30\n";
  assert.deepEqual(parseExcellon(text).map((h) => [h.x, h.y]), [[1, 2], [3, 2]]);
});
