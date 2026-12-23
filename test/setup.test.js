// Kurulumun ayar dosyasına yaptıkları. Geçici HOME kullanılır, gerçek ayarlara dokunulmaz.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, lstatSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, beforeEach, describe, test } from "node:test";
import { ROOT } from "./helpers.js";

const home = mkdtempSync(join(tmpdir(), "lazypad-setup-"));
const settings = join(home, ".claude", "settings.json");
const backup = settings + ".lazypad-backup";
after(() => rmSync(home, { recursive: true, force: true }));

// Süreç içinde HOME değiştirilmez: modül sabitleri ayrı süreçte doğru HOME ile hesaplansın
function run(fn, then = "", env = {}) {
  const code = `const m = await import(${JSON.stringify(join(ROOT, "src", "setup.js"))}); const r = await m.${fn}(); ${then}`;
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", code], { env: { ...process.env, HOME: home, ...env }, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
}
const read = () => JSON.parse(readFileSync(settings, "utf8"));
const commandsOf = (s, ev) => (s.hooks?.[ev] || []).flatMap((g) => g.hooks.map((h) => h.command));

const EVENTS = ["PostToolUse", "PostToolUseFailure", "Notification", "PermissionRequest", "SessionEnd"];
const WAITS_TOO = ["UserPromptSubmit", "Stop", "StopFailure"]; // bir de tahtayı dinleyen hook: iki kayıt

