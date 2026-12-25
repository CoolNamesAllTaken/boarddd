// boarddd/boardview: elements by hand. Text goes in as text, never as HTML: names come from files.
import { netLabel, netParts } from './model.js';

const NS = 'http://www.w3.org/2000/svg';

/** An element: h('button', { class, title, on: { click }, ... }, ...children). A property that is null or false is left out. */
export function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value == null || value === false) continue;
    if (key === 'on') for (const [name, fn] of Object.entries(value)) node.addEventListener(name, fn);
    else if (key === 'data') Object.assign(node.dataset, value);
    else if (key === 'text') node.textContent = value;
    else node.setAttribute(key, value === true ? '' : String(value));
  }
  node.append(...children.flat().filter((c) => c != null && c !== false));
  return node;
}

const ICONS = {
  layers: 'M12 3l9 5-9 5-9-5zM3 12.5l9 5 9-5M3 17l9 5 9-5',
  measure: 'M3 16L16 3l5 5L8 21zM7 12l2 2M10 9l3 3M13 6l2 2',
  fit: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  list: 'M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01',
  search: 'M16 16l5 5M4.5 11a6.5 6.5 0 1 0 13 0a6.5 6.5 0 1 0-13 0',
  zoom: 'M12 3v4M12 17v4M3 12h4M17 12h4M7 12a5 5 0 1 0 10 0a5 5 0 1 0-10 0',
  close: 'M6 6l12 12M18 6L6 18',
  link: 'M14 4h6v6M20 4l-9 9M18 14v6H4V6h6',
};
export function icon(name) {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'bdv-i');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(NS, 'path');
  path.setAttribute('d', ICONS[name]);
  svg.append(path);
  return svg;
}

/** A net's name as pieces of text, the overlined part marked. */
export const netText = (name) => netParts(netLabel(name)).map((p) => (p.over ? h('span', { class: 'bdv-over', text: p.text }) : p.text));

export const button = (props, ...children) => h('button', { type: 'button', ...props, 'aria-label': props.title && !props['aria-label'] ? props.title : props['aria-label'] }, ...children);
