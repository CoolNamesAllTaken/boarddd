// boarddd/boardview: what a viewer shows, as short strings a page keeps in its own address: a link opens the same part,
// pad or net, on the same side. Pure. The viewer itself stores nothing.
//
//   part=U1  pad=33   the part, one of its pads
//   net=/SPI_MISO     a net on its own
//   side=bottom       absent: the side the part is on, without a part the top; side=top: a bottom part seen through the board
//   look=xray         absent: the real board
//   on=F.Cu,B.Cu      X-ray: the copper layers on show; absent: every one; -: none
//   off=mask,silk     what is switched off (FACE_LAYERS, pin1, parts); names, cover: `with=names`; the paste: `with=paste`, `off=paste`, or
//                     neither: by itself (view.js: while the parts are off)
//   z=cx,cy,w         the area on show (view2d formatRegion); absent: the whole board
//   list=nets         the list of nets beside the board; absent: the parts
//   dim=3d            in 3D; apart=0.5: its layers taken apart (0..1), in the X-ray
import { formatRegion, formatSlider, parseRegion, parseSlider } from '../view2d/viewstate.js';

export const LINK_KEYS = Object.freeze(['part', 'pad', 'net', 'side', 'look', 'on', 'off', 'with', 'z', 'list', 'dim', 'apart']);
/** What can be switched, and whether it is on at first; null: by itself, until somebody says so. */
export const SWITCHES = Object.freeze({ copper: true, holes: true, mask: true, silk: true, paste: null, pin1: true, names: false, parts: true, cover: false });

const text = (v) => (typeof v === 'string' && v && v.length <= 300 ? v : null);
const words = (v) => (text(v) ? v.split(',').map((w) => w.trim()).filter(Boolean) : null);

/** A state as { key: string }, only what differs from a freshly opened board. */
export function formatBoardState(s = {}) {
  const out = {};
  if (s.part) { out.part = s.part; if (s.pad) out.pad = String(s.pad); } else if (s.net) out.net = s.net;
  if (s.side === 'bottom') out.side = 'bottom';
  if (s.look === 'xray') out.look = 'xray';
  if (Array.isArray(s.layers)) out.on = s.layers.join(',') || '-';
  const off = Object.keys(SWITCHES).filter((k) => SWITCHES[k] !== false && s.show?.[k] === false);
  const extra = Object.keys(SWITCHES).filter((k) => !SWITCHES[k] && s.show?.[k] === true);
  if (off.length) out.off = off.join(',');
  if (extra.length) out.with = extra.join(',');
  const z = formatRegion(s.region);
  if (z) out.z = z;
  if (s.list === 'nets') out.list = 'nets';
  if (s.dim === '3d') out.dim = '3d';
  const apart = formatSlider(s.apart, s.apart > 0);
  if (apart) out.apart = apart;
  return out;
}

/** The state in a link's parameters (URLSearchParams or an object); what it doesn't know or can't read is left out. */
export function parseBoardState(params) {
  const get = (key) => (typeof params?.get === 'function' ? params.get(key) : params?.[key]) ?? null;
  const show = { ...SWITCHES };
  for (const k of words(get('off')) ?? []) if (k in SWITCHES && SWITCHES[k] !== false) show[k] = false;
  for (const k of words(get('with')) ?? []) if (k in SWITCHES && SWITCHES[k] !== true) show[k] = true;
  const part = text(get('part'));
  return {
    part, pad: part ? text(get('pad')) : null, net: part ? null : text(get('net')),
    side: ['top', 'bottom'].includes(get('side')) ? get('side') : null,
    look: get('look') === 'xray' ? 'xray' : 'real',
    layers: get('on') === '-' ? [] : words(get('on')),
    show,
    region: parseRegion(get('z')),
    list: get('list') === 'nets' ? 'nets' : null,
    dim: get('dim') === '3d' ? '3d' : '2d',
    apart: parseSlider(get('apart')) ?? 0,
  };
}
