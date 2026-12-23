// Runs the board with a made-up session in a temporary HOME and takes screenshots with headless Chrome.
// --native draws the page as the Mac app shows it, with the connect screen.
//   node scripts/demo.mjs <out-dir> [--lang en|tr] [--light] [--width 560] [--height 820] [--native]
// --app <Lazypad.app> uses the real Mac app window instead of Chrome (needs screen recording permission).
// --cards shows one card of every kind and fails if the board logs an error.
// --pictures <file.json> draws the picture events of a saved history, each in its own screenshot.
// --tabs shows two projects at once: one finished with a question, one still working.
// Never touches the real ~/.lazypad or ~/.claude.
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import WebSocket from "ws";
import { client, health, makeEnv, postHook, sleep, startHub, waitFor } from "../test/helpers.js";

const args = process.argv.slice(2);
const opt = (name, d) => { const i = args.indexOf(`--${name}`); return i < 0 ? d : args[i + 1]; };
const out = resolve(args[0] && !args[0].startsWith("--") ? args[0] : "dist/shots");
const lang = opt("lang", "en"), light = args.includes("--light");
const width = Number(opt("width", 560)), height = Number(opt("height", 820));
const CHROME = process.env.CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

const e = await makeEnv({ LAZYPAD_GRACE_MS: "60000", LAZYPAD_LANG: lang });
const profile = mkdtempSync(join(tmpdir(), "lazypad-chrome-"));
let chrome;
const stop = setTimeout(() => { console.error("demo: took too long"); process.exit(1); }, 55_000);

const SHOP = "/work/web-shop", API = "/work/orders-api";
const hook = (project_dir, hook_event_name, more = {}) => postHook(e, { session_id: `s:${project_dir}`, project_dir, cwd: project_dir, hook_event_name, ...more });

