// The living picture: a diagram whose boxes open. Layout functions are pure (tested in node), the rest builds the card.

// ---------------------------------------------------------------- layout
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/** Links that close a loop are drawn on the side; the rest gives every node its row. */
function rowsOf(nodes, links) {
  const out = new Map(nodes.map((n) => [n.id, []]));
  links.forEach((l) => out.get(l.from)?.push(l));
  const state = new Map(), back = new Set(), order = [];
  const visit = (id) => {
    state.set(id, 1);
    for (const l of out.get(id)) {
      if (state.get(l.to) === 1) back.add(l);
      else if (!state.has(l.to)) visit(l.to);
    }
    state.set(id, 2);
    order.unshift(id);
  };
  nodes.forEach((n) => { if (!state.has(n.id)) visit(n.id); });
  const rank = new Map(nodes.map((n) => [n.id, 0]));
  for (const id of order) for (const l of out.get(id)) if (!back.has(l)) rank.set(l.to, Math.max(rank.get(l.to), rank.get(id) + 1));
  return { rank, back };
}

/** Places boxes in one row as near as possible to where they want to be, without overlap (pool adjacent violators). */
export function spread(items, W, gap) {
  const offset = []; let total = 0;
  items.forEach((it, i) => { offset[i] = total; total += it.w + (i < items.length - 1 ? gap : 0); });
  const pools = [];
  items.forEach((it, i) => {
    pools.push({ sum: it.want - it.w / 2 - offset[i], n: 1 });
    while (pools.length > 1 && pools.at(-2).sum / pools.at(-2).n > pools.at(-1).sum / pools.at(-1).n) { const p = pools.pop(); pools.at(-1).sum += p.sum; pools.at(-1).n += p.n; }
  });
  let i = 0;
  for (const p of pools) for (let k = 0; k < p.n; k++, i++) items[i].x = clamp(p.sum / p.n, 0, Math.max(0, W - total)) + offset[i];
}

const GAP = 16, MIN_W = 116, SIDE = 30;
/**
 * Top-down flow. measure(node, width) gives a box's height.
 * Returns { pos: Map(id → {x,y,w,h}), edges: [{ link, d, lx, ly, back }], height }.
 */
