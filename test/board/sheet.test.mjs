import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readFabFiles } from '../../src/board/index.js';
import { copperFromGerbers } from '../../src/copper/index.js';

// RoyalBlue54L-Feather as plotted with its drawing sheet on Edge.Cuts, and no job file to say how large the board is.
const fab = new URL('../../fixtures/royalblue54L_feather/fab/', import.meta.url);
const sheet = new URL('../../fixtures/generated/outline/sheet/RoyalBlue54L-Feather-Edge_Cuts.gbr', import.meta.url);
const read = (name) => ({ name: `RoyalBlue54L-Feather-${name}`, text: readFileSync(name === 'Edge_Cuts.gbr' ? sheet : new URL(`RoyalBlue54L-Feather-${name}`, fab), 'utf8') });

test('the solid is the board, not the sheet it was drawn on', () => {
  const { outline } = readFabFiles(null, ['Edge_Cuts.gbr', 'F_Cu.gbr', 'PTH.drl', 'NPTH.drl'].map(read));
  const xs = outline.board.map((p) => p[0]);
  assert.ok(Math.abs(Math.max(...xs) - Math.min(...xs) - 58.42) < 0.01);
});

test('plane coverage is of the board, never negative', () => {
  const { planes, warnings } = copperFromGerbers(['Edge_Cuts.gbr', 'F_Cu.gbr', 'B_Cu.gbr', 'PTH.drl'].map(read));
  assert.equal(planes.find((p) => p.layer === 'F.Cu' && p.net === 'GND').coverage, 0.4618, 'as with the job file');
  assert.ok(planes.every((p) => p.coverage >= 0 && p.coverage <= 1));
  assert.deepEqual(warnings, []);
});