describe("hook kurulumu", () => {
  beforeEach(() => {
    rmSync(join(home, ".claude"), { recursive: true, force: true });
    mkdirSync(join(home, ".claude"), { recursive: true });
  });

  test("ayar dosyası yokken kurulur, tüm olaylar kayıtlı", () => {
    run("installHooks");
    const s = read();
    for (const ev of EVENTS) assert.equal(commandsOf(s, ev).length, 1, ev);
    for (const ev of WAITS_TOO) {
      assert.equal(commandsOf(s, ev).length, 2, ev);
      assert.ok(commandsOf(s, ev)[0].endsWith(" hook"), ev);
      assert.ok(commandsOf(s, ev)[1].endsWith(" wait"), ev);
    }
    assert.equal(commandsOf(s, "SessionStart").length, 0, "ilk mesajdan önce Claude uyanmıyor");
  });

  test("sık olaylar arka planda, tur sınırları eşzamanlı", () => {
    run("installHooks");
    const opt = (ev, i = 0) => read().hooks[ev][i].hooks[0];
    for (const ev of ["PostToolUse", "PostToolUseFailure", "Notification"]) assert.equal(opt(ev).async, true, ev);
    for (const ev of ["UserPromptSubmit", "Stop", "StopFailure", "PermissionRequest"]) assert.equal(opt(ev).async, undefined, ev);
    assert.equal(opt("PermissionRequest").timeout, 600);
    assert.equal(opt("SessionEnd").timeout, undefined, "SessionEnd süresi uzatılmamalı");
    for (const ev of WAITS_TOO) {
      assert.equal(opt(ev, 1).asyncRewake, true, ev);
      assert.equal(opt(ev, 1).sub, undefined, "iç alan ayara yazılmamalı");
    }
    for (const ev of ["PostToolUse", "Notification"]) assert.equal(read().hooks[ev][0].matcher, undefined, ev);
  });

  test("tekrar kurmak hook'ları çoğaltmaz", () => {
    run("installHooks"); run("installHooks"); run("installHooks");
    for (const ev of EVENTS) assert.equal(commandsOf(read(), ev).length, 1, ev);
    for (const ev of WAITS_TOO) assert.equal(commandsOf(read(), ev).length, 2, ev);
  });

  test("kullanıcının ayarlarına dokunmaz", () => {
    const mine = { model: "opus", hooks: { Stop: [{ hooks: [{ type: "command", command: "afplay ding.wav" }] }], PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "./guard.sh" }] }] } };
    writeFileSync(settings, JSON.stringify(mine));
    run("installHooks");
    let s = read();
    assert.equal(s.model, "opus");
    assert.deepEqual(s.hooks.PreToolUse, mine.hooks.PreToolUse);
    assert.ok(commandsOf(s, "Stop").includes("afplay ding.wav"));
    assert.equal(commandsOf(s, "Stop").length, 3);
    run("removeHooks");
    assert.deepEqual(read(), mine, "kaldırınca ilk haline dönmeli");
  });

  test("eski adla (codeeasy) kurulan hook'lar temizlenir", () => {
    const old = { hooks: { Stop: [{ hooks: [{ type: "command", command: '"/usr/bin/node" "/x/codeeasy/src/index.js" hook' }] }] } };
    writeFileSync(settings, JSON.stringify(old));
    run("installHooks");
    assert.equal(commandsOf(read(), "Stop").filter((c) => c.includes("codeeasy")).length, 0);
  });

  test("yedek bir kez alınır, sonraki kurulumlar üstüne yazmaz", () => {
    writeFileSync(settings, JSON.stringify({ model: "ilk" }));
    run("installHooks");
    assert.deepEqual(JSON.parse(readFileSync(backup, "utf8")), { model: "ilk" });
    writeFileSync(settings, JSON.stringify({ model: "ikinci" }));
    run("installHooks");
    assert.deepEqual(JSON.parse(readFileSync(backup, "utf8")), { model: "ilk" });
  });

  test("her değişiklikten önce tarihli yedek alınır, son beşi kalır; değişiklik yoksa alınmaz", () => {
    const dated = () => readdirSync(join(home, ".claude")).filter((n) => /lazypad-backup-\d/.test(n));
    for (let i = 0; i < 7; i++) { writeFileSync(settings, JSON.stringify({ n: i })); run("installHooks"); }
    assert.equal(dated().length, 5);
    assert.deepEqual(JSON.parse(readFileSync(join(home, ".claude", dated().sort().at(-1)), "utf8")), { n: 6 });
    const before = dated();
    run("installHooks");
    assert.deepEqual(dated(), before, "aynı ayar yeniden yazılmamalı");
  });

  test("dosya izinleri gevşemez", () => {
    writeFileSync(settings, "{}", { mode: 0o600 });
    run("installHooks");
    assert.equal(statSync(settings).mode & 0o777, 0o600);
  });

  test("uygulama silinmişse hook sessizce geçer", () => {
    run("installHooks");
    const cmd = commandsOf(read(), "Stop")[0].replaceAll(join(ROOT, "src", "index.js"), "/yok/src/index.js");
    const r = spawnSync("/bin/sh", ["-c", cmd], { input: "{}", encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stderr, "");
  });

  test("bağla / durum / kaldır: sahte claude komutuyla uçtan uca, ayarlar ilk haline döner", () => {
    const bin = join(home, ".local", "bin");
    mkdirSync(bin, { recursive: true });
    writeFileSync(join(bin, "claude"), `#!${process.execPath}
const fs = require("fs"), f = process.env.HOME + "/.claude.json", a = process.argv.slice(2);
const d = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f)) : { mcpServers: {} };
if (a[1] === "add") d.mcpServers[a[4]] = { command: a[6], args: a.slice(7) };
else if (!d.mcpServers[a[4]]) process.exit(1); else delete d.mcpServers[a[4]];
fs.writeFileSync(f, JSON.stringify(d));`, { mode: 0o755 });
    const mine = { model: "opus" };
    writeFileSync(settings, JSON.stringify(mine));
    const PATH = `${dirname(process.execPath)}:/usr/bin:/bin`; // Finder'dan açılan uygulama gibi: claude PATH'te yok
    const state = () => JSON.parse(run("status", "console.log(JSON.stringify(r))", { PATH }).trim()).tools.find((x) => x.id === "claude");
    assert.equal(state().state, "none");
    assert.equal(state().found, true);
    run("connect", "", { PATH });
    assert.equal(state().state, "connected");
    const s = read(); s.hooks.Stop.pop(); writeFileSync(settings, JSON.stringify(s));
    assert.equal(state().state, "other", "eksik hook yeniden bağlanmayı önermeli");
    run("remove", "", { PATH, LAZYPAD_PORT: "1" });
    assert.ok(!existsSync(join(home, ".lazypad")), "geçmiş ve anahtar silinmeli");
    assert.equal(state().state, "none");
    assert.deepEqual(read(), mine);
  });

  test("Codex: bağla, tekrar bağla, kaldır; başka ayarlar harfi harfine kalır", () => {
    const dir = join(home, ".codex"), config = join(dir, "config.toml"), hooks = join(dir, "hooks.json");
    const mine = '# benim ayarım\nmodel = "gpt-5"\n\n[mcp_servers.other]\ncommand = "x"\nargs = [\n  "a",\n]'; // sonda satır sonu yok
    const myHooks = '{ "hooks": { "Stop": [ { "hooks": [ { "type": "command", "command": "say hi" } ] } ] } }';
    mkdirSync(dir, { recursive: true });
    writeFileSync(config, mine); writeFileSync(hooks, myHooks);
    const env = { CODEX_HOME: "" }, state = () => JSON.parse(run("status", "console.log(JSON.stringify(r))", env).trim()).tools.find((x) => x.id === "codex").state;
    const cli = (cmd, ...ids) => { const r = spawnSync(process.execPath, [join(ROOT, "src", "index.js"), cmd, ...ids], { env: { ...process.env, HOME: home, ...env, LAZYPAD_LANG: "en" }, encoding: "utf8" }); return { ...r, last: JSON.parse(r.stdout.trim().split("\n").at(-1)) }; };
    assert.equal(state(), "none");
    assert.equal(cli("connect", "codex").last.ok, true);
    assert.equal(cli("connect", "codex").last.ok, true);
    assert.equal(state(), "connected");
    const toml = readFileSync(config, "utf8"), h = JSON.parse(readFileSync(hooks, "utf8"));
    assert.ok(toml.startsWith(mine));
    assert.equal(toml.split("[mcp_servers.lazypad]").length, 2);
    assert.deepEqual(commandsOf(h, "Stop").map((c) => c.split(" ").slice(-2).join(" ")), ["say hi", "hook codex"]);
    assert.equal(commandsOf(h, "PermissionRequest").length, 1);
    writeFileSync(config, `${toml}\n[mcp_servers.later]\ncommand = "y"\n`);
    cli("disconnect", "codex");
    assert.match(readFileSync(config, "utf8"), /args = \[\n  "a",\n\]\n[\s\S]*\[mcp_servers\.later\]\ncommand = "y"\n$/, "sonradan eklenen kalmalı");
    assert.ok(!readFileSync(config, "utf8").includes("lazypad"));
    assert.equal(readFileSync(hooks, "utf8"), myHooks);
    writeFileSync(config, mine);
    cli("connect", "codex"); cli("disconnect", "codex");
    assert.equal(readFileSync(config, "utf8"), mine);
    assert.equal(state(), "none");
    writeFileSync(config, 'mcp_servers = { a = { command = "x" } }\n');
    const r = cli("connect", "codex");
    assert.equal(r.last.ok, false);
    assert.match(r.last.error, /one line/);
    assert.equal(readFileSync(config, "utf8"), 'mcp_servers = { a = { command = "x" } }\n');
  });
  test("Codex ve Antigravity: dosyalar hiç yoktuysa kaldırınca iz kalmaz, boş dosya boş kalır", () => {
    rmSync(join(home, ".codex"), { recursive: true, force: true });
    const dir = join(home, ".gemini", "config"), mcp = join(dir, "mcp_config.json"), hooks = join(dir, "hooks.json"), env = { CODEX_HOME: "" };
    mkdirSync(dir, { recursive: true });
    writeFileSync(mcp, "");
    const state = () => Object.fromEntries(JSON.parse(run("status", "console.log(JSON.stringify(r))", env).trim()).tools.map((x) => [x.id, x.state]));
    const cli = (...args) => spawnSync(process.execPath, [join(ROOT, "src", "index.js"), ...args], { env: { ...process.env, HOME: home, ...env }, encoding: "utf8" });
    assert.equal(cli("connect", "codex", "gemini").status, 0);
    assert.deepEqual([state().codex, state().gemini], ["connected", "connected"]);
    const h = JSON.parse(readFileSync(hooks, "utf8")).lazypad;
    assert.deepEqual(Object.keys(h), ["PreInvocation", "PreToolUse", "PostToolUse", "Stop"]);
    assert.ok(h.Stop[0].command.endsWith(" hook gemini"));
    assert.equal(cli("disconnect", "codex", "gemini").status, 0);
    assert.ok(!existsSync(join(home, ".codex", "config.toml")) && !existsSync(join(home, ".codex", "hooks.json")) && !existsSync(hooks));
    assert.equal(readFileSync(mcp, "utf8"), "");
    writeFileSync(mcp, "{bozuk");
    assert.equal(state().gemini, "broken");
    assert.equal(cli("connect", "gemini").status, 1);
    assert.equal(readFileSync(mcp, "utf8"), "{bozuk");
    assert.ok(!existsSync(hooks), "yarım kurulum kalmamalı");
  });

  test("bağlantı (symlink) olan ayar dosyası bağlantı kalır", () => {
    const real = join(home, "dotfiles-settings.json");
    writeFileSync(real, JSON.stringify({ model: "x" }));
    symlinkSync(real, settings);
    run("installHooks");
    assert.ok(lstatSync(settings).isSymbolicLink());
    assert.equal(JSON.parse(readFileSync(real, "utf8")).model, "x");
    assert.ok(JSON.parse(readFileSync(real, "utf8")).hooks.Stop);
    rmSync(real);
  });

  test("bozuk JSON'un üstüne yazmaz", () => {
    writeFileSync(settings, "{bozuk");
    const code = `const m = await import(${JSON.stringify(join(ROOT, "src", "setup.js"))}); m.installHooks();`;
    const r = spawnSync(process.execPath, ["--input-type=module", "-e", code], { env: { ...process.env, HOME: home }, encoding: "utf8" });
    assert.notEqual(r.status, 0);
    assert.equal(readFileSync(settings, "utf8"), "{bozuk");
  });

  test("Node yolu sürümlü Cellar dizini değil, PATH'teki yol", () => {
    run("installHooks");
    const cmd = commandsOf(read(), "Stop")[0];
    const which = spawnSync("which", ["node"], { encoding: "utf8" }).stdout.trim();
    assert.ok(cmd.includes(`|| "${which}" "`), cmd);
    assert.ok(!cmd.includes("/Cellar/"), cmd);
  });

  test("geçici dosya kalmaz", () => {
    run("installHooks");
    const left = spawnSync("ls", ["-a", join(home, ".claude")], { encoding: "utf8" }).stdout;
    assert.ok(!/lazypad-\d+/.test(left), left);
    assert.ok(existsSync(settings) && statSync(settings).size > 0);
  });
});
