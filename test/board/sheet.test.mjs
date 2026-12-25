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

test('without copper nothing overrules the largest loop: a few holes may all lie in one cutout', () => {
  const at = (v) => Math.round(v * 1e6);
  const box = (x0, y0, x1, y1) => `X${at(x0)}Y${at(y0)}D02*\nX${at(x1)}Y${at(y0)}D01*\nX${at(x1)}Y${at(y1)}D01*\nX${at(x0)}Y${at(y1)}D01*\nX${at(x0)}Y${at(y0)}D01*\n`;
  const edge = { name: 'b-Edge_Cuts.gbr', text: `%TF.FileFunction,Profile,NP*%\n%FSLAX46Y46*%\n%MOMM*%\n%ADD10C,0.05*%\nD10*\nG01*\n${box(0, 0, 60, 40)}${box(10, 10, 20, 20)}M02*\n` };
  const drill = { name: 'b-NPTH.drl', text: 'M48\nMETRIC\nT1C1.000\n%\nG90\nT1\nX10.0Y10.0\nX20.0Y20.0\nX10.0Y20.0\nM30\n' };
  const { outline } = readFabFiles(null, [edge, drill]);
  assert.equal(Math.max(...outline.board.map((p) => p[0])), 60);
  assert.equal(outline.cutouts.length, 1);
});
