// boarddd/boardview: beside the board: the card of what is chosen, the search, and the lists of parts and nets.
import { button, h, icon, netText } from './dom.js';

const SHOWN = 24; // references in a row before the rest fold into "+n"

/** 'Top', 'Bottom', 'Inner 2' for a copper layer; anything else by its own name. */
export function layerName(layers, layer) {
  const i = layers.indexOf(layer);
  if (i === 0) return 'Top';
  if (i > 0 && i === layers.length - 1) return 'Bottom';
  return /^In\d+\.Cu$/.test(layer) ? `Inner ${layer.slice(2, -3)}` : layer;
}

/** What a page's function gave, if it is the list it should be: a card is worth more than its extras. */
const asList = (given) => (Array.isArray(given) ? given.filter((one) => one && typeof one === 'object') : []);

const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** What the list and the search say when the files name no nets, or not all: nobody shall look for a name that can't be there. */
const UNNAMED = {
  geometry: { list: 'Traced from the copper: the files name no nets', search: 'The files name no nets' },
  mixed: { list: 'Some nets have no name in the files: N1, N2 …', search: 'The files don’t name every net' },
};

/**
 * The panel in `host`. `act`: { select({ part, pad, net }), zoom(), clear(), hover(part), follow(link), more() }; `links(item)`: what
 * a page adds to a card, [{ label, title, href }]; `facts(item)`: lines it adds to one, [{ label, text, title }].
 * `later`: the nets can still be handed in; the list says so and a press on its tab asks (`act.more()`).
 * `isBlock(ref)`: whether the 3D shows a part as a plain block; its card says so.
 */
