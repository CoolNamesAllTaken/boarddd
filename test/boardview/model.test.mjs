import test from 'node:test';
import assert from 'node:assert/strict';
import { boardData } from '../../src/boardview/data.js';
import { boardModel, netLabel, netParts } from '../../src/boardview/model.js';
import { royalBlue } from './helper.mjs';

const model = boardModel(royalBlue());
const ring = (x, y, w, h) => [[x - w / 2, y - h / 2], [x + w / 2, y - h / 2], [x + w / 2, y + h / 2], [x - w / 2, y + h / 2]];
const pad = (ref, number, net, x, y, w = 1, h = 1, layers = ['F.Cu']) => ({ at: [x, y], ref, number, net, layers, polygons: [ring(x, y, w, h)] });
/** Two layers: U1 (3 pads) on top, a track from it, a pour with a window on the bottom, D1 below. */
const small = boardModel(boardData({
  outline: { board: [[0, 0], [40, 0], [40, 20], [0, 20]] },
  copper: {
    layers: ['F.Cu', 'B.Cu'],
    pads: [pad('U1', '1', '/A', 5, 5), pad('U1', '2', 'GND', 7, 5), pad('U1', '10', 'GND', 9, 5), pad('U1', '2', 'GND', 7, 7, 3, 1), pad('D1', '1', '/A', 25, 5, 1, 1, ['B.Cu']), pad('D1', '2', 'GND', 28, 5, 1, 1, ['B.Cu'])],
    tracks: [{ layer: 'F.Cu', net: '/A', width: 0.2, start: [5, 5], end: [5, 15] }, { layer: 'F.Cu', net: '/A', width: 0.2, start: [5, 15], end: [25, 15] }],
    vias: [{ at: [25, 15], diameter: 0.6, drill: 0.3, net: '/A', span: ['F.Cu', 'B.Cu'] }],
    zones: [{ layer: 'B.Cu', net: 'GND', fill: [{ outline: [[1, 1], [39, 1], [39, 19], [1, 19]], holes: [ring(25, 10, 6, 14)] }] }],
  },
  parts: [
    { ref: 'U1', value: 'AMP', mpn: 'X1', side: 'top', x: 7, y: 5, rotation: 90, box: [-1, -3, 4, 3], pads: {} },
    { ref: 'D1', value: '1N4148', note: 'by hand', side: 'bottom', x: 26.5, y: 5, rotation: 0, box: [-2.5, -1, 2.5, 1] },
    { ref: 'PCB1', value: 'edge', side: 'top', x: 20, y: 10, box: [-20, -10, 20, 10] },
  ],
}));

test('names a person reads', () => {
  assert.equal(netLabel('/SPI_MISO'), 'SPI_MISO');
  assert.equal(netLabel('/mcu/USB_D+'), '/mcu/USB_D+');
  assert.equal(netLabel('Net-(U1-NTC)'), 'U1 · NTC');
  assert.equal(netLabel('Net-(D3-Pad2)'), 'D3 · 2');
  assert.equal(netLabel('Net-(U1-P1.00{slash}XL1)'), 'U1 · P1.00/XL1');
  assert.equal(netLabel('unconnected-(U2-DIO3-Pad9)'), 'U2 · pin 9, not connected');
  assert.deepEqual(netParts('~{CS}_A'), [{ text: 'CS', over: true }, { text: '_A', over: false }]);
  assert.deepEqual(netParts('<b>'), [{ text: '<b>', over: false }]);
});

test('every part of the demo board has its pads and a place', () => {
  assert.equal(model.parts.length, 71);
  const noPlace = model.parts.filter((p) => !p.bounds).map((p) => p.ref);
  assert.ok(noPlace.every((ref) => !model.pads(ref).length), `${noPlace}`);
  assert.deepEqual(model.parts.slice(0, 3).map((p) => p.ref), ['AE1', 'C1', 'C2'].filter((r) => model.part(r)).concat('C3').slice(0, 3));
});

