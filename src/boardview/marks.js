// boarddd/boardview: what is drawn over the board: parts of one kind, the part chosen, its pad, pin 1, names.
import { visibleBounds } from '../view2d/math.js';

const d = (ring) => `M${ring.map((p) => p.join(',')).join('L')}Z`;

/** A ring pushed out by `by`, corner by corner from its center. */
function grown(ring, by) {
  const cx = ring.reduce((s, p) => s + p[0], 0) / ring.length;
  const cy = ring.reduce((s, p) => s + p[1], 0) / ring.length;
  return ring.map(([x, y]) => {
    const l = Math.hypot(x - cx, y - cy) || 1;
    const k = (l + by * Math.SQRT2) / l;
    return [cx + (x - cx) * k, cy + (y - cy) * k];
  });
}

/** Puts the marks on the stage. `state()` gives { side, part, pad, same, hot, pin1, names }. Returns { redraw() }. */
export function createMarks(stage, model, state) {
  const small = (p) => Math.min(p.bounds.maxX - p.bounds.minX, p.bounds.maxY - p.bounds.minY);
  let drawnAt = 0;

  const world = stage.addOverlay({
    space: 'world', className: 'bdv-marks',
    draw(g, ctx) {
      const s = state();
      const mm = ctx.mmPerPx();
      drawnAt = mm;
      const here = model.parts.filter((p) => p.bounds && p.side === s.side);
      for (const p of s.same) if (p.bounds && p !== s.part) ctx.svg('path', { d: d(p.ring), class: `bdv-same${p.side === s.side ? '' : ' is-far'}` }, g);
      if (s.hot?.bounds) ctx.svg('path', { d: d(s.hot.ring), class: 'bdv-hot' }, g);
      if (s.pin1) {
        for (const p of here) {
          if (!p.pin1 || !p.polar || !p.fitted) continue;
          // as large as the part allows, and to be seen: a dot smaller than 2.5 px is none
          const r = Math.max(Math.min(Math.max(small(p) * 0.08, 2.5 * mm), small(p) * 0.22, Math.max(0.2, 3.5 * mm)), 0.06);
          ctx.svg('circle', { cx: p.pin1[0], cy: p.pin1[1], r, class: 'bdv-pin1' }, g);
        }
      }
      if (s.names) {
        for (const p of here) {
          const w = p.bounds.maxX - p.bounds.minX;
          const h = p.bounds.maxY - p.bounds.minY;
          const size = Math.min(Math.max(w, h) / (p.ref.length * 0.66), Math.min(w, h) * 0.85, 1.6);
          if (size / mm < 6) continue;
          const [x, y] = [(p.bounds.minX + p.bounds.maxX) / 2, (p.bounds.minY + p.bounds.maxY) / 2];
          const k = size / 10;
          const spin = h > w * 1.3 ? ' rotate(-90)' : '';
          ctx.svg('text', { transform: `translate(${x} ${y}) scale(${ctx.flip ? -k : k} ${-k})${spin}`, y: 3.6, class: 'bdv-name' }, g).textContent = p.ref;
        }
      }
    },
  });
  // dots and names have a size on the screen too: drawn again when the zoom has changed enough
  const off = stage.on('view', () => {
    const mm = stage.mmPerPx();
    if (drawnAt && (mm > drawnAt * 1.25 || mm < drawnAt / 1.25)) world.invalidate();
  });

  const screen = stage.addOverlay({
    space: 'screen', className: 'bdv-chosen',
    draw(g, ctx) {
      const s = state();
      const p = s.part;
      if (!p?.bounds) return;
      const far = p.side === s.side ? '' : ' is-far';
      const ring = grown(p.ring.map(([x, y]) => ctx.toScreen(x, y)), 5);
      ctx.svg('path', { d: d(ring), class: 'bdv-frame-back' }, g);
      ctx.svg('path', { d: d(ring), class: `bdv-frame${far}` }, g);
      if (s.pad) {
        const [x, y] = ctx.toScreen(...s.pad.at);
        const r = Math.max(8, 0.35 / ctx.mmPerPx());
        ctx.svg('circle', { cx: x, cy: y, r, class: 'bdv-padring-back' }, g);
        ctx.svg('circle', { cx: x, cy: y, r, class: 'bdv-padring' }, g);
      }
      const seen = visibleBounds(ctx.view, ctx.width, ctx.height);
      if (p.bounds.maxX < seen.minX || p.bounds.minX > seen.maxX || p.bounds.maxY < seen.minY || p.bounds.minY > seen.maxY) return;
      const words = `${p.ref}  ${p.value}`.trim().slice(0, 28);
      const w = [...words].reduce((s, c) => s + (/[A-Z0-9]/.test(c) ? 9.4 : 7.4), 14);
      const xs = ring.map((q) => q[0]);
      const ys = ring.map((q) => q[1]);
      const [top, low] = [Math.min(...ys), Math.max(...ys)];
      const x = Math.min(Math.max((Math.min(...xs) + Math.max(...xs)) / 2, w / 2 + 4), ctx.width - w / 2 - 4);
      const y = top > 34 + 40 ? top - 15 : low < ctx.height - 90 ? low + 15 : Math.max(60, Math.min(ctx.height / 2, top + 20));
      const label = ctx.svg('g', { class: 'bdv-label' }, g);
      ctx.svg('rect', { x: x - w / 2, y: y - 11, width: w, height: 22, rx: 6 }, label);
      ctx.svg('text', { x, y: y + 4.6 }, label).textContent = words;
    },
  });

  return {
    redraw() { world.invalidate(); screen.invalidate(); },
    remove() { off(); world.remove(); screen.remove(); },
  };
}
