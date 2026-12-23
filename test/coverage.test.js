// The picture and the answer belong together: what is in the picture, where it comes from, and what is not in it.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { coverage, passagesOf, stems } from "../src/coverage.js";
import { parseAnswer } from "../src/logic.js";

const ANSWER = `Ödeme artık 3 saniye yerine 0,5 saniye sürüyor.

**Neden yavaştı**

Sepet her ödemede üç kez okunuyordu. Fiyat servisi indeks olmadığı için 1310 ms bekliyordu.

**Ne yaptım**

- \`orders.cart_id\` sütununa indeks ekledim
- Sepet artık istek başında bir kez okunuyor
- Yedekleme her gece saat 04:00'te çalışıyor, buna dokunmadım

\`\`\`sql
create index on orders (cart_id);
\`\`\``;
const blocks = parseAnswer(ANSWER).blocks;
const node = (id, label, more = "", quote = "") => ({ id, label, more, quote });

describe("coverage", () => {
  test("words match across suffixes and Turkish capitals", () => {
    assert.deepEqual(stems("Fiyatları"), stems("FİYATLAR"));
    assert.deepEqual(stems("1310 ms, 0,5"), ["1310", "ms", "0.5"]);
  });
  test("every list item is its own passage, under its heading", () => {
    const p = passagesOf(blocks);
    assert.equal(p.length, 6);
    assert.equal(p[2].h, "Ne yaptım");
  });
  test("a copied phrase points at exactly its passage", () => {
    const { sources } = coverage(blocks, [{ id: "p", title: "t", nodes: [node("a", "Tek okuma", "", "Sepet artık istek başında bir kez okunuyor")] }]);
    assert.equal(sources.p.a.from.length, 1);
    assert.match(sources.p.a.from[0].text, /bir kez okunuyor/);
  });
  test("without a phrase the closest passage is found, an unrelated node gets none", () => {
    const { sources } = coverage(blocks, [{ id: "p", title: "t", nodes: [node("a", "Fiyat servisi", "İndeks yok, 1310 ms bekliyor"), node("b", "Kedi maması")] }]);
    assert.match(sources.p.a.from[0].text, /1310 ms/);
    assert.equal(sources.p.b, undefined);
  });
  test("what the picture leaves out is listed, with its heading; code too", () => {
    const { left } = coverage(blocks, [{ id: "p", title: "Ödeme 3 saniyeden 0,5 saniyeye indi", nodes: [
      node("a", "Sepet üç kez okunuyordu", "Her ödemede"), node("b", "Fiyat servisi 1310 ms", "indeks olmadığı için bekliyordu"),
      node("c", "İndeks", "orders.cart_id sütununa eklendi"), node("d", "Sepet bir kez", "istek başında okunuyor")] }]);
    assert.deepEqual(left.map((l) => l.block.t), ["p", "code"]);
    assert.match(left[0].block.text, /04:00/);
    assert.equal(left[0].h, "Ne yaptım");
  });
  test("in a long answer the rest of a section goes into its box, a section without a box is listed", () => {
    const long = parseAnswer(`## 1. DNS\n\nSırayla bakılır:\n\n- Tarayıcı önbelleği hemen yanıtlar\n- İşletim sistemi hosts dosyasına bakar\n- Çözümleyici kök sunucuya sorar\n- Yetkili sunucu asıl kaydı döner\n\nCevap 300 saniye saklanır.\n\n## 2. Güvenlik\n\nDNSSEC kayıtları imzalar, sahte yanıt böylece anlaşılır.`).blocks;
    const { sources, left } = coverage(long, [{ id: "p", title: "t", nodes: [node("a", "DNS", "", "Tarayıcı önbelleği hemen yanıtlar")] }]);
    assert.deepEqual(sources.p.a.rest.map((r) => r.block.text.split(" ")[0]), ["İşletim", "Çözümleyici", "Yetkili", "Cevap"]);
    assert.deepEqual(left.map((l) => l.h), ["2. Güvenlik"]);
  });
  test("a quoted heading points at its section", () => {
    const { sources } = coverage(blocks, [{ id: "p", title: "t", nodes: [node("a", "Sebep", "", "Neden yavaştı")] }]);
    assert.match(sources.p.a.from[0].text, /üç kez/);
  });
  test("a missing number is always reported, even when the rest matches", () => {
    const b = parseAnswer("Fiyat servisi indeks olmadığı için yavaş ve 1310 ms bekliyor.").blocks;
    const pic = (label) => [{ id: "p", title: "Fiyat servisi yavaş", nodes: [node("a", label, "indeks olmadığı için bekliyor")] }];
    assert.equal(coverage(b, pic("Fiyat servisi")).left.length, 1);
    assert.equal(coverage(b, pic("Fiyat servisi 1310 ms")).left.length, 0);
  });
  test("other visuals of the same turn count as shown", () => {
    const b = parseAnswer("Yedekleme her gece saat 04:00'te çalışıyor.").blocks;
    assert.equal(coverage(b, [], ["Yedekleme gece 04:00 çalışır saat"]).left.length, 0);
    assert.equal(coverage(b, []).left.length, 1);
  });
  test("an empty answer or picture breaks nothing", () => {
    assert.deepEqual(coverage([], []), { sources: {}, left: [] });
    assert.deepEqual(coverage([], [{ id: "p", title: "", nodes: [] }]), { sources: { p: {} }, left: [] });
  });
});
