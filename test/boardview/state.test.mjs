import test from 'node:test';
import assert from 'node:assert/strict';
import { formatBoardState, LINK_KEYS, parseBoardState, SWITCHES } from '../../src/boardview/state.js';

test('a fresh board has an empty link', () => {
  assert.deepEqual(formatBoardState({ side: 'top', look: 'real', layers: null, show: { ...SWITCHES }, region: null }), {});
  assert.deepEqual(parseBoardState({}), { part: null, pad: null, net: null, side: null, look: 'real', layers: null, show: { ...SWITCHES }, region: null, list: null, dim: '2d', apart: 0 });
});

test('a state comes back from its link', () => {
  const state = { part: 'U1', pad: '33', net: null, side: 'bottom', look: 'xray', layers: ['F.Cu', 'In1.Cu'], show: { ...SWITCHES, silk: false, paste: true, pin1: false }, region: { cx: 5.25, cy: 7.5, w: 12 }, list: 'nets', dim: '3d', apart: 0.5 };
  const link = formatBoardState(state);
  assert.ok(Object.keys(link).every((k) => LINK_KEYS.includes(k)));
  assert.deepEqual(parseBoardState(new URLSearchParams(new URLSearchParams(link).toString())), state);
  assert.deepEqual(parseBoardState(formatBoardState({ net: '/SPI,+/~{CS}&x', layers: [] })).net, '/SPI,+/~{CS}&x');
  assert.deepEqual(parseBoardState(formatBoardState({ layers: [] })).layers, []);
});

test('the paste is on, off, or by itself', () => {
  for (const [paste, link] of [[true, { with: 'paste' }], [false, { off: 'paste' }], [null, {}]]) {
    assert.deepEqual(formatBoardState({ show: { ...SWITCHES, paste } }), link);
    assert.equal(parseBoardState(link).show.paste, paste);
  }
});

test('a part comes before a net; nonsense is left out', () => {
  assert.deepEqual(formatBoardState({ part: 'C1', net: 'GND' }), { part: 'C1' });
  const s = parseBoardState({ part: 'C1', net: 'GND', side: 'left', look: '<b>', off: 'mask,evil,paste', with: 'names,copper', z: '1,2,x', dim: '4d', apart: 'far' });
  assert.deepEqual(s, { part: 'C1', pad: null, net: null, side: null, look: 'real', layers: null, show: { ...SWITCHES, mask: false, paste: false, names: true }, region: null, list: null, dim: '2d', apart: 0 });
  assert.equal(parseBoardState({ part: 'x'.repeat(400) }).part, null);
  assert.equal(parseBoardState(null).part, null);
});