export function createPanel(host, model, act, { links = null, facts = null, later = false, isBlock = null } = {}) {
  let tab = 'parts';
  let query = '';
  let chosen = { part: null, pad: null, net: null };
  const open = new Set(); // groups whose references are all shown

  const card = h('section', { class: 'bdv-card', hidden: true, 'aria-label': 'Chosen' });
  const input = h('input', { class: 'bdv-input', type: 'search', placeholder: 'C5, 100nF, SPI…', 'aria-label': 'Find a part or a net', autocomplete: 'off', spellcheck: 'false', title: 'Find a part or a net ( / )' });
  const find = h('label', { class: 'bdv-find' }, icon('search'), input);
  const tabs = {
    parts: button({ 'aria-label': 'Parts', on: { click: () => show('parts') } }, `Parts ${model.parts.length}`),
    nets: button({ 'aria-label': 'Nets', on: { click: () => { show('nets'); if (later) act.more(); } } }, later ? 'Nets' : `Nets ${model.nets.filter((n) => !n.unconnected).length}`),
  };
  const tabBar = h('div', { class: 'bdv-tabs', role: 'group', 'aria-label': 'List' }, tabs.parts, tabs.nets);
  const list = h('div', { class: 'bdv-list', role: 'region', 'aria-label': 'Parts and nets' });
  host.append(card, find, tabBar, list);

  function show(next) { tab = next; draw(); mark(true); }

  // --- rows
  const hover = (part) => ({ pointerenter: (e) => { if (e.pointerType === 'mouse') act.hover(part); }, pointerleave: () => act.hover(null) });
  function groupRow(group, key) {
    const first = group[0];
    const all = open.has(key) || group.length <= SHOWN;
    const refs = (all ? group : group.slice(0, SHOWN)).map((p) => button({ data: { ref: p.ref }, tabindex: -1, title: p.side === 'bottom' ? `${p.ref}, on the bottom` : p.ref, 'aria-label': p.ref, on: { click: () => act.select({ part: p.ref }), ...hover(p) } }, p.ref));
    if (!all) refs.push(button({ tabindex: -1, title: 'Show them all', on: { click: (e) => { e.stopPropagation(); open.add(key); row.replaceWith(groupRow(group, key)); mark(); } } }, `+${group.length - SHOWN}`));
    const name = first.value || first.mpn || first.package || first.ref;
    const row = h('div', { class: 'bdv-row', data: { refs: ` ${group.map((p) => p.ref).join(' ')} ` } },
      button({ class: 'bdv-main-row', title: [name, first.mpn !== name && first.mpn, first.note, first.description, !first.fitted && 'Not fitted'].filter(Boolean).join('\n'), 'aria-label': `${group.length} × ${name}`, tabindex: -1, on: { click: () => act.select({ part: nextOf(group) }) } },
        h('b', { text: group.length }), h('span', { text: first.fitted ? name : `${name} (not fitted)` }), first.note ? h('small', { class: 'bdv-note', text: first.note }) : h('small', { text: first.package === name ? '' : first.package.replace(/_\d+Metric.*$/, '') })),
      h('div', { class: 'bdv-refs' }, refs));
    return row;
  }
  /** A press on a row walks through its parts. */
  const nextOf = (group) => { const i = group.findIndex((p) => p.ref === chosen.part?.ref); return group[(i + 1) % group.length].ref; };
  const netRow = (n) => h('div', { class: 'bdv-row is-net', data: { net: n.name } },
    button({ class: 'bdv-main-row', tabindex: -1, title: n.name, on: { click: () => act.select({ net: n.name }) } }, h('span', {}, netText(n.name)), h('small', { text: count(n.padCount, 'pad') })));

  const unnamed = UNNAMED[model.data.netNames];
  function draw() {
    const rows = [];
    const nothing = (words) => h('p', { class: 'bdv-none', text: words });
    if (query.trim()) {
      const found = model.search(query);
      if (found.parts.length) rows.push(h('h3', { text: 'Parts' }));
      const groups = new Map();
      for (const p of found.parts) { const g = model.same(p.ref); const key = g[0].ref; if (!groups.has(key)) groups.set(key, []); groups.get(key).push(p); }
      for (const [key, group] of groups) rows.push(groupRow(group, `q${key}`));
      if (found.nets.length) rows.push(h('h3', { text: 'Nets' }));
      rows.push(...found.nets.map(netRow));
      if (!rows.length) rows.push(nothing(unnamed ? `Nothing by that name. ${unnamed.search}` : 'Nothing by that name'));
    } else if (tab === 'parts') {
      rows.push(...model.groups.map((g) => groupRow(g, g[0].ref)));
      if (!rows.length) rows.push(nothing(model.data.missing.parts ?? 'No parts'));
    } else {
      if (unnamed && model.nets.length) rows.push(h('p', { class: 'bdv-hint', text: unnamed.list }));
      rows.push(...model.nets.filter((n) => !n.unconnected).map(netRow));
      if (!rows.length) rows.push(nothing(later ? 'Not loaded yet' : model.data.missing.nets ?? 'No nets'));
    }
    tabBar.hidden = !!query.trim();
    for (const [key, node] of Object.entries(tabs)) node.setAttribute('aria-pressed', String(key === tab));
    list.replaceChildren(...rows);
    list.scrollTop = 0;
    const first = list.querySelector('button');
    if (first) first.tabIndex = 0;
  }

  /** Marks the chosen part or net in the list and brings it into view. */
  function mark(scroll = false) {
    let at = null;
    for (const row of list.querySelectorAll('.bdv-row')) {
      const on = chosen.part ? row.dataset.refs?.includes(` ${chosen.part.ref} `) : chosen.net && row.dataset.net === chosen.net;
      row.toggleAttribute('data-on', Boolean(on));
      if (on) at ??= row;
    }
    for (const node of list.querySelectorAll('[aria-current]')) node.removeAttribute('aria-current');
    if (chosen.part) list.querySelector(`[data-ref="${CSS.escape(chosen.part.ref)}"]`)?.setAttribute('aria-current', 'true');
    if (at && scroll) bring(at);
  }
  /** Scrolls the list alone (not the page) to a row. */
  function bring(row) {
    const [box, seen] = [row.getBoundingClientRect(), list.getBoundingClientRect()];
    if (!seen.height || (box.top >= seen.top && box.bottom <= seen.bottom)) return;
    list.scrollTop += box.top - seen.top - seen.height / 3;
  }

  // --- the card
  const chips = (nodes) => h('div', { class: 'bdv-chips' }, nodes);
  const goesTo = (name, but = null) => model.goesTo(name).flatMap((g) => {
    const known = g.ref && g.part;
    const title = [g.ref || 'A pad without a part', g.part?.value].filter(Boolean).join(' ');
    return [button({ class: 'bdv-chip', title, disabled: !known, 'aria-current': g.ref === but?.ref ? 'true' : null, on: { click: () => act.select({ part: g.ref, pad: g.numbers[0], net: name }) } },
      h('b', { text: g.ref || 'Pad' }), g.numbers.filter(Boolean).slice(0, 4).join(' ') + (g.numbers.length > 4 ? ' …' : ''))];
  });
  const folded = (nodes, most = SHOWN) => (nodes.length <= most ? nodes : [...nodes.slice(0, most), button({ class: 'bdv-chip', title: 'Show them all', on: { click: (e) => e.currentTarget.replaceWith(...nodes.slice(most)) } }, `+${nodes.length - most}`)]);
  const head = (title, small) => h('div', { class: 'bdv-head' }, h('h2', {}, title, small ? h('small', { text: ` ${small}` }) : null),
    button({ class: 'bdv-mini', title: 'Zoom to it ( Z )', on: { click: act.zoom } }, icon('zoom')),
    button({ class: 'bdv-mini', title: 'Close ( Esc )', on: { click: act.clear } }, icon('close')));
  const extra = (item) => {
    const list = asList(links?.(item));
    return list.length ? chips(list.map((l) => (l.href
      ? h('a', { class: 'bdv-chip', href: l.href, target: '_blank', rel: 'noopener', title: l.title }, l.label, icon('link'))
      : button({ class: 'bdv-chip', title: l.title, on: { click: () => act.follow({ ...l, item }) } }, l.label)))) : null;
  };

  /** Label and text in two columns: [label, text, title?]; a line without text is left out. */
  const table = (rows) => (rows.length ? h('dl', { class: 'bdv-facts' }, rows.flatMap(([k, v, title]) => [h('dt', { text: k }), h('dd', { text: v, title })])) : null);
  const added = (item) => asList(facts?.(item)).filter((f) => f?.text).map((f) => [f.label, f.text, f.title]);

  function partCard(p) {
    const same = model.same(p.ref);
    const rows = new Map(); // a number that is there several times on one net (a thermal pad's vias) is one row
    for (const pad of model.pads(p.ref)) rows.set(`${pad.number}|${pad.net}`, pad);
    const pads = [...rows.values()];
    const mirrored = p.side === 'bottom';
    const item = { part: p.ref, mpn: p.mpn, value: p.value };
    const own = [
      ['Number', p.mpn], ['Package', p.package],
      ['Side', `${mirrored ? 'Bottom' : 'Top'}${p.rotation == null ? '' : `, ${+p.rotation.toFixed(1)}°`}`],
      ['Pin 1', p.polar !== false ? model.pin1Corner(p.ref, { flip: mirrored }) || (p.pin1 ? 'in the middle' : 'not known') : ''],
      ['Height', p.height_mm == null ? '' : `${+p.height_mm.toFixed(2)} mm`],
      ['Fitted', p.fitted ? '' : 'No'],
      ['3D', isBlock?.(p.ref) ? 'size only, not a model' : ''],
    ].filter(([, v]) => v);
    const net = chosen.net;
    return [
      head(p.ref, p.value),
      p.description ? h('p', { text: p.description }) : null,
      table([...own, ...added(item)]),
      extra(item),
      net && model.net(net) ? [h('h3', {}, ...netText(net), ' goes to'), chips(folded(goesTo(net, p), 12))] : null,
      same.length > 1 ? [h('h3', { text: `${same.length} of the same` }), chips(folded(same.map((q) => button({ class: 'bdv-chip', 'aria-current': q === p ? 'true' : null, on: { click: () => act.select({ part: q.ref }), ...hover(q) } }, q.ref)), 12))] : null,
      pads.length ? [h('h3', { text: 'Pads and nets' }), h('ul', { class: 'bdv-pads' }, pads.map((pad) => h('li', {}, button({
        'aria-current': chosen.pad && chosen.pad.number === pad.number && chosen.pad.net === pad.net ? 'true' : null, title: pad.net || 'No net', on: { click: () => act.select({ part: p.ref, pad: pad.number, net: pad.net }) },
      }, h('b', { text: pad.number || '·' }), h('span', {}, pad.net ? netText(pad.net) : '–')))))] : null,
    ];
  }
  function netCard(n) {
    const words = [count(n.padCount, 'pad'), n.vias.length && count(n.vias.length, 'via'), n.length > 0.05 && `${n.length.toFixed(1)} mm of trace`, model.layers.filter((l) => n.layers.has(l)).map((l) => layerName(model.layers, l)).join(', ')].filter(Boolean);
    const to = goesTo(n.name);
    return [head(h('span', {}, netText(n.name))), h('p', { text: words.join(' · ') }), table(added({ net: n.name })), extra({ net: n.name }), to.length ? [h('h3', { text: 'Goes to' }), chips(folded(to))] : null];
  }

  // --- keys in the list: up and down between rows, left and right among a row's parts
  list.addEventListener('keydown', (e) => {
    const step = { ArrowDown: 1, ArrowUp: -1, ArrowRight: 1, ArrowLeft: -1 }[e.key];
    const from = e.target.closest?.('button');
    if (!step || !from) return;
    e.preventDefault();
    e.stopPropagation();
    const across = e.key === 'ArrowRight' || e.key === 'ArrowLeft';
    const all = across ? [...from.closest('.bdv-row').querySelectorAll('button')] : [...list.querySelectorAll('.bdv-main-row')];
    const now = across ? from : from.closest('.bdv-row').querySelector('.bdv-main-row');
    const to = all[all.indexOf(now) + step];
    if (!to) return;
    for (const node of list.querySelectorAll('[tabindex="0"]')) node.tabIndex = -1;
    to.tabIndex = 0;
    to.focus();
  });
  const typed = () => { query = input.value; host.classList.toggle('is-finding', Boolean(query.trim())); draw(); };
  input.addEventListener('input', () => { typed(); mark(); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') list.querySelector('.bdv-refs button, .bdv-main-row')?.click();
    else if (e.key === 'ArrowDown') { e.preventDefault(); list.querySelector('.bdv-main-row')?.focus(); } else if (e.key === 'Escape' && input.value) { e.stopPropagation(); input.value = ''; typed(); mark(true); }
  });

  draw();
  return {
    /** { part, pad, net }: part a model part, pad one of its copper pads, net a name. */
    set(next, { fromList = false } = {}) {
      chosen = next;
      const body = next.part ? partCard(next.part) : next.net && model.net(next.net) ? netCard(model.net(next.net)) : null;
      card.hidden = !body;
      host.classList.toggle('has-card', Boolean(body));
      card.replaceChildren(...(body ?? []).flat(3).filter(Boolean));
      card.scrollTop = 0;
      if (!query.trim() && !fromList) {
        const want = next.part ? 'parts' : next.net ? 'nets' : tab;
        if (want !== tab) { tab = want; draw(); }
      }
      mark(!fromList);
      const row = card.querySelector('.bdv-pads [aria-current]');
      if (row) { const [a, b] = [row.getBoundingClientRect(), card.getBoundingClientRect()]; if (a.bottom > b.bottom) card.scrollTop += a.top - b.top - b.height / 2; }
    },
    /** The card again, with what `links` and `facts` say now. */
    refresh() { const at = card.scrollTop; this.set(chosen, { fromList: true }); card.scrollTop = at; },
    show,
    focusSearch() { input.focus(); input.select(); },
  };
}