export function layoutFlow(nodes, links, width, measure) {
  links = links.filter((l) => l.from !== l.to);
  const { rank, back } = rowsOf(nodes, links);
  const W = width - (back.size ? SIDE : 0), max = Math.max(1, Math.floor((W + GAP) / (MIN_W + GAP)));
  // A rank with too many boxes for the width continues on the next row
  const rows = [], rowOf = new Map();
  for (let r = 0; r <= Math.max(0, ...rank.values()); r++) {
    const ids = nodes.filter((n) => rank.get(n.id) === r);
    const parts = Math.ceil(ids.length / max) || 1, size = Math.ceil(ids.length / parts);
    for (let k = 0; k < parts; k++) {
      const part = ids.slice(k * size, (k + 1) * size);
      part.forEach((n) => rowOf.set(n.id, rows.length));
      rows.push(part.map((n) => ({ id: n.id, node: n, up: [], down: [] })));
    }
  }
  const item = new Map(rows.flat().map((it) => [it.id, it]));
  // A link that skips rows passes through a thin gap in each of them, so it never crosses a box
  const chains = new Map();
  for (const l of links) {
    if (back.has(l)) continue;
    const chain = [item.get(l.from)];
    for (let r = rowOf.get(l.from) + 1; r < rowOf.get(l.to); r++) { const it = { id: `${l.from}>${l.to}>${r}`, w: 6, up: [], down: [] }; rows[r].push(it); chain.push(it); }
    chain.push(item.get(l.to));
    for (let i = 1; i < chain.length; i++) { chain[i - 1].down.push(chain[i]); chain[i].up.push(chain[i - 1]); }
    chains.set(l, chain);
  }
  const mean = (list, f) => list.reduce((s, x) => s + f(x), 0) / list.length;
  const index = () => rows.forEach((row) => row.forEach((it, i) => { it.i = (i + 0.5) / row.length; }));
  index();
  const returns = new Set([...back].map((l) => l.from)); // boxes with a way back prefer the right side, next to the lane
  for (const side of ["up", "down", "up"]) {
    for (const row of side === "up" ? rows : [...rows].reverse()) {
      const key = new Map(row.map((it) => [it, (it[side].length ? mean(it[side], (x) => x.i) : it.i) + (returns.has(it.id) ? 0.001 : 0)]));
      row.sort((a, b) => key.get(a) - key.get(b));
      index();
    }
  }
  for (const row of rows) {
    const real = row.filter((it) => it.node), thin = row.length - real.length;
    const room = (W - GAP * (row.length - 1) - 6 * thin) / (real.length || 1);
    const want = Math.max(MIN_W, ...real.map((it) => 58 + Math.max(String(it.node.label).length * 8, String(it.node.sub || "").length * 6.6)));
    real.forEach((it) => { it.w = Math.floor(Math.min(room, want, real.length === 1 ? 320 : 240)); });
  }
  const center = (it) => it.x + it.w / 2;
  rows.forEach((row) => { row.forEach((it, i) => { it.want = ((i + 0.5) / row.length) * W; }); spread(row, W, GAP); });
  for (const side of ["up", "down", "up"]) {
    for (const row of side === "up" ? rows : [...rows].reverse()) {
      row.forEach((it) => { it.want = it[side].length ? mean(it[side], center) : center(it); });
      spread(row, W, GAP);
    }
  }
  const isLast = (it) => rows[rowOf.get(it.id)].at(-1) === it;
  let y = [...back].some((l) => rowOf.get(l.to) === 0 && !isLast(item.get(l.to))) ? 14 : 0;
  const labelled = new Set(links.filter((l) => l.label && !back.has(l)).map((l) => rowOf.get(l.from)));
  rows.forEach((row, r) => {
    row.forEach((it) => { it.h = it.node ? measure(it.node, it.w) : 0; });
    const h = Math.max(0, ...row.map((it) => it.h));
    row.top = y; row.bottom = y + h;
    row.forEach((it) => { it.row = row; it.y = it.node ? y + (h - it.h) / 2 : y; if (!it.node) it.h = h; });
    y += h + (r < rows.length - 1 ? (labelled.has(r) ? 48 : 30) : 0);
  });
  if ([...back].some((l) => rowOf.get(l.from) === rows.length - 1 && !isLast(item.get(l.from)))) y += 14;
  // Several links on one side of a box leave from separate points
  const port = (it, other, side) => {
    const list = [...it[side]].sort((a, b) => center(a) - center(b)), k = list.indexOf(other), step = Math.min(22, (it.w - 36) / Math.max(1, list.length));
    return center(it) + (it.node ? (k - (list.length - 1) / 2) * step : 0);
  };
  const edges = [];
  for (const [link, chain] of chains) {
    let d = "", lx, ly;
    for (let i = 1; i < chain.length; i++) {
      const a = chain[i - 1], b = chain[i];
      const x1 = port(a, b, "down"), y1 = a.row.bottom, x2 = port(b, a, "up"), y2 = b.row.top - (i === chain.length - 1 ? 5 : 0), my = (y1 + y2) / 2;
      // Straight through the rows, bending only between them
      d += `${i === 1 ? `M${x1},${a.y + a.h}` : `L${x1},${a.y}`} L${x1},${y1} C${x1},${my} ${x2},${my} ${x2},${y2}${b.node && b.y > b.row.top ? ` L${x2},${b.y - 5}` : ""}`;
      if (i === 1) { lx = (x1 + x2) / 2; ly = my; }
    }
    edges.push({ link, d, lx, ly, back: false });
  }
  let lane = 0;
  for (const link of back) {
    const a = item.get(link.from), b = item.get(link.to), X = W + 10 + (lane++ % 3) * 7, side = [isLast(a), isLast(b)];
    // Sideways when nothing is in the way, otherwise around the row
    const y1 = side[0] ? a.y + a.h / 2 : a.row.bottom + 9, y2 = side[1] ? b.y + b.h / 2 : b.row.top - 12, r = Math.min(10, Math.abs(y1 - y2) / 2), up = y2 < y1 ? -1 : 1, xa = a.x + a.w * 0.8, xb = b.x + b.w * 0.85;
    edges.push({ link, back: true, lx: X, ly: (y1 + y2) / 2, d: `${side[0] ? `M${a.x + a.w},${y1}` : `M${xa},${a.y + a.h} L${xa},${y1}`} L${X - r},${y1} Q${X},${y1} ${X},${y1 + up * r} L${X},${y2 - up * r} Q${X},${y2} ${X - r},${y2} ${side[1] ? `L${b.x + b.w + 5},${y2}` : `L${xb},${y2} L${xb},${b.y - 5}`}` });
  }
  return { pos: new Map([...item].map(([id, { x, y, w, h }]) => [id, { x, y, w, h }])), edges, height: y };
}