async function page() {
  chrome = spawn(CHROME, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--hide-scrollbars", "--mute-audio", "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
  let err = "";
  chrome.stderr.on("data", (c) => { err += c; });
  const base = await waitFor(() => err.match(/ws:\/\/([^/]+)\//)?.[1], "Chrome", 15_000);
  const [target] = (await (await fetch(`http://${base}/json`)).json()).filter((t) => t.type === "page");
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => ws.once("open", r));
  let n = 0;
  const wait = new Map();
  ws.on("message", (raw) => { const m = JSON.parse(raw); if (m.method === "Runtime.exceptionThrown") { console.error("page error:", m.params.exceptionDetails.exception?.description); process.exitCode = 1; } if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") { console.error("page error:", ...m.params.args.map((a) => a.description ?? a.value)); process.exitCode = 1; } wait.get(m.id)?.(m); wait.delete(m.id); });
  const cmd = (method, params = {}) => new Promise((r, no) => { const id = ++n; wait.set(id, (m) => m.error ? no(new Error(m.error.message)) : r(m.result)); ws.send(JSON.stringify({ id, method, params })); });
  await cmd("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: false });
  await cmd("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: light ? "light" : "dark" }] });
  await cmd("Page.enable");
  await cmd("Runtime.enable");
  if (args.includes("--native")) await cmd("Page.addScriptToEvaluateOnNewDocument", { source: "window.webkit = { messageHandlers: { lazypad: { postMessage() {} } } };" });
  return {
    cmd,
    go: (url) => cmd("Page.navigate", { url }),
    js: async (expression) => (await cmd("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })).result.value,
    shot: async (name) => {
      await sleep(900); // cards slide in
      writeFileSync(join(out, `${name}.png`), Buffer.from((await cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));
      console.log(join(out, `${name}.png`));
    },
  };
}

const FRAME = ["studio.purpfox.lazypad", "NSWindow Frame LazypadMain"];
let frame;
const frameOf = () => { try { return execFileSync("defaults", ["read", ...FRAME], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).replace(/\n$/, ""); } catch { return null; } };
/** The real app in the temporary HOME, already connected with a stand-in for the claude command. */
async function appWindow(app) {
  const bin = join(e.home, ".local", "bin"), node = join(app, "Contents/Helpers/node"), entry = join(app, "Contents/Resources/lazypad/src/index.js");
  mkdirSync(bin, { recursive: true });
  mkdirSync(join(e.home, ".claude"));
  writeFileSync(join(bin, "claude"), `#!/bin/sh\n[ "$2" = add ] || exit 0\nshift 6\nprintf '{"mcpServers":{"lazypad":{"command":"%s","args":["%s"]}}}' "$1" "$2" > "$HOME/.claude.json"\n`, { mode: 0o755 });
  const env = { ...e.env, CFFIXED_USER_HOME: e.home, PATH: "/usr/bin:/bin", LAZYPAD_LANG: "" };
  mkdirSync(join(e.home, ".lazypad"));
  writeFileSync(join(e.home, ".lazypad", "config.json"), JSON.stringify({ lang }));
  if (!args.includes("--connect-screen")) console.log("connect", execFileSync(node, [entry, "connect", "claude", "codex", "gemini"], { env, encoding: "utf8" }).trim().split("\n").at(-1));
  frame = frameOf(); // the app shares its saved window size with an installed Lazypad: put it back at the end
  chrome = spawn(join(app, "Contents/MacOS/Lazypad"), ["-look", light ? "light" : "dark", "-silent", "YES", "-pinned", "YES", "-NSWindow Frame LazypadMain", `200 60 ${width} ${height} 0 0 1512 982 `, "-updateCheckedAt", String(Date.now() / 1000)], { env, stdio: "ignore" });
  await waitFor(() => health(e), "hub started by the app", 15_000);
  await waitFor(async () => (await health(e)).boards > 0, "board open in the app", 15_000);
  const find = `import CoreGraphics
for w in CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as! [[String: Any]] where w[kCGWindowOwnerPID as String] as? Int == ${chrome.pid} {
  let b = w[kCGWindowBounds as String] as! [String: Any]
  if (b["Height"] as! Double) > 300, (w[kCGWindowLayer as String] as? Int ?? 9) < 9 { print(w[kCGWindowNumber as String]!); break } }`;
  writeFileSync(join(profile, "find.swift"), find);
  const id = execFileSync("swift", [join(profile, "find.swift")], { encoding: "utf8" }).trim();
  if (!id) throw new Error("the app window is not on screen");
  return {
    js: async () => {},
    shot: async (name) => { await sleep(1300); execFileSync("screencapture", ["-x", "-o", `-l${id}`, join(out, `${name}.png`)]); console.log(join(out, `${name}.png`)); },
  };
}

const PICTURES = {
  en: {
    answer: "Checkout was slow because the cart was read three times for every order.\n\n- The price query had no index, so it scanned 2.1 million rows.\n- I added an index on `orders.cart_id`; the query now takes 95 ms.\n- If the index build fails on staging, the old query keeps working.\n- The old coupon table can be deleted after March 14, once there is a backup.",
    shapes: {
      flow: { shape: "flow", title: "Checkout waited for a missing index", nodes: [
        { id: "a", label: "Customer pays", kind: "person" }, { id: "b", label: "Cart is read", sub: "3 times", kind: "problem", quote: "the cart was read three times" },
        { id: "s", label: "Stock", sub: "80 ms", kind: "data" }, { id: "c", label: "Price query", sub: "no index", kind: "data", tone: "bad", quote: "The price query had no index", more: "Without an index the database walks through every row, one by one." },
        { id: "d", label: "Is there an index?", kind: "decision" }, { id: "e", label: "Scans 2.1 M rows", tone: "bad" }, { id: "f", label: "Fast answer", sub: "95 ms", kind: "result", quote: "the query now takes 95 ms", file: "db/orders.sql" }],
        links: [{ from: "a", to: "b" }, { from: "b", to: "s" }, { from: "b", to: "c" }, { from: "c", to: "d" }, { from: "d", to: "e", label: "no" }, { from: "d", to: "f", label: "yes" }, { from: "e", to: "b", label: "again" }] },
      timeline: { shape: "timeline", title: "The index goes live tonight", nodes: [{ id: "1", label: "Backup", sub: "20:00", kind: "data" }, { id: "2", label: "Build the index", sub: "22:00, about 6 minutes" }, { id: "3", label: "Check the numbers", kind: "decision" }, { id: "4", label: "Live for everyone", kind: "result" }] },
      layers: { shape: "layers", title: "A request passes three layers", nodes: [{ id: "p", label: "Checkout page", group: "Browser" }, { id: "q", label: "Cart API", group: "Server" }, { id: "r", label: "Price service", group: "Server", tone: "new" }, { id: "t", label: "Orders", group: "Database", kind: "data" }], links: [{ from: "p", to: "q", label: "every click" }, { from: "q", to: "t" }, { from: "r", to: "t" }] },
      cycle: { shape: "cycle", title: "Every fix is measured again", nodes: [{ id: "1", label: "Measure", kind: "data" }, { id: "2", label: "Find the slowest" }, { id: "3", label: "Fix one thing", kind: "idea" }, { id: "4", label: "Run the tests", kind: "result" }] },
      versus: { shape: "versus", title: "One read instead of three", nodes: [{ id: "1", label: "3 reads per order", group: "Before", tone: "bad" }, { id: "2", label: "1310 ms", group: "Before" }, { id: "3", label: "1 read per order", group: "After", tone: "ok" }, { id: "4", label: "95 ms", group: "After" }] },
    },
  },
  tr: {
    answer: "Ödeme yavaştı çünkü sepet her siparişte üç kez okunuyordu.\n\n- Fiyat sorgusunda indeks yoktu, bu yüzden 2,1 milyon satır taranıyordu.\n- `orders.cart_id` için indeks ekledim, sorgu artık 95 ms sürüyor.\n- Deneme sunucusunda indeks kurulamazsa eski sorgu çalışmaya devam eder.\n- Eski kupon tablosu yedek alındıktan sonra 14 Mart'ta silinebilir.",
    shapes: {
      flow: { shape: "flow", title: "Ödeme, eksik bir indeksi bekliyordu", nodes: [
        { id: "a", label: "Müşteri öder", kind: "person" }, { id: "b", label: "Sepet okunur", sub: "3 kez", kind: "problem", quote: "sepet her siparişte üç kez okunuyordu" },
        { id: "s", label: "Stok", sub: "80 ms", kind: "data" }, { id: "c", label: "Fiyat sorgusu", sub: "indeks yok", kind: "data", tone: "bad", quote: "Fiyat sorgusunda indeks yoktu", more: "İndeks olmayınca veritabanı bütün satırları tek tek dolaşır." },
        { id: "d", label: "İndeks var mı?", kind: "decision" }, { id: "e", label: "2,1 M satır taranır", tone: "bad" }, { id: "f", label: "Hızlı cevap", sub: "95 ms", kind: "result", quote: "sorgu artık 95 ms sürüyor", file: "db/orders.sql" }],
        links: [{ from: "a", to: "b" }, { from: "b", to: "s" }, { from: "b", to: "c" }, { from: "c", to: "d" }, { from: "d", to: "e", label: "hayır" }, { from: "d", to: "f", label: "evet" }, { from: "e", to: "b", label: "tekrar" }] },
      timeline: { shape: "timeline", title: "İndeks bu gece yayına giriyor", nodes: [{ id: "1", label: "Yedek", sub: "20:00", kind: "data" }, { id: "2", label: "İndeksi kur", sub: "22:00, yaklaşık 6 dakika" }, { id: "3", label: "Sayıları kontrol et", kind: "decision" }, { id: "4", label: "Herkese açık", kind: "result" }] },
      layers: { shape: "layers", title: "Bir istek üç katmandan geçer", nodes: [{ id: "p", label: "Ödeme sayfası", group: "Tarayıcı" }, { id: "q", label: "Sepet API", group: "Sunucu" }, { id: "r", label: "Fiyat servisi", group: "Sunucu", tone: "new" }, { id: "t", label: "Siparişler", group: "Veritabanı", kind: "data" }], links: [{ from: "p", to: "q", label: "her tıkta" }, { from: "q", to: "t" }, { from: "r", to: "t" }] },
      cycle: { shape: "cycle", title: "Her düzeltme yeniden ölçülür", nodes: [{ id: "1", label: "Ölç", kind: "data" }, { id: "2", label: "En yavaşı bul" }, { id: "3", label: "Tek şeyi düzelt", kind: "idea" }, { id: "4", label: "Testleri çalıştır", kind: "result" }] },
      versus: { shape: "versus", title: "Üç yerine tek okuma", nodes: [{ id: "1", label: "Siparişte 3 okuma", group: "Önce", tone: "bad" }, { id: "2", label: "1310 ms", group: "Önce" }, { id: "3", label: "Siparişte 1 okuma", group: "Sonra", tone: "ok" }, { id: "4", label: "95 ms", group: "Sonra" }] },
    },
  },
};

async function everyCard(p) {
  const s = await client(e, "/session"), dir = "/work/cards";
  s.json({ type: "hello", cwd: dir });
  await hook(dir, "UserPromptSubmit", { prompt: "Every card" });
  const show = (kind, title, data) => s.json({ type: "show", kind, title, data });
  const series = [{ name: "Before", values: [420, 1310, -200, 240] }, { name: "After", values: [60, 95, 80, 235] }];
  const batches = [
    () => { show("chart", "Bars", { chart: "bar", labels: ["Cart", "Prices", "Stock", "Payment"], series, unit: "ms" }); show("chart", "Lines", { chart: "line", labels: ["Mon", "Tue", "Wed", "Thu"], series }); },
    () => { show("table", "Table", { columns: ["Plan", "Price"], rows: [["Small", 5], ["Large", 20]] }); show("compare", "Compare", { left: { label: "Before", items: ["3 queries"] }, right: { label: "After", items: ["1 query"] } }); show("points", "Points", { items: [{ title: "Faster", text: "9x" }, { title: "Tested" }] }); },
    () => { show("code", "Code", { code: "const a = 1;", path: "src/a.js" }); show("diff", "Diff", { diff: "@@ -1 +1 @@\n-old\n+new", path: "src/a.js" }); show("files", "Files", { items: [{ path: "src/a.js", line: 3, note: "start here" }] }); },
    () => { s.json({ type: "page", title: "Page", html: "<h2>Hello</h2><p class=\"ok\">Drawn by Claude</p>" }); s.json({ type: "draw", title: "Draw", mermaid: "graph LR; A[One]-->B[Two]" }); s.json({ type: "say", text: "A spoken note", level: "info" }); s.json({ type: "progress", label: "Tests", current: 17, total: 42, unit: "tests" }); },
  ];
  // The living picture in each shape, then with a box open and with what it left out
  const pics = PICTURES[lang === "tr" ? "tr" : "en"];
  for (const [name, pic] of Object.entries(pics.shapes)) {
    s.json({ type: "picture", links: [], ...pic });
    await sleep(1700);
    await p.shot(`picture-${name}`);
  }
  await hook(dir, "Stop", { stop_hook_active: true, last_assistant_message: pics.answer });
  await sleep(300);
  await p.js(`[...document.querySelectorAll(".pic")][0].querySelectorAll(".pn")[3].click(); [...document.querySelectorAll(".pic")][0].scrollIntoView({ block: "start" }); scrollBy(0, -70)`);
  await p.shot("picture-open");
  await p.js(`{ const b = [...document.querySelectorAll(".pleftb")].pop(); b?.click(); b?.scrollIntoView({ block: "center" }); }`);
  await p.shot("picture-left");
  for (const [i, go] of batches.entries()) {
    go();
    await sleep(700);
    await p.js(`document.scrollingElement.scrollTo(0, 1e6); document.querySelectorAll("main, .feed, .stream").forEach((x) => x.scrollTo(0, 1e6))`);
    await p.shot(`cards-${i + 1}`);
  }
}

try {
  mkdirSync(out, { recursive: true });
  const app = opt("app", null);
  if (!app) await startHub(e);
  const p = app ? await appWindow(resolve(app)) : await page();
  if (!app) await p.go(`${e.base}/#t=${e.token()}`);
  await sleep(app ? 1500 : 500);
  await p.shot("1-empty");
  await p.js(`{ const s = document.createElement("style"); s.textContent = "#unlock { display: none !important }"; document.head.append(s); }`); // a hint for browsers only
  if (args.includes("--native")) {
    const setup = (s) => p.js(`window.__lpSetup(${JSON.stringify({ version: "0.5.0", ...s, tools: ["claude", "codex", "gemini"].map((id, i) => ({ id, name: ["Claude Code", "Codex", "Antigravity"][i], found: true, state: s.states[i] })) })})`);
    await setup({ states: ["none", "none", "none"] });
    await p.shot("1-connect");
    await setup({ states: ["connected", "none", "none"] });
    await p.shot("1-more");
    await setup({ states: ["connected", "connected", "none"], justConnected: ["claude", "codex"] });
    await p.shot("1-connected");
    await setup({ states: ["connected", "connected", "none"], newVersion: "0.6.0" });
    await p.js(`document.querySelector("#setupClose")?.click(); document.querySelector("#setBtn").click()`);
    await p.shot("1-settings");
    await p.js(`document.querySelector("#setBtn").click()`);
  }

  if (args.includes("--connect-screen")) throw "done";
  if (args.includes("--cards")) { await everyCard(p); throw "done"; }
  if (args.includes("--pictures")) {
    const s = await client(e, "/session");
    s.json({ type: "hello", cwd: "/work/pictures" });
    const list = JSON.parse(readFileSync(opt("pictures"), "utf8")).filter((ev) => ev.type === "picture");
    for (const [i, { title, lead, shape, nodes, links }] of list.entries()) {
      s.json({ type: "picture", title, lead, shape, nodes, links });
      await sleep(1900);
      await p.js(`[...document.querySelectorAll(".pic")].pop().scrollIntoView({ block: "start" }); scrollBy(0, -70)`);
      await p.shot(`${opt("name", "picture")}-${i + 1}`);
    }
    throw "done";
  }
  if (args.includes("--tabs")) {
    for (const dir of [API, SHOP]) { (await client(e, "/session")).json({ type: "hello", cwd: dir }); await sleep(150); }
    await hook(API, "UserPromptSubmit", { prompt: "Add rate limiting to the public API" });
    await hook(SHOP, "UserPromptSubmit", { prompt: "Checkout is slow" });
    await hook(API, "Stop", { stop_hook_active: true, last_assistant_message: "Rate limiting is on: 100 requests a minute per key.\n\n- Works for every public route\n- 18 tests pass\n\nShould I open a pull request?" });
    await p.shot("tabs");
    throw "done";
  }
  const board = await client(e);
  const shop = await client(e, "/session"), api = await client(e, "/session");
  shop.json({ type: "hello", cwd: SHOP }); api.json({ type: "hello", cwd: API });
  await sleep(100);
  await hook(SHOP, "UserPromptSubmit", { prompt: "Checkout is slow. Find out why and fix it." });
  shop.json({ type: "plan", title: "Make checkout fast", steps: ["Measure each request", "Find the slow query", "Add the index", "Run the tests"] });
  shop.json({ type: "step", label: "Measure each request", status: "done" });
  shop.json({ type: "step", label: "Find the slow query", status: "done" });
  shop.json({ type: "step", label: "Add the index", status: "doing" });
  shop.json({ type: "picture", title: "The cart is read three times per checkout", shape: "flow", nodes: [
    { id: "p", label: "Checkout page", kind: "start" }, { id: "c", label: "Cart API", sub: "3 reads per order", kind: "problem", tone: "bad", quote: "The cart is read once per checkout", more: "Each service loads the same cart again instead of getting it handed over." },
    { id: "r", label: "Prices", sub: "1310 ms", tone: "warn" }, { id: "s", label: "Stock", sub: "980 ms", tone: "warn" }, { id: "o", label: "Orders table", sub: "no index on cart_id", kind: "data", quote: "Added an index on orders.cart_id", more: "Without an index every read walks through 2.1 million rows.", file: "db/orders.sql" }],
    links: [{ from: "p", to: "c" }, { from: "c", to: "r" }, { from: "c", to: "s" }, { from: "r", to: "o" }, { from: "s", to: "o" }] });
  await hook(SHOP, "PostToolUse", { tool_name: "Edit", tool_input: { file_path: `${SHOP}/db/orders.sql` } });
  await hook(SHOP, "PostToolUse", { tool_name: "Edit", tool_input: { file_path: `${SHOP}/src/cart.ts` } });
  await hook(SHOP, "PostToolUse", { tool_name: "Bash", tool_input: { command: "npm test" } });
  await sleep(1200);
  await p.shot("2-working");
  await p.js(`[...document.querySelectorAll(".pic .pn")].find((n) => /Orders table/.test(n.textContent))?.click()`);
  await p.shot("2-inside");
  shop.json({ type: "show", kind: "chart", title: "Checkout is 6x faster with the index", data: { chart: "bar", labels: ["Cart", "Prices", "Stock", "Payment"], series: [{ name: "Before", values: [420, 1310, 980, 240] }, { name: "After", values: [60, 95, 80, 235] }], unit: "ms" } });
  await p.shot("3-chart");

  const wait = fetch(`${e.base}/permission`, { method: "POST", headers: { "content-type": "application/json", "x-lazypad-token": e.token() }, body: JSON.stringify({ session_id: `s:${SHOP}`, project_dir: SHOP, tool_name: "Bash", tool_input: { command: "npm run db:migrate -- --env staging", description: "Run the migration on staging" } }) }).catch(() => {});
  await p.shot("4-permission");
  if (!app) { await p.js(`document.querySelector("#status").click()`); await p.shot("4-steps"); await p.js(`document.querySelector("#status").click()`); }
  board.json({ type: "decide", id: (await board.seen((m) => m.type === "need", "permission card")).id, allow: true });
  await wait;
  shop.json({ type: "ask", id: "ask-1", question: "Ship the index now or tonight?", options: ["Tonight, when traffic is low", "Now"], multi: false });
  await p.shot("5-ask");
  board.json({ type: "answer", id: "ask-1", choice: "Tonight, when traffic is low" });

  await hook(API, "UserPromptSubmit", { prompt: "Add rate limiting" });
  await hook(API, "Stop", { last_assistant_message: "Rate limiting is on: 100 requests a minute per key." });
  await hook(SHOP, "Stop", { stop_hook_active: true, last_assistant_message: "Checkout now takes 0.5 seconds instead of 3.\n\n**What changed**\n\n- Added an index on `orders.cart_id`\n- The cart is read once per checkout\n- 42 tests pass\n\nShould I open a pull request?" });
  await p.shot("6-done");
  if (!app) {
    await p.js(`document.querySelector("#setBtn").click()`);
    await p.shot("7-settings");
  }
} catch (err) {
  if (err !== "done") throw err;
} finally {
  clearTimeout(stop);
  chrome?.kill();
  if (frame) { await sleep(300); execFileSync("defaults", ["write", ...FRAME, frame]); }
  if (args.includes("--app")) { try { await fetch(`${e.base}/shutdown`, { method: "POST", headers: { "x-lazypad-token": e.token() } }); } catch {} }
  await e.cleanup();
  await sleep(200);
  rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
process.exit();
