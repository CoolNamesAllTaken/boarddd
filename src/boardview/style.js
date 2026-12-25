// boarddd/boardview: the viewer's CSS. Every color is a variable a page may set on .bdv or above it; light at first, dark by
// the system's setting or [data-theme=dark] on the viewer or above it.
const DARK = `--bdv-bg: #15181c; --bdv-card: #1e2227; --bdv-fg: #eceef0; --bdv-muted: #a2abb4; --bdv-line: #343a41; --bdv-back: #2a2f35;
  --bdv-accent: #4aa3ff; --bdv-on: #1668b8; --bdv-hover: #2a3037;`;

export const BOARD_VIEW_CSS = `
:where(.bdv) { --bdv-bg: #f3f5f7; --bdv-card: #ffffff; --bdv-fg: #14181c; --bdv-muted: #59636e; --bdv-line: #d8dee4; --bdv-back: #dfe4e8;
  --bdv-accent: #0a69c9; --bdv-on: #0a69c9; --bdv-hover: #eaf2fb; --bdv-mark: #38a8ff; --bdv-pin: #ff3ea5; --bdv-font: 14px/1.35 system-ui, sans-serif; color-scheme: light; }
@media (prefers-color-scheme: dark) { :where(.bdv:not([data-theme=light], [data-theme=light] *)) { ${DARK} color-scheme: dark; } }
:where(.bdv[data-theme=dark], [data-theme=dark] .bdv:not([data-theme=light])) { ${DARK} color-scheme: dark; }
.bdv, .bdv * { box-sizing: border-box; }
.bdv { container: bdv / size; position: relative; width: 100%; height: 100%; min-height: 240px; background: var(--bdv-bg); color: var(--bdv-fg); font: var(--bdv-font); overflow: hidden; }
.bdv [hidden] { display: none !important; }
.bdv-body { display: grid; grid-template: minmax(0, 1fr) / minmax(0, 1fr) clamp(260px, 30%, 360px); height: 100%; }
.bdv-body.is-wide { grid-template: minmax(0, 1fr) / minmax(0, 1fr); }
.bdv-body.is-wide .bdv-side { display: none; }
.bdv-main { display: flex; flex-direction: column; min-width: 0; min-height: 0; background: var(--bdv-back); }
.bdv-board { position: relative; flex: 1; min-height: 0; outline: none; }
.bdv-board:focus-visible::after { content: ''; position: absolute; inset: 0; border: 2px solid var(--bdv-accent); pointer-events: none; }
.bdv-board.is-xray { background: #3c4147; }
.bdv-tag { position: absolute; left: 10px; top: 10px; max-width: calc(100% - 20px); padding: 5px 10px; border-radius: 8px; background: var(--bdv-card); color: var(--bdv-fg);
  box-shadow: 0 1px 4px rgba(0, 0, 0, .3); font-weight: 600; pointer-events: none; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.bdv-tag.is-problem { white-space: normal; border-left: 4px solid #d0402b; }
.bdv-bar { flex: none; display: flex; flex-wrap: wrap; gap: 8px; padding: 8px 10px; background: var(--bdv-bg); border-top: 1px solid var(--bdv-line); }
.bdv button { font: inherit; color: inherit; cursor: pointer; }
.bdv button:focus-visible, .bdv input:focus-visible, .bdv a:focus-visible { outline: 2px solid var(--bdv-accent); outline-offset: 1px; }
.bdv-set { display: inline-flex; border-radius: 9px; background: var(--bdv-card); box-shadow: 0 0 0 1px var(--bdv-line); }
.bdv-set button { min-width: 38px; height: 38px; padding: 0 11px; border: 0; border-radius: 9px; background: none; display: inline-flex; align-items: center; justify-content: center; font-weight: 600; }
.bdv-set button:hover { background: var(--bdv-hover); }
.bdv-set button[aria-pressed=true] { background: var(--bdv-on); color: #fff; }
.bdv button:disabled { opacity: .45; cursor: default; }
.bdv-i { width: 20px; height: 20px; flex: none; fill: none; stroke: currentColor; stroke-width: 1.9; stroke-linecap: round; stroke-linejoin: round; }
.bdv-pop { position: absolute; left: 10px; bottom: 8px; max-height: calc(100% - 16px); overflow: auto; min-width: 180px; padding: 6px; border-radius: 10px; background: var(--bdv-card); box-shadow: 0 2px 12px rgba(0, 0, 0, .35); }
.bdv-pop button { display: flex; align-items: center; gap: 9px; width: 100%; min-height: 34px; padding: 4px 8px; border: 0; border-radius: 7px; background: none; text-align: left; }
.bdv-pop button:hover { background: var(--bdv-hover); }
.bdv-swatch { width: 15px; height: 15px; flex: none; }
.bdv-swatch rect { stroke: var(--bdv-muted); stroke-width: 1.5; }
.bdv-pop button[aria-pressed=false] { color: var(--bdv-muted); }
.bdv-pop button[aria-pressed=false] .bdv-swatch rect { fill: none; }
.bdv-pop hr { border: 0; border-top: 1px solid var(--bdv-line); margin: 5px 4px; }
.bdv-side { display: flex; flex-direction: column; gap: 8px; min-width: 0; min-height: 0; padding: 10px; border-left: 1px solid var(--bdv-line); }
.bdv-card { flex: 0 1 auto; max-height: 58%; overflow: auto; padding: 10px 12px; border: 1px solid var(--bdv-line); border-radius: 10px; background: var(--bdv-card); }
.bdv-head { position: sticky; top: -10px; z-index: 1; display: flex; align-items: flex-start; gap: 6px; margin: -10px -12px 0; padding: 10px 12px 4px; background: var(--bdv-card); }
.bdv-head h2 { flex: 1; margin: 0; font-size: 18px; line-height: 1.3; overflow-wrap: anywhere; }
.bdv-head h2 small { font-size: inherit; font-weight: 500; color: var(--bdv-muted); }
.bdv-mini { flex: none; width: 32px; height: 32px; display: inline-flex; align-items: center; justify-content: center; border: 1px solid var(--bdv-line); border-radius: 8px; background: none; padding: 0; }
.bdv-mini:hover { background: var(--bdv-hover); }
.bdv-mini .bdv-i { width: 17px; height: 17px; }
.bdv-card p { margin: 3px 0; color: var(--bdv-muted); overflow-wrap: anywhere; }
.bdv-facts { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 2px 12px; margin: 6px 0; }
.bdv .bdv-facts dt { color: var(--bdv-muted); font-weight: 400; }
.bdv .bdv-facts dd { margin: 0; overflow-wrap: anywhere; white-space: pre-line; }
.bdv-card h3 { margin: 10px 0 4px; font-size: 12px; font-weight: 600; color: var(--bdv-muted); }
.bdv-chips { display: flex; flex-wrap: wrap; gap: 5px; }
.bdv-chip { min-height: 28px; padding: 2px 9px; border: 1px solid var(--bdv-line); border-radius: 14px; background: none; text-decoration: none; color: inherit; display: inline-flex; align-items: center; gap: 5px; }
.bdv-chip:hover { background: var(--bdv-hover); }
.bdv-chip[aria-current=true] { background: var(--bdv-on); border-color: var(--bdv-on); color: #fff; }
.bdv-chip b { font-weight: 650; }
.bdv-chip .bdv-i { width: 14px; height: 14px; }
.bdv-pads { list-style: none; margin: 0; padding: 0; }
.bdv-pads button { display: grid; grid-template-columns: minmax(32px, auto) minmax(0, 1fr); gap: 10px; width: 100%; min-height: 32px; padding: 4px 6px; border: 0; border-top: 1px solid var(--bdv-line); background: none; text-align: left; align-items: center; }
.bdv-pads button:hover, .bdv-row:hover { background: var(--bdv-hover); }
.bdv-pads button[aria-current=true] { background: var(--bdv-on); color: #fff; }
.bdv-pads b { text-align: right; font-variant-numeric: tabular-nums; }
.bdv-pads span, .bdv-row span { overflow-wrap: anywhere; }
.bdv-over { text-decoration: overline; }
.bdv-find { display: flex; align-items: center; gap: 8px; height: 38px; padding: 0 10px; border: 1px solid var(--bdv-line); border-radius: 10px; background: var(--bdv-card); color: var(--bdv-muted); flex: none; }
.bdv .bdv-find input[type] { flex: 1; min-width: 0; height: 100%; margin: 0; padding: 0; border: 0; border-radius: 0; box-shadow: none; background: none; color: var(--bdv-fg); font: inherit; font-size: 16px; outline: none; }
.bdv-find:focus-within { outline: 2px solid var(--bdv-accent); }
.bdv-tabs { display: flex; flex: none; gap: 6px; }
.bdv-tabs button { flex: 1; height: 34px; border: 1px solid var(--bdv-line); border-radius: 8px; background: var(--bdv-card); font-weight: 600; }
.bdv-tabs button[aria-pressed=true] { background: var(--bdv-on); border-color: var(--bdv-on); color: #fff; }
.bdv-list { flex: 1 1 0; min-height: 90px; overflow: auto; border: 1px solid var(--bdv-line); border-radius: 10px; background: var(--bdv-card); overscroll-behavior: contain; }
.bdv-list h3 { margin: 0; padding: 8px 12px 2px; font-size: 12px; color: var(--bdv-muted); }
.bdv-row { border-bottom: 1px solid var(--bdv-line); padding: 6px 10px; }
.bdv-row[data-on] { box-shadow: inset 3px 0 0 var(--bdv-accent); background: var(--bdv-hover); }
.bdv-row > button { display: grid; grid-template-columns: 26px minmax(0, 1fr) auto; gap: 8px; width: 100%; min-height: 26px; border: 0; padding: 0; background: none; text-align: left; align-items: baseline; }
.bdv-row > button b { text-align: right; font-variant-numeric: tabular-nums; }
.bdv-row small { color: var(--bdv-muted); font-size: 12px; max-width: 110px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.bdv-row .bdv-note { padding: 0 6px; border: 1px solid var(--bdv-accent); border-radius: 9px; color: var(--bdv-accent); }
.bdv-row.is-net > button { grid-template-columns: minmax(0, 1fr) auto; }
.bdv-refs { display: flex; flex-wrap: wrap; gap: 0 2px; margin-left: 30px; }
.bdv-refs button { min-width: 24px; min-height: 24px; padding: 1px 5px; border: 0; border-radius: 6px; background: none; color: var(--bdv-muted); font-size: 13px; }
.bdv-refs button:hover { color: var(--bdv-fg); text-decoration: underline; }
.bdv-refs button[aria-current=true] { background: var(--bdv-on); color: #fff; }
.bdv-none { padding: 14px 12px; color: var(--bdv-muted); }
.bdv-hint { margin: 0; padding: 8px 12px; border-bottom: 1px solid var(--bdv-line); color: var(--bdv-muted); }
.bdv-same { fill: var(--bdv-mark); fill-opacity: .28; stroke: var(--bdv-mark); stroke-width: 1.6; }
.bdv-hot { fill: none; stroke: #fff; stroke-width: 2; stroke-dasharray: 4 3; }
.bdv-pin1 { fill: var(--bdv-pin); stroke: #fff; stroke-width: 1.4; }
.bdv-name { font: 700 10px system-ui, sans-serif; fill: #fff; stroke: #000; stroke-width: 2.4px; paint-order: stroke; text-anchor: middle; }
.bd2-world .bdv-name { vector-effect: none; }
.bdv-frame-back { fill: none; stroke: #000; stroke-opacity: .55; stroke-width: 6; stroke-linejoin: round; }
.bdv-frame { fill: none; stroke: var(--bdv-mark); stroke-width: 3.2; stroke-linejoin: round; }
.is-far { stroke-dasharray: 6 4; }
.bdv-padring { fill: none; stroke: #fff; stroke-width: 3; }
.bdv-padring-back { fill: none; stroke: #000; stroke-opacity: .6; stroke-width: 6; }
.bdv-label rect { fill: var(--bdv-mark); } .bdv-label text { fill: #001a30; font: 650 13px system-ui, sans-serif; text-anchor: middle; }
@media (pointer: coarse) {
  .bdv-set button { min-width: 44px; height: 44px; } .bdv-pop button { min-height: 44px; } .bdv-mini { width: 44px; height: 44px; }
  .bdv-chip { min-height: 38px; } .bdv-pads button { min-height: 44px; } .bdv-tabs button { height: 42px; } .bdv-find { height: 44px; } .bdv-refs button { min-width: 36px; min-height: 36px; } .bdv-row > button { min-height: 36px; align-items: center; }
}
@container bdv (max-width: 640px) and (min-height: 420px) {
  .bdv-body { grid-template: minmax(0, 1.15fr) minmax(0, 1fr) / minmax(0, 1fr); }
  .bdv-side { border-left: 0; border-top: 1px solid var(--bdv-line); padding: 8px; }
  .bdv-card { max-height: 62%; }
  .has-card:not(.is-finding) :is(.bdv-tabs, .bdv-list), .is-finding .bdv-card { display: none; }
  .has-card:not(.is-finding) .bdv-card { max-height: none; flex: 1 1 0; }
  .has-card .bdv-find { order: 1; }
  .bdv-bar { gap: 5px; padding: 5px; }
  .bdv-set button { padding: 0 7px; min-width: 36px; }
}
.bdv-solid { position: absolute; inset: 0; touch-action: none; }
.bdv-solid canvas { display: block; }
.bdv-apart { display: flex; align-items: center; gap: 9px; min-height: 38px; padding: 0 8px; }
.bdv-apart input { flex: 1; min-width: 90px; accent-color: var(--bdv-on); }
.bdv-busy { position: absolute; left: 0; top: 0; width: 100%; height: 3px; overflow: hidden; background: var(--bdv-line); }
.bdv-busy::after { content: ''; position: absolute; inset: 0; width: 35%; background: var(--bdv-accent); }
@keyframes bdv-busy { from { transform: translateX(-100%); } to { transform: translateX(290%); } }
@media (prefers-reduced-motion: no-preference) { .bdv-busy::after { animation: bdv-busy 1.1s linear infinite; } .bdv button { transition: background-color .12s; } }
`;