/** The nodes in order when the links form one plain chain, otherwise null. */
function chainOf(nodes, links) {
  if (links.length !== nodes.length - 1) return null;
  const next = new Map(links.map((l) => [l.from, l])), targets = new Set(links.map((l) => l.to));
  if (next.size !== links.length || targets.size !== links.length) return null;
  const byId = new Map(nodes.map((n) => [n.id, n])), out = [];
  for (let n = nodes.find((x) => !targets.has(x.id)); n && out.length <= nodes.length; n = byId.get(next.get(n.id)?.to)) out.push(n);
  return out.length === nodes.length ? { order: out, next } : null;
}

/** A long plain chain winds back and forth in columns instead of running off the screen. Null when it isn't one. */
export function layoutSnake(nodes, links, width, measure) {
  const chain = nodes.length >= 5 && width >= 340 && chainOf(nodes, links), longest = Math.max(0, ...links.map((l) => String(l.label || "").length));
  if (!chain || longest > 10) return null;
  const gap = longest ? 34 + longest * 6 : 38, room = (cols) => (width - gap * (cols - 1)) / cols;
  const cols = nodes.length > 5 && room(3) >= 150 && nodes.every((n) => String(n.label).length <= 13 && String(n.sub || "").length <= 15) ? 3 : 2, w = Math.floor(room(cols));
  if (w < MIN_W) return null;
  const pos = new Map(), edges = [];
  let y = 0;
  for (let i = 0; i < nodes.length; i += cols) {
    const row = chain.order.slice(i, i + cols), sizes = row.map((n) => measure(n, w)), h = Math.max(...sizes), back = (i / cols) % 2 === 1;
    row.forEach((n, k) => pos.set(n.id, { x: (back ? cols - 1 - k : k) * (w + gap), y: y + (h - sizes[k]) / 2, w, h: sizes[k] }));
    y += h + (i + cols < nodes.length ? (longest ? 40 : 30) : 0);
  }
  for (const n of chain.order.slice(0, -1)) {
    const link = chain.next.get(n.id), a = pos.get(link.from), b = pos.get(link.to);
    if (a.x === b.x) { const x = a.x + w / 2; edges.push({ link, back: false, lx: x, ly: (a.y + a.h + b.y) / 2, d: `M${x},${a.y + a.h} L${x},${b.y - 5}` }); continue; }
    const right = b.x > a.x, x1 = right ? a.x + w : a.x, x2 = right ? b.x - 5 : b.x + w + 5, yy = a.y + a.h / 2;
    edges.push({ link, back: false, lx: (x1 + x2) / 2, ly: yy, d: `M${x1},${yy} L${x2},${yy}` });
  }
  return { pos, edges, height: y };
}

