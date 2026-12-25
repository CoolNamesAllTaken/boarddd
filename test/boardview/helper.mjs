// The open demo board (KiCad's RoyalBlue54L-Feather) as the viewer gets it, and a board file (zip) of it.
import { readFileSync } from 'node:fs';
import { boardFromGerbers } from '../../src/boardview/data.js';

const at = (path) => new URL(`../../fixtures/royalblue54L_feather/${path}`, import.meta.url);
export const FILES = ['Edge_Cuts.gbr', 'F_Cu.gbr', 'B_Cu.gbr', ...[1, 2, 3, 4, 5, 6].map((i) => `In${i}_Cu.gbr`),
  ...['F', 'B'].flatMap((s) => ['Mask', 'Silkscreen', 'Paste'].map((k) => `${s}_${k}.gbr`)), 'PTH.drl', 'NPTH.drl'];
export const fab = () => FILES.map((name) => ({ name: `RoyalBlue54L-Feather-${name}`, text: readFileSync(at(`fab/RoyalBlue54L-Feather-${name}`), 'utf8') }));
export const components = () => JSON.parse(readFileSync(at('board.json'), 'utf8')).components;
let kept = null;
export const royalBlue = () => (kept ??= boardFromGerbers(fab(), { name: 'RoyalBlue54L Feather', parts: components() }));

const TABLE = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (bytes) => { let c = 0xffffffff; for (const b of bytes) c = TABLE[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
/** A zip with the entries stored as they are: { path: text }. */
export function zip(entries) {
  const parts = []; const central = []; let offset = 0;
  for (const [path, text] of Object.entries(entries)) {
    const name = Buffer.from(path); const data = Buffer.from(text); const sum = crc(data);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt32LE(sum, 14); head.writeUInt32LE(data.length, 18); head.writeUInt32LE(data.length, 22); head.writeUInt16LE(name.length, 26);
    const dir = Buffer.alloc(46);
    dir.writeUInt32LE(0x02014b50, 0); dir.writeUInt16LE(20, 4); dir.writeUInt16LE(20, 6); dir.writeUInt32LE(sum, 16); dir.writeUInt32LE(data.length, 20); dir.writeUInt32LE(data.length, 24); dir.writeUInt16LE(name.length, 28); dir.writeUInt32LE(offset, 42);
    parts.push(head, name, data); central.push(dir, name); offset += 30 + name.length + data.length;
  }
  const end = Buffer.alloc(22); const size = central.reduce((s, b) => s + b.length, 0); const n = Object.keys(entries).length;
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(n, 8); end.writeUInt16LE(n, 10); end.writeUInt32LE(size, 12); end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...parts, ...central, end]));
}
/** The demo board as a server would write it. */
export function boardZip(data = royalBlue(), more = {}) {
  const files = { 'board.json': JSON.stringify({ name: data.name, outline: data.outline, holes: data.holes, thickness_mm: 1.6, colors: { mask: 'blue' } }), 'nets.json': JSON.stringify(data.copper), 'parts.json': JSON.stringify(data.parts) };
  for (const side of ['top', 'bottom']) for (const [key, text] of Object.entries(data.faces[side].layers)) if (text) files[`${side}/${key}.gbr`] = text;
  return zip({ ...files, ...more });
}
