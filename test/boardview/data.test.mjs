import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { boardData, boardFromGerbers, partCorners, readBoardZip } from '../../src/boardview/data.js';
import { boardZip, fab, royalBlue, zip } from './helper.mjs';

const round = (b) => Object.fromEntries(Object.entries(b).map(([k, v]) => [k, Math.round(v * 100) / 100]));

test('fab files: the board, its faces, holes, nets and parts', () => {
  const d = royalBlue();
  assert.deepEqual(round(d.bounds), { minX: 119.1, maxX: 177.52, minY: -116.41, maxY: -93.55 });
  assert.equal(d.parts.length, 71);
  assert.deepEqual(d.missing, {});
  assert.ok(d.faces.top.layers.copper && d.faces.bottom.layers.silk);
  assert.ok(d.holes.some((h) => h.plated) && d.holes.some((h) => !h.plated));
  assert.equal(d.faces.top.holes, d.holes);
  assert.equal(d.copper.layers.length, 8);
});

test('without a parts list, the parts are the references on the pads', () => {
  const d = boardFromGerbers(fab().filter((f) => /Edge|F_Cu|B_Cu|PTH/.test(f.name)));
  const u = d.parts.find((p) => p.ref === 'C1');
  assert.ok(u && u.side === 'top' && u.box);
  assert.equal(d.faces.top.missing.silk, 'No silkscreen in the files');
});

test('Gerbers without X2 attributes: a picture and copper, and it says that there are no names', () => {
  const bare = fab().filter((f) => !/Silk|Paste/.test(f.name)).map((f) => ({ ...f, text: f.text.replace(/^%T[ADFO].*\*%\r?\n/gm, '').replace(/^G04 #@!.*\r?\n/gm, '') }));
  const d = boardFromGerbers(bare, { name: 'bare' });
  assert.deepEqual(d.parts, []);
  assert.equal(d.missing.nets, 'No net names in the files');
  assert.equal(d.missing.parts, 'No parts in the files');
  assert.ok(d.copper.tracks.length > 100);
  assert.equal(Math.round((d.bounds.maxX - d.bounds.minX) * 100) / 100, 58.42);
});

test('a drawing sheet on the outline layer, no job file and no holes: the pads tell the board', () => {
  const files = fab().filter((f) => !/\.drl$/.test(f.name));
  const sheet = readFileSync(new URL('../../fixtures/generated/outline/sheet/RoyalBlue54L-Feather-Edge_Cuts.gbr', import.meta.url), 'utf8');
  // without the attribute that names the board's own strokes, as other tools write it
  files[0] = { ...files[0], text: sheet.replace(/%TA\.AperFunction,Profile\*%/g, '') };
  const d = boardFromGerbers(files);
  assert.equal(d.holes.length, 0);
  assert.equal(Math.round((d.bounds.maxX - d.bounds.minX) * 100) / 100, 58.42);
});

test('a board file opens to the same data', async () => {
  const d = royalBlue();
  const again = await readBoardZip(boardZip());
  assert.deepEqual(again.bounds, d.bounds);
  assert.deepEqual(again.parts, d.parts);
  assert.equal(again.colors.mask, 'blue');
  assert.equal(again.faces.bottom.layers.copper, d.faces.bottom.layers.copper);
  assert.equal(again.copper.pads.length, d.copper.pads.length);
  const buffer = await readBoardZip(boardZip().buffer);
  assert.equal(buffer.name, 'RoyalBlue54L Feather');
});

test('why something is missing is said in the server\'s words', async () => {
  const d = royalBlue();
  const board = { outline: d.outline, holes: d.holes, missing: { 'top/silk.gbr': 'The top silkscreen file is empty', 'nets.json': 'No nets could be read from the files', 'bottom/mask.gbr': 7 } };
  const seen = await readBoardZip(zip({ 'board.json': JSON.stringify(board), 'top/copper.gbr': d.faces.top.layers.copper }));
  assert.equal(seen.faces.top.missing.silk, 'The top silkscreen file is empty');
  assert.equal(seen.missing.nets, 'No nets could be read from the files');
  assert.equal(seen.faces.bottom.missing.mask, 'No soldermask in the files', 'no words: ours');
  assert.equal(seen.faces.top.missing.copper, undefined);
});

test('whether the files name the nets is taken from the copper, in three words only', async () => {
  const d = royalBlue();
  const seen = async (meta) => (await readBoardZip(zip({ 'board.json': JSON.stringify({ outline: d.outline }), 'nets.json': JSON.stringify({ ...d.copper, meta }) }))).netNames;
  assert.deepEqual([await seen({ names: 'geometry' }), await seen({ names: 'mixed' }), await seen({ names: 'x2' })], ['geometry', 'mixed', 'x2']);
  assert.deepEqual([await seen({}), await seen({ names: '<b>' }), await seen(null), d.netNames], [null, null, null, null], 'not said');
});

test('a file that is no board file, or a broken one, says so', async () => {
  await assert.rejects(readBoardZip(zip({ 'a.txt': 'x' })), /no board\.json/);
  await assert.rejects(readBoardZip(boardZip(undefined, { 'parts.json': '{' })), /parts\.json in the board file can't be read/);
  await assert.rejects(readBoardZip(new Uint8Array(40)), /ZIP/);
});

test('hand-made data: odd values are left out, never NaN', () => {
  const d = boardData({ outline: { board: [[0, 0], [10, 0], [10, 5]] }, parts: [{ ref: 'U1', x: 'a', y: 2, box: [0, 0, 1, 1], pin1: [null, 1] }, { value: 'no ref' }, { ref: 'R1', x: 1, y: 2, rotation: 90, box: [-1, -0.5, 1, 0.5] }] });
  assert.deepEqual(d.bounds, { minX: 0, maxX: 10, minY: 0, maxY: 5 });
  assert.equal(d.parts.length, 2);
  assert.equal(d.parts[0].box, null);
  assert.equal(d.parts[0].pin1, null);
  assert.deepEqual(partCorners(d.parts[1]).map((p) => p.map((v) => Math.round(v * 10) / 10)), [[1.5, 1], [1.5, 3], [0.5, 3], [0.5, 1]]);
  assert.equal(d.missing.nets, 'No nets in the files');
  assert.ok(boardData({}).bounds.maxX > 0, 'nothing at all still opens');
});