test('a net: its pads, tracks, vias, layers and length, and where it goes', () => {
  const a = small.net('/A');
  assert.equal(a.length, 30);
  assert.deepEqual([a.pads.length, a.tracks.length, a.vias.length], [2, 2, 1]);
  assert.deepEqual([...a.layers], ['F.Cu', 'B.Cu']);
  assert.deepEqual(small.goesTo('/A').map((g) => [g.ref, g.numbers]), [['D1', ['1']], ['U1', ['1']]]);
  assert.deepEqual(small.goesTo('GND').map((g) => [g.ref, g.numbers]), [['D1', ['2']], ['U1', ['2', '10']]]);
  assert.deepEqual(small.goesTo('nothing'), []);
  assert.equal(small.net('GND').padCount, 3, 'U1 pad 2 is there twice');
  assert.deepEqual(small.netBounds('/A'), { minX: 4.5, maxX: 25.5, minY: 4.5, maxY: 15 });
  const gnd = model.goesTo('GND');
  assert.ok(gnd.length > 20 && gnd.every((g) => g.numbers.length));
});

test('what lies at a point: a pad before a track before an area, on the layers in view', () => {
  assert.equal(small.copperAt(5, 5, ['F.Cu', 'B.Cu']).kind, 'pad');
  assert.deepEqual([small.copperAt(5, 10, ['F.Cu', 'B.Cu']).kind, small.copperAt(5, 10, ['F.Cu', 'B.Cu']).net], ['track', '/A']);
  assert.equal(small.copperAt(5, 10, ['B.Cu']).kind, 'zone');
  assert.equal(small.copperAt(25, 15.1, ['B.Cu']).kind, 'via');
  assert.equal(small.copperAt(23, 9, ['F.Cu', 'B.Cu']), null, 'a window in the pour is no copper');
  assert.equal(small.copperAt(5.3, 10, ['F.Cu'], 0.3).net, '/A', 'within reach of a finger');
  assert.equal(small.copperAt(5.3, 10, ['F.Cu']), null);
});

test('the part at a point: on that side, by its own box, not the whole board', () => {
  assert.equal(small.partAt(7, 5, 'top').ref, 'U1');
  assert.equal(small.partAt(7, 5, 'bottom'), null);
  assert.equal(small.partAt(20, 18, 'top'), null, 'PCB1 is the board itself');
  assert.equal(small.part('PCB1').ref, 'PCB1');
  assert.deepEqual(small.part('U1').bounds, { minX: 4, maxX: 10, minY: 4, maxY: 9 });
});

test('pin 1: the point given, else pad 1; its corner turned over on the bottom; only where it matters', () => {
  assert.deepEqual(small.part('U1').pin1, [5, 5]);
  assert.equal(small.pin1Corner('U1'), 'bottom left');
  assert.equal(small.pin1Corner('D1'), 'left');
  assert.equal(small.pin1Corner('D1', { flip: true }), 'right');
  assert.equal(small.part('U1').polar, true);
  assert.equal(small.part('D1').polar, true, 'a diode has two pads that differ');
  assert.equal(model.part('C1').polar, false);
  assert.equal(small.pin1Corner('PCB1'), '');
  const given = boardModel(boardData({ parts: [{ ref: 'U9', x: 0, y: 0, pin1: null }], copper: { layers: ['F.Cu'], pads: [pad('U9', '1', 'X', 0, 0)] } }));
  assert.equal(given.part('U9').pin1, null, 'null: whoever wrote the list looked and could not tell');
});