/** Where the line from the middle of box `a` towards box `b` leaves it. */
function border(a, b, pad = 0) {
  const cx = a.x + a.w / 2, cy = a.y + a.h / 2, dx = b.x + b.w / 2 - cx, dy = b.y + b.h / 2 - cy;
  const k = Math.min(dx ? (a.w / 2 + pad) / Math.abs(dx) : Infinity, dy ? (a.h / 2 + pad) / Math.abs(dy) : Infinity);
  return [cx + dx * k, cy + dy * k];
}

/** A loop that has no beginning: boxes on an ellipse, clockwise from the top. */
export function layoutCycle(nodes, links, width, measure) {
  const w = Math.min(150, Math.floor(width * 0.3)), sizes = nodes.map((n) => measure(n, w)), tall = Math.max(...sizes);
  const ry = Math.max(tall * 1.25, nodes.length * 27), rx = Math.min((width - w) / 2, ry * 1.7), cx = width / 2, cy = ry + tall / 2;
  const pos = new Map(nodes.map((n, i) => {
    const a = -Math.PI / 2 + (2 * Math.PI * i) / nodes.length;
    return [n.id, { x: cx + rx * Math.cos(a) - w / 2, y: cy + ry * Math.sin(a) - sizes[i] / 2, w, h: sizes[i] }];
  }));
  const list = links.length ? links : nodes.map((n, i) => ({ from: n.id, to: nodes[(i + 1) % nodes.length].id }));
  const edges = list.filter((l) => l.from !== l.to).map((link) => {
    const a = pos.get(link.from), b = pos.get(link.to), [x1, y1] = border(a, b), [x2, y2] = border(b, a, 6);
    // Bends outwards, away from the middle
    const mx = (x1 + x2) / 2, my = (y1 + y2) / 2, len = Math.hypot(mx - cx, my - cy) || 1, out = Math.min(22, len / 3);
    const qx = mx + ((mx - cx) / len) * out, qy = my + ((my - cy) / len) * out;
    return { link, d: `M${x1},${y1} Q${qx},${qy} ${x2},${y2}`, lx: (mx + qx) / 2, ly: (my + qy) / 2, back: false };
  });
  return { pos, edges, height: 2 * ry + tall };
}

/** Lines between boxes that the page itself has placed (layers). */
export function linkBoxes(pos, links) {
  return links.filter((l) => l.from !== l.to && pos.has(l.from) && pos.has(l.to)).map((link) => {
    const a = pos.get(link.from), b = pos.get(link.to), down = b.y >= a.y + a.h, up = a.y >= b.y + b.h;
    if (!down && !up) { const [x1, y1] = border(a, b), [x2, y2] = border(b, a, 6); return { link, d: `M${x1},${y1} L${x2},${y2}`, lx: (x1 + x2) / 2, ly: (y1 + y2) / 2 - 10, back: false }; }
    const x1 = a.x + a.w / 2, x2 = b.x + b.w / 2, y1 = down ? a.y + a.h : a.y, y2 = down ? b.y - 5 : b.y + b.h + 5, my = (y1 + y2) / 2;
    return { link, d: `M${x1},${y1} C${x1},${my} ${x2},${my} ${x2},${y2}`, lx: (x1 + x2) / 2, ly: my, back: false };
  });
}

