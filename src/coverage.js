// Ties a picture to the answer it stands for, so nothing gets lost between the two:
// which passage each node comes from, and which passages are in no node at all.
const plain = (s) => String(s ?? "").replace(/```[\s\S]*?```/g, " ").replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").replace(/<[^>]+>/g, " ").replace(/[*_`#>|]/g, " ");
const STOP = new Set(("the a an and or of to in on at is are was were be been it its this that these those for with as by from not no but if then so than into your you we i they he she can will would should has have had do does did " +
  "ve veya ya da de ki bir bu şu o için ile gibi ama fakat çok daha en her hem ise mi mı mu mü değil var yok olan olarak sonra önce kadar göre şey ben sen biz siz onlar ne").split(" "));

const lower = (s) => s.toLocaleLowerCase("tr").replace(/ı/g, "i").normalize("NFC");
/** Words that carry meaning, cut to a stem: "fiyatları" and "fiyatlar" are the same word here. */
export function stems(text) {
  return (lower(plain(text)).match(/\d+(?:[.,:]\d+)*|[\p{L}][\p{L}\p{N}]*/gu) || [])
    .filter((w) => !STOP.has(w) && (w.length > 1 || /\d/.test(w)))
    .map((w) => (/^\d/.test(w) ? w.replace(/,/g, ".") : w.slice(0, 5)));
}
const words = (text) => (lower(plain(text)).match(/[\p{L}\p{N}]+/gu) || []).join(" ");

/** The answer as separate passages: a paragraph, one list item, a table, a code block. */
export function passagesOf(blocks) {
  const out = [];
  // root: under which real heading, part: under which bold line or "…:" sentence inside it
  let h = null, root = 0, part = 0, n = 0;
  for (const b of blocks) {
    if (b.t === "h") { h = b.text; n++; if (b.sub) part = n; else { root = n; part = 0; } continue; }
    const at = out.length;
    if (b.t === "ul" || b.t === "ol") for (const text of b.items) out.push({ h, text, block: { t: "p", text } });
    else if (b.t === "table") out.push({ h, text: [b.columns, ...b.rows].map((r) => r.join(" ")).join("\n"), block: b });
    else if (b.t === "code") out.push({ h, text: b.text, block: b, code: true });
    else out.push({ h, text: b.text, block: b });
    for (const p of out.slice(at)) Object.assign(p, { root, part });
  }
  return out;
}

const SHORT_LIST = 4;
const share = (part, whole) => (part.length ? part.filter((w) => whole.has(w)).length / part.length : 0);

/**
 * pictures: [{ id, title, nodes }] drawn in this turn · shown: text of the other visuals of the turn.
 * Returns { sources: { pictureId: { nodeId: { from: [block], rest: [{ h, block }] } } }, left: [{ h, block }] }.
 * from: the passage the box stands for · rest: what else that section of the answer says and no box shows · left: sections without a box.
 * A number that is nowhere on the board always counts as left out.
 */
export function coverage(blocks, pictures, shown = []) {
  const passages = passagesOf(blocks).map((p) => ({ ...p, stems: stems(p.text), words: ` ${words(p.text)} `, head: ` ${words(p.h)} ` }));
  const sources = {}, linked = new Map();
  const pool = new Set(shown.flatMap(stems));
  for (const pic of pictures) {
    stems(pic.title).forEach((w) => pool.add(w));
    const mine = sources[pic.id] = {};
    for (const n of pic.nodes) {
      const all = stems([n.label, n.sub, n.more].join(" "));
      [...all, ...stems(n.quote)].forEach((w) => pool.add(w));
      const quote = words(n.quote);
      let hits = quote ? passages.filter((p) => p.words.includes(` ${quote} `)) : [];
      if (!hits.length && quote) hits = passages.filter((p) => p.head.includes(` ${quote} `)); // the quote is the heading itself
      if (!hits.length) {
        const set = new Set(all), quoted = new Set(stems(n.quote));
        const score = (p) => { const s = new Set(p.stems), k = [...s].filter((w) => set.has(w) || quoted.has(w)).length; return k < 2 ? 0 : k / Math.min(s.size, set.size + quoted.size); };
        const best = passages.map((p) => [score(p), p]).sort((a, b) => b[0] - a[0])[0];
        if (best && best[0] >= 0.4) hits = [best[1]];
      }
      hits = hits.slice(0, 3);
      if (!hits.length) continue;
      mine[n.id] = { from: hits.map((p) => p.block), rest: [] };
      hits.forEach((p) => { if (!linked.has(p)) linked.set(p, mine[n.id]); });
    }
  }
  const left = passages.filter((p) => {
    if (p.code) return !linked.has(p);
    const unique = [...new Set(p.stems)], numbers = unique.filter((w) => /^\d/.test(w));
    if (numbers.some((w) => !pool.has(w))) return true;
    if (linked.has(p) || unique.length < 4) return false;
    return share(unique, pool) < 0.55;
  });
  // A few leftovers are clearest as a plain list. In a long answer, the rest of a section opens in the box that stands for it; only what has no box at all is left over
  const near = (p, same) => [...linked.keys()].filter(same).sort((a, b) => Math.abs(passages.indexOf(a) - passages.indexOf(p)) - Math.abs(passages.indexOf(b) - passages.indexOf(p)))[0];
  const lost = left.length <= SHORT_LIST ? left : left.filter((p) => {
    const home = (p.part && near(p, (x) => x.part === p.part)) || (p.root && near(p, (x) => x.root === p.root));
    if (!home) return true;
    linked.get(home).rest.push({ h: p.h, block: p.block });
    return false;
  });
  return { sources, left: lost.map(({ h, block }) => ({ h, block })) };
}
