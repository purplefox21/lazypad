// Layout of the living picture: whatever Claude sends, boxes stay inside, never overlap, and lines never cross a box.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { layoutCycle, layoutFlow, layoutSnake, linkBoxes, spread } from "../board/picture.js";

const N = (...ids) => ids.map((id) => ({ id, label: `Kutu ${id}` }));
const L = (...pairs) => pairs.map((p) => ({ from: p[0], to: p[1], label: p[2] }));
const tall = (n, w) => 40 + Math.ceil((n.label.length * 8) / Math.max(40, w - 40)) * 18;

function sound({ pos, height }, width) {
  const boxes = [...pos.entries()];
  for (const [id, b] of boxes) {
    assert.ok([b.x, b.y, b.w, b.h].every(Number.isFinite), `${id} has numbers`);
    assert.ok(b.x >= -0.5 && b.x + b.w <= width + 0.5, `${id} inside: ${b.x} + ${b.w} of ${width}`);
    assert.ok(b.y >= -0.5 && b.y + b.h <= height + 0.5, `${id} inside vertically`);
  }
  for (const [i, [a, p]] of boxes.entries()) for (const [b, q] of boxes.slice(i + 1)) {
    assert.ok(p.x + p.w <= q.x + 0.5 || q.x + q.w <= p.x + 0.5 || p.y + p.h <= q.y + 0.5 || q.y + q.h <= p.y + 0.5, `${a} and ${b} overlap`);
  }
}
/** Points along a path made of M, L, C and Q. */
function trace(d) {
  const out = []; let at;
  for (const [, c, args] of d.matchAll(/([MLCQ])([^MLCQ]+)/g)) {
    const p = args.trim().split(/\s+/).map((q) => q.split(",").map(Number)), from = at;
    at = p.at(-1);
    if (c === "M") continue;
    const all = [from, ...p];
    for (let k = 0; k <= 20; k++) {
      let level = all;
      while (level.length > 1) level = level.slice(1).map((q, i) => q.map((v, j) => level[i][j] + (v - level[i][j]) * (k / 20)));
      out.push(level[0]);
    }
  }
  return out;
}
const inside = (b, x, y) => x > b.x + 1 && x < b.x + b.w - 1 && y > b.y + 1 && y < b.y + b.h - 1;

describe("picture layout", () => {
  test("a chain goes down, one box under the other", () => {
    const r = layoutFlow(N("a", "b", "c"), L("ab", "bc"), 520, tall);
    sound(r, 520);
    assert.ok(r.pos.get("a").y < r.pos.get("b").y && r.pos.get("b").y < r.pos.get("c").y);
    assert.equal(r.edges.length, 2);
  });
  test("branches sit side by side under their parent", () => {
    const r = layoutFlow(N("a", "b", "c", "d"), L("ab", "ac", "bd", "cd"), 520, tall), mid = (id) => r.pos.get(id).x + r.pos.get(id).w / 2;
    sound(r, 520);
    assert.equal(r.pos.get("b").y, r.pos.get("c").y);
    assert.ok(Math.abs(mid("a") - (mid("b") + mid("c")) / 2) < 2 && Math.abs(mid("a") - mid("d")) < 2);
  });
  test("a loop doesn't hang, its way back runs on the side", () => {
    const r = layoutFlow(N("a", "b", "c"), L("ab", "bc", ["c", "a", "tekrar"], "aa"), 520, tall);
    sound(r, 490);
    assert.deepEqual(r.edges.map((e) => e.back), [false, false, true]);
  });
  test("too many boxes for the width continue below", () => {
    const ids = "abcdefghij".split("");
    for (const width of [280, 520, 640]) sound(layoutFlow(N("r", ...ids), ids.map((id) => ({ from: "r", to: id })), width, tall), width);
  });
  test("a line that skips rows passes next to the boxes", () => {
    const r = layoutFlow(N("a", "b", "c", "d"), L("ab", "bc", "cd", "ad"), 520, tall);
    sound(r, 520);
    const nums = r.edges.find((e) => e.link.to === "d" && e.link.from === "a").d.match(/-?[\d.]+,-?[\d.]+/g).map((p) => p.split(",").map(Number));
    for (const [x, y] of nums) for (const id of "bc") assert.ok(!inside(r.pos.get(id), x, y), `${id} at ${x},${y}`);
  });
  test("random pictures always come out clean", () => {
    let seed = 7;
    const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
    for (let k = 0; k < 400; k++) {
      const n = 2 + rnd(13), nodes = Array.from({ length: n }, (_, i) => ({ id: `n${i}`, label: "x".repeat(4 + rnd(44)) }));
      const links = Array.from({ length: rnd(n * 2) }, () => ({ from: `n${rnd(n)}`, to: `n${rnd(n)}`, label: rnd(3) ? "" : "evet" }));
      const width = [260, 340, 524, 604][rnd(4)];
      const r = layoutFlow(nodes, links, width, tall);
      sound(r, width);
      for (const e of r.edges) {
        assert.ok(!/NaN|undefined/.test(e.d));
        for (const [x, y] of trace(e.d)) {
          assert.ok(y > -1 && y < r.height + 1, `line leaves the picture at ${y} of ${r.height}`);
          for (const [id, b] of r.pos) assert.ok(!inside(b, x, y), `#${k} ${e.link.from}→${e.link.to} (${e.back ? "back" : "down"}) crosses ${id}`);
        }
      }
    }
  });
  test("a long plain chain winds in columns, anything else doesn't", () => {
    for (const n of [5, 6, 8, 9, 14]) for (const width of [340, 524, 604]) for (const label of ["", "yoksa"]) {
      const ids = "abcdefghijklmn".slice(0, n).split(""), links = ids.slice(1).map((to, i) => ({ from: ids[i], to, label }));
      const r = layoutSnake(N(...ids).reverse(), links, width, tall);
      sound(r, width);
      assert.equal(r.edges.length, n - 1);
      for (const e of r.edges) for (const [x, y] of trace(e.d)) for (const [id, b] of r.pos) assert.ok(!inside(b, x, y), `${n}/${width}: ${e.link.from}→${e.link.to} crosses ${id}`);
      assert.ok(r.height < layoutFlow(N(...ids), links, width, tall).height * 0.7);
    }
    assert.equal(layoutSnake(N(..."abcd"), L("ab", "bc", "cd"), 520, tall), null);
    assert.equal(layoutSnake(N(..."abcdef"), L("ab", "ac", "cd", "de", "ef"), 520, tall), null);
    assert.equal(layoutSnake(N(..."abcdef"), L("ab", "bc", "ca", "de", "ef"), 520, tall), null);
  });
  test("a cycle stays in its frame, with and without links", () => {
    for (let n = 3; n <= 8; n++) for (const width of [420, 524, 604]) {
      const nodes = N(..."abcdefgh".slice(0, n));
      const r = layoutCycle(nodes, [], width, tall);
      sound(r, width);
      assert.equal(r.edges.length, n);
    }
  });
  test("boxes keep their wish when there is room", () => {
    const items = [{ w: 100, want: 80 }, { w: 100, want: 400 }];
    spread(items, 520, 16);
    assert.deepEqual(items.map((i) => i.x), [30, 350]);
  });
  test("layers: links to a missing box are skipped", () => {
    const pos = new Map([["a", { x: 0, y: 0, w: 50, h: 20 }], ["b", { x: 0, y: 60, w: 50, h: 20 }]]);
    assert.equal(linkBoxes(pos, L("ab", "ax")).length, 1);
  });
});