test('two pads: marked unless the reference says it goes either way and no word speaks against it', () => {
  const polar = (ref, more = {}, numbers = ['1', '2']) => boardModel(boardData({ parts: [{ ref, x: 0, y: 0, ...more }], copper: { layers: ['F.Cu'], pads: numbers.map((n, i) => pad(ref, n, 'X', i * 2, 0)) } })).part(ref).polar;
  for (const [ref, more] of [['C1', { footprint: 'Capacitor_Tantalum_SMD:CP_EIA-3216-18_Kemet-A' }], ['C1', { footprint: 'CP_Elec_6.3x7.7' }], ['C1', { value: '100uF tantalum' }],
    ['C1', { footprint: 'CAP-SMD_L3.2-W1.6-RD' }], ['C1', { footprint: 'CASE-A_3216' }], ['C1', { footprint: 'CAP-SMD_BD6.3-L6.6-W6.6' }], ['C1', { description: 'Capacitor 100uF 16V' }],
    ['C1', { value: 'C', footprint: 'CASE-B_3528' }], ['C1', { description: 'Polarized capacitor' }], ['C1', { description: 'Supercap 5.5 V' }], ['L1', { footprint: 'LED_0603_1608Metric' }], ['D1'], ['VD1'], ['DS1'], ['ESD1'], ['Z1'], ['PD1'], ['LED3'], ['BT1'], ['J2'], ['BZ1'], ['U7']]) {
    assert.equal(polar(ref, more), true, `${ref} ${JSON.stringify(more ?? '')}`);
  }
  for (const [ref, more] of [['R1', { value: '10k' }], ['C1', { value: '100nF', footprint: 'C_0402_1005Metric' }], ['C1', { footprint: 'C0603' }], ['C1', { footprint: 'Capacitor_THT:C_Disc_D5.0mm_W2.5mm_P5.00mm' }], ['C1', { description: '47 pF 25V Ceramic Capacitor C0G, NP0 0201' }], ['C1', { description: 'non-polarized capacitor' }], ['L1'], ['FB2'], ['Y1'], ['SW1'], ['TP3'], ['TH1'], ['JP1']]) {
    assert.equal(polar(ref, more), false, `${ref} ${JSON.stringify(more ?? '')}`);
  }
  assert.equal(polar('R1', {}, ['A', 'K']), true, 'its pads say it');
  assert.equal(polar('C1', { value: '100uF' }), null, 'nothing to tell by');
  const light = boardModel(boardData({ parts: [{ ref: 'U1', x: 0, y: 0, box: [-1, -1, 1, 1], pin1: [1, 1], pads: { 1: 'A', 2: 'B', 3: 'C' } }, { ref: 'R1', x: 0, y: 0, pads: { 1: 'A', 2: 'B' } }] }));
  assert.deepEqual([light.part('U1').polar, light.part('R1').polar], [true, false], 'without the copper the list names the pads');
  assert.equal(polar('D1', { polar: false }), false, 'the list knows better');
  assert.equal(polar('R1', {}, ['1', '1']), false, 'one pad in two pieces');
});

test('a name made to keep a pattern busy is read in no time', () => {
  const t = performance.now();
  for (const name of [`unconnected-(${'-Pad'.repeat(100_000)}`, `unconnected-(${'-Pad'.repeat(100_000)}x)y`, `Net-(${'-Pad'.repeat(100_000)}`, '/'.repeat(200_000), '~{'.repeat(200_000), '{slash'.repeat(100_000)]) netParts(netLabel(name));
  assert.ok(performance.now() - t < 1000);
});

test('the box of a part on the bottom is turned over, then turned', () => {
  const of = (side) => boardModel(boardData({ parts: [{ ref: 'J1', side, x: 10, y: 10, rotation: 90, box: [-1, -2, 1, 6] }] })).part('J1').bounds;
  const near = (b) => Object.fromEntries(Object.entries(b).map(([k, v]) => [k, Math.round(v * 1e6) / 1e6]));
  assert.deepEqual(near(of('top')), { minX: 4, maxX: 12, minY: 9, maxY: 11 });
  assert.deepEqual(near(of('bottom')), { minX: 8, maxX: 16, minY: 9, maxY: 11 });
});

test('a number that is there twice is its largest pad', () => {
  assert.deepEqual(small.pad('U1', 2).at, [7, 7]);
  assert.equal(small.pad('U1', '3'), null);
});

test('the same parts: one group per part number or value, and package', () => {
  const g = model.same('C1');
  assert.ok(g.length > 3 && g.every((p) => p.value === g[0].value && p.package === g[0].package));
  assert.equal(model.groups.flat().length, 71);
  const bare = boardModel(boardData({ parts: [{ ref: 'R1' }, { ref: 'R2' }] }));
  assert.equal(bare.groups.length, 2, 'without a value nothing says that two are the same');
});

test('search: a reference first, then values, part numbers, nets', () => {
  assert.equal(model.search('c1').parts[0].ref, 'C1');
  assert.ok(model.search('100n').parts.every((p) => /100n/i.test(p.value)));
  assert.equal(small.search('x1').parts[0].ref, 'U1');
  assert.deepEqual(small.search('by hand').parts.map((p) => p.ref), ['D1']);
  assert.equal(model.search('gnd').nets[0].name, 'GND');
  assert.deepEqual(model.search('  '), { parts: [], nets: [] });
  assert.deepEqual(model.search('zzzz'), { parts: [], nets: [] });
});