// ---------------------------------------------------------------- the card
const svg = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const KIND = {
  start: svg('<circle cx="12" cy="12" r="8"/><path d="M10.5 9l4 3-4 3z" fill="currentColor"/>'),
  step: "",
  decision: svg('<path d="M12 3l9 9-9 9-9-9z"/><path d="M10.6 10.3a1.5 1.5 0 1 1 1.9 1.6c-.4.2-.5.4-.5.9M12 15.4v.1"/>'),
  data: svg('<ellipse cx="12" cy="6" rx="7" ry="3"/><path d="M5 6v12c0 1.7 3.1 3 7 3s7-1.3 7-3V6M5 12c0 1.7 3.1 3 7 3s7-1.3 7-3"/>'),
  person: svg('<circle cx="12" cy="8" r="4"/><path d="M4.5 20.5a7.5 7.5 0 0 1 15 0"/>'),
  file: svg('<path d="M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6"/>'),
  problem: svg('<path d="M12 4l9 16H3zM12 10v4M12 17v.1"/>'),
  result: svg('<circle cx="12" cy="12" r="8.5"/><path d="M8.5 12.2l2.4 2.4 4.6-5"/>'),
  idea: svg('<path d="M9 17.5h6M10 20.5h4M12 3a6 6 0 0 0-3.5 10.9c.5.4.8 1 .8 1.6h5.4c0-.6.3-1.2.8-1.6A6 6 0 0 0 12 3z"/>'),
};
const PREV = svg('<path d="M14.5 6l-6 6 6 6"/>'), NEXT = svg('<path d="M9.5 6l6 6-6 6"/>'), CLOSE = svg('<path d="M6 6l12 12M18 6L6 18"/>');

/**
 * Draws ev into box. tools: { T, esc, inline, renderBlocks, link(file), ask(kind, label), say(text, onEnd), hush(), animate }
 */
export function mountPicture(box, ev, tools) {
  const { T, esc, inline, renderBlocks } = tools;
  const links = ev.links || [], byId = new Map(ev.nodes.map((n) => [n.id, n]));
  const soft = (s) => esc(s).replace(/([/_.])(?=\S)/g, "$1<wbr>"); // long names break at their joints
  const nodeHTML = (n, i) => `<button class="pn k-${esc(n.kind || "step")} ${n.tone ? `t-${esc(n.tone)}` : ""}" data-id="${esc(n.id)}" style="--i:${i}" aria-expanded="false">
    ${KIND[n.kind] ? `<i>${KIND[n.kind]}</i>` : ""}<span><b>${soft(n.label)}</b>${n.sub ? `<small>${soft(n.sub)}</small>` : ""}</span></button>`;
  const groups = [...new Set(ev.nodes.map((n) => n.group || ""))];
  const inGroup = (g) => ev.nodes.map((n, i) => [n, i]).filter(([n]) => (n.group || "") === g).map(([n, i]) => nodeHTML(n, i)).join("");
  const items = (list) => list.map((l, i) => `<div>${l.h && l.h !== list[i - 1]?.h ? `<em>${inline(l.h)}</em>` : ""}${renderBlocks([l.block])}</div>`).join("");
  const left = ev.left || [];
  box.innerHTML = `
    ${ev.lead ? `<div class="plead">${inline(ev.lead)}</div>` : ""}
    <div class="pstage s-${esc(ev.shape)}" style="--n:${ev.nodes.length}" role="group" aria-label="${esc(ev.title)}">
      <svg class="pedges" aria-hidden="true"><g></g></svg>
      ${ev.shape === "layers" || ev.shape === "versus" ? groups.map((g) => `<section>${g ? `<h5>${esc(g)}</h5>` : ""}<div>${inGroup(g)}</div></section>`).join("") : ev.nodes.map(nodeHTML).join("")}
    </div>
    <div class="ppanel" hidden></div>
    <div class="pfoot"><button class="link ptour">${T("tour")}</button>${ev.left ? (left.length
      ? `<button class="link pleftb" aria-expanded="false">${T("notInPicture", left.length)}</button>` : `<span class="pall">${T(Object.values(ev.sources || {}).some((s) => s.rest.length) ? "restInBoxes" : "allInPicture")}</span>`) : ""}</div>
    ${left.length ? `<div class="pleft md" hidden>${items(left)}</div>` : ""}`;

  const stage = box.querySelector(".pstage"), g = stage.querySelector(".pedges g"), panel = box.querySelector(".ppanel");
  const el = new Map([...stage.querySelectorAll(".pn")].map((b) => [b.dataset.id, b]));
  let width = 0, open = null;

  const measure = (n, w) => { const b = el.get(n.id); b.style.width = `${w}px`; return b.offsetHeight; };
  function layout() {
    const W = stage.clientWidth;
    if (!W || W === width) return; // hidden tab, or nothing changed
    width = W;
    let result = null;
    const placed = ev.shape === "flow" || ev.shape === "cycle";
    if (placed) {
      const round = ev.shape === "cycle" && W >= 400 && ev.nodes.length >= 3 && ev.nodes.length <= 8;
      const loop = links.length || ev.shape === "flow" ? links : ev.nodes.map((n, i) => ({ from: n.id, to: ev.nodes[(i + 1) % ev.nodes.length].id }));
      result = round ? layoutCycle(ev.nodes, links, W, measure) : layoutSnake(ev.nodes, loop, W, measure) || layoutFlow(ev.nodes, loop, W, measure);
      stage.style.height = `${Math.ceil(result.height)}px`;
      for (const [id, p] of result.pos) Object.assign(el.get(id).style, { left: `${p.x}px`, top: `${p.y}px`, width: `${p.w}px` });
    } else if (ev.shape === "layers") {
      const o = stage.getBoundingClientRect();
      result = { edges: linkBoxes(new Map([...el].map(([id, b]) => { const r = b.getBoundingClientRect(); return [id, { x: r.left - o.left, y: r.top - o.top, w: r.width, h: r.height }]; })), links) };
    }
    g.innerHTML = (result?.edges || []).map(({ link, d, back }) => `<path d="${d}" class="${back ? "back" : ""}" data-a="${esc(link.from)}" data-b="${esc(link.to)}" pathLength="1" style="--i:${ev.nodes.findIndex((n) => n.id === link.to)}"/>`).join("");
    // Arrowheads are drawn as lines of their own: WebKit (the Mac app) cannot give an SVG marker the colour of its line
    for (const line of [...g.children]) {
      const len = line.getTotalLength(), end = line.getPointAtLength(len), by = line.getPointAtLength(Math.max(0, len - 5));
      const tip = document.createElementNS("http://www.w3.org/2000/svg", "path"), a = Math.atan2(end.y - by.y, end.x - by.x);
      tip.setAttribute("d", `M${[-0.55, 0, 0.55].map((s) => `${(end.x - (s && 7 * Math.cos(a + s))).toFixed(1)} ${(end.y - (s && 7 * Math.sin(a + s))).toFixed(1)}`).join("L")}`);
      tip.setAttribute("class", "parrow");
      tip.setAttribute("style", line.getAttribute("style"));
      Object.assign(tip.dataset, line.dataset);
      g.appendChild(tip);
    }
    stage.querySelectorAll(".pl").forEach((x) => x.remove());
    for (const { link, lx, ly, back } of result?.edges || []) {
      if (!link.label) continue;
      const s = document.createElement("span");
      s.className = `pl${back ? " back" : ""}`; s.textContent = link.label;
      s.dataset.a = link.from; s.dataset.b = link.to;
      Object.assign(s.style, back ? { right: `${W - lx + 6}px`, top: `${ly}px` } : { left: `${clamp(lx, 24, W - 24)}px`, top: `${ly}px` });
      stage.appendChild(s);
    }
    focus();
  }

  /** The open box and what it touches stay bright, the rest steps back. */
  function focus() {
    stage.classList.toggle("focus", !!open);
    const near = new Set([open]);
    stage.querySelectorAll("path[data-a], .pl").forEach((p) => {
      const on = p.dataset.a === open || p.dataset.b === open;
      p.classList.toggle("on", on);
      if (on) { near.add(p.dataset.a); near.add(p.dataset.b); }
    });
    for (const [id, b] of el) { b.classList.toggle("near", near.has(id)); b.classList.toggle("on", id === open); b.setAttribute("aria-expanded", String(id === open)); }
  }

  function show(id, { speak = false } = {}) {
    open = id;
    box.dataset.open = id || "";
    focus();
    panel.hidden = !id;
    if (!id) return;
    const n = byId.get(id), i = ev.nodes.indexOf(n), from = ev.sources?.[id];
    panel.innerHTML = `
      <div class="phead"><b>${esc(n.label)}</b><span>${i + 1}/${ev.nodes.length}</span>
        <button class="ibtn" data-go="-1" title="${T("prevBox")}" aria-label="${T("prevBox")}" ${i ? "" : "disabled"}>${PREV}</button>
        <button class="ibtn" data-go="1" title="${T("nextBox")}" aria-label="${T("nextBox")}" ${i < ev.nodes.length - 1 ? "" : "disabled"}>${NEXT}</button>
        <button class="ibtn" data-close title="${T("closeBox")}" aria-label="${T("closeBox")}">${CLOSE}</button></div>
      ${n.more ? `<p>${inline(n.more)}</p>` : ""}
      ${from ? `<div class="pfrom md"><em>${T("inAnswer")}</em>${renderBlocks(from.from)}${from.rest.length ? `<button class="link prest" aria-expanded="false">${T("restOfPart", from.rest.length)}</button><div hidden>${items(from.rest)}</div>` : ""}</div>` : ""}
      ${n.file ? `<a class="chip" href="${esc(tools.link(n.file))}" title="${T("openEditor")}">${esc(n.file.split("/").pop())}</a>` : ""}
      <div class="pask">${["deeper", "simpler", "example"].map((k) => `<button data-ask="${k}">${T(k)}</button>`).join("")}</div>`;
    const rest = panel.querySelector(".prest");
    if (rest) rest.onclick = () => { rest.nextElementSibling.hidden = false; rest.remove(); };
    panel.querySelectorAll("[data-go]").forEach((b) => { b.onclick = () => step(+b.dataset.go); });
    panel.querySelector("[data-close]").onclick = () => { touring = false; show(null); el.get(id).focus(); };
    panel.querySelectorAll("[data-ask]").forEach((b) => { b.onclick = () => { if (tools.ask(b.dataset.ask, n.label)) panel.querySelectorAll("[data-ask]").forEach((x) => { x.disabled = true; }); }; });
    // The tour walks on by itself when the voice has finished with this box
    if (speak) tools.say([n.label, n.more || n.sub].filter(Boolean).join(". "), () => { if (touring && open === id) step(1); });
    panel.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }
  function step(k) {
    const next = ev.nodes[ev.nodes.findIndex((n) => n.id === open) + k];
    if (next) show(next.id, { speak: touring });
    else touring = false;
  }
  let touring = false;
  for (const [id, b] of el) b.onclick = () => { touring = false; show(open === id ? null : id); };
  box.querySelector(".ptour").onclick = () => { touring = true; show(ev.nodes[0].id, { speak: true }); };
  const leftBtn = box.querySelector(".pleftb"), leftBox = box.querySelector(".pleft");
  if (leftBtn) leftBtn.onclick = () => { leftBox.hidden = !leftBox.hidden; leftBtn.setAttribute("aria-expanded", String(!leftBox.hidden)); };
  box.onkeydown = (e) => {
    if (e.key === " " && e.target.closest("button, a")) return e.stopPropagation(); // Space presses the button here, it doesn't replay
    if (!open || e.target.closest("input, textarea")) return;
    const k = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (k) { e.preventDefault(); step(k); }
    else if (e.key === "Escape") { e.stopPropagation(); touring = false; tools.hush(); const b = el.get(open); show(null); b.focus(); }
  };

  box.classList.toggle("draw-in", !!tools.animate);
  new ResizeObserver(layout).observe(stage);
  layout();
  if (byId.has(box.dataset.open)) show(box.dataset.open);
}
