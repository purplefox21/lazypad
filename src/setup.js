// Kurulum / kaldırma / Mac uygulaması derleme
import { spawnSync } from "node:child_process";
import { accessSync, constants, cpSync, existsSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync, mkdirSync, rmSync, renameSync, copyFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { CONFIG_DIR, ENTRY, ROOT, VERSION, APP_PATHS, stopHub } from "./shared.js";
import { AGENTS } from "./agents.js";
import { t } from "./i18n.js";

const SETTINGS = join(homedir(), ".claude", "settings.json");
// Sık gelen olaylar arka planda çalışır, Claude'u hiç bekletmez. SessionEnd varsayılan süresinde kalır,
// yoksa çıkış gecikebilir. Tur sınırları sıralı işlensin diye UserPromptSubmit ve Stop eşzamanlıdır.
// PermissionRequest tahtadan cevap bekler (VS Code'daki kutu da açıktır). "wait" tahtayı dinler: her mesajda ve
// tur bitince yenilenir. SessionStart'ta değil: ilk mesajdan önce Claude uyanmıyor, yazı sırada beklemeli.
const WAIT = { sub: "wait", asyncRewake: true, timeout: 86_400 };
const HOOK_EVENTS = {
  UserPromptSubmit: [{ timeout: 5 }, WAIT],
  PostToolUse: [{ async: true }],
  PostToolUseFailure: [{ async: true }],
  Notification: [{ async: true }],
  PermissionRequest: [{ timeout: 600 }],
  Stop: [{ timeout: 5 }, WAIT],
  StopFailure: [{ timeout: 5 }, WAIT],
  SessionEnd: [{}],
};
// Bizim hook'umuz: bu kurulum ya da eski adla (codeeasy) yapılmış kurulumlar
const isOurs = (h) => typeof h?.command === "string" && / (hook|wait)( codex)?$/.test(h.command) &&
  (h.command.includes(ENTRY) || /(codeeasy|lazypad)[^"]*src[\\/]index\.js"? (hook|wait)$/i.test(h.command));

const say = (s) => console.log(s);
const run = (cmd, args) => spawnSync(cmd, args, { stdio: "pipe", encoding: "utf8", shell: process.platform === "win32" });

/** PATH'teki node: Homebrew'in sürümlü yolu (Cellar/…) güncellemeden sonra yok olur, hook'lar kırılır. */
function nodePath() {
  const found = run(process.platform === "win32" ? "where" : "which", ["node"]).stdout?.split(/\r?\n/)[0]?.trim();
  try { if (found && realpathSync(found) === realpathSync(process.execPath)) return found; } catch {}
  return process.execPath;
}
const NODE = nodePath();

// ---------------------------------------------------------------- claude komutu
const canRun = (p) => { try { accessSync(p, constants.X_OK); return statSync(p).isFile(); } catch { return false; } };

/** Finder'dan açılan uygulamanın PATH'i kısadır: bilinen yerlere, en son VS Code eklentisinin içindekine bakılır. */
export function findClaude() {
  const onPath = run(process.platform === "win32" ? "where" : "which", ["claude"]).stdout?.split(/\r?\n/)[0]?.trim();
  if (onPath) return onPath;
  const h = homedir();
  const known = [join(h, ".local/bin/claude"), join(h, ".claude/local/claude"), "/opt/homebrew/bin/claude", "/usr/local/bin/claude"].find(canRun);
  if (known) return known;
  for (const editor of [".vscode", ".vscode-insiders", ".cursor", ".windsurf"]) {
    const dir = join(h, editor, "extensions");
    let names = [];
    try { names = readdirSync(dir).filter((n) => n.startsWith("anthropic.claude-code-")); } catch {}
    const found = names.map((n) => join(dir, n, "resources", "native-binary", "claude")).filter(canRun)
      .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];
    if (found) return found;
  }
  return null;
}
/** PATH'te ya da bilinen yerlerde bir komut. */
function findProgram(name, more = []) {
  const onPath = run(process.platform === "win32" ? "where" : "which", [name]).stdout?.split(/\r?\n/)[0]?.trim();
  return onPath || [join(homedir(), ".local/bin", name), `/opt/homebrew/bin/${name}`, `/usr/local/bin/${name}`, ...more].find(canRun) || null;
}
const claude = (args) => run(findClaude() || "claude", args);

// ---------------------------------------------------------------- MCP kaydı
function registerMcp() {
  claude(["mcp", "remove", "--scope", "user", "codeeasy"]); // eski ad
  claude(["mcp", "remove", "--scope", "user", "lazypad"]);
  const r = claude(["mcp", "add", "--scope", "user", "lazypad", "--", NODE, ENTRY]);
  if (r.error) throw new Error(t("noClaude"));
  if (r.status !== 0) throw new Error(t("mcpFailed", r.stderr || r.stdout));
  say(t("mcpAdded"));
}
function unregisterMcp() {
  const r = claude(["mcp", "remove", "--scope", "user", "lazypad"]);
  say(r.status === 0 ? t("mcpRemoved") : t("mcpNone"));
}

// ---------------------------------------------------------------- ayar dosyaları
function loadJson(file) {
  if (!existsSync(file)) return {};
  const raw = readFileSync(file, "utf8");
  try { return raw.trim() ? JSON.parse(raw) : {}; }
  catch { throw new Error(t("badSettings", file)); }
}
const KEEP_BACKUPS = 5;
/** Her değişiklikten önce: ilk hali ayrıca saklanır (üstüne yazılmaz), tarihli yedeklerin son beşi kalır. */
function backup(file) {
  const first = file + ".lazypad-backup";
  if (!existsSync(first)) copyFileSync(file, first);
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 19);
  copyFileSync(file, `${first}-${stamp}`);
  const dir = dirname(file), prefix = basename(first) + "-";
  const dated = readdirSync(dir).filter((n) => n.startsWith(prefix) && /^\d{8}-\d{6}\.\d{3}$/.test(n.slice(prefix.length))).sort();
  for (const n of dated.slice(0, -KEEP_BACKUPS)) rmSync(join(dir, n), { force: true });
}
function saveText(file, text) {
  mkdirSync(dirname(file), { recursive: true });
  if (existsSync(file)) {
    if (readFileSync(file, "utf8") === text) return;
    backup(file);
  }
  // Yarıda kesilirse ayarlar bozulmasın; dosya bağlantıysa (dotfiles) bağlantı korunsun
  const target = existsSync(file) ? realpathSync(file) : file;
  const tmp = `${target}.lazypad-${process.pid}`;
  writeFileSync(tmp, text, { mode: existsSync(target) ? statSync(target).mode & 0o777 : 0o600 });
  renameSync(tmp, target);
}
const saveJson = (file, o) => saveText(file, JSON.stringify(o, null, 2) + "\n");
const readOr = (file) => (existsSync(file) ? readFileSync(file, "utf8") : "");
/** Kaldırınca: geriye ilk hali kaldıysa dosya harfi harfine o haline döner; hiç yoktuysa ve boş kaldıysa silinir. */
function saveRemoved(file, text, sameAs) {
  const first = file + ".lazypad-backup";
  if (existsSync(first) && sameAs(readFileSync(first, "utf8"), text)) return saveText(file, readFileSync(first, "utf8"));
  if (!existsSync(first) && sameAs("", text)) return rmSync(file, { force: true });
  saveText(file, text);
}
const sameText = (a, b) => a.trim() === b.trim();
const sameJson = (a, b) => { try { return JSON.stringify(JSON.parse(a.trim() || "{}")) === JSON.stringify(JSON.parse(b)); } catch { return false; } };
function editJson(file, edit) {
  if (!existsSync(file)) return;
  const o = loadJson(file);
  edit(o);
  saveRemoved(file, JSON.stringify(o, null, 2) + "\n", sameJson);
}

// ---------------------------------------------------------------- hook kaydı
function stripOurs(s) {
  for (const ev of Object.keys(s.hooks || {})) {
    s.hooks[ev] = s.hooks[ev]
      .map((g) => ({ ...g, hooks: (g.hooks || []).filter((h) => !isOurs(h)) }))
      .filter((g) => g.hooks.length);
    if (!s.hooks[ev].length) delete s.hooks[ev];
  }
  if (s.hooks && !Object.keys(s.hooks).length) delete s.hooks;
}
/** Uygulama "Kaldır" denmeden silinirse hook sessizce geçer; yoksa Claude Code her mesajda hata gösterir. */
const hookCommand = (sub) => { // sub: "hook", "wait", "hook codex", "hook gemini"
  const call = `"${NODE}" "${ENTRY}" ${sub}`;
  return process.platform === "win32" ? call : `[ ! -x "${NODE}" ] || [ ! -f "${ENTRY}" ] || ${call}`;
};
const ourHooks = (s, events = HOOK_EVENTS) => Object.keys(events).flatMap((ev) => (s.hooks?.[ev] || []).flatMap((g) => g.hooks || []).filter(isOurs));
function withHooks(s, events = HOOK_EVENTS, main = "hook") {
  stripOurs(s);
  s.hooks ??= {};
  for (const [ev, entries] of Object.entries(events)) {
    s.hooks[ev] ??= [];
    for (const { sub = main, ...opts } of entries) {
      s.hooks[ev].push({ hooks: [{ type: "command", command: hookCommand(sub), ...opts }] });
    }
  }
  return s;
}
export function installHooks() {
  saveJson(SETTINGS, withHooks(loadJson(SETTINGS)));
  say(t("hooksAdded", SETTINGS));
}
export function removeHooks() {
  if (!existsSync(SETTINGS)) return say(t("hooksNone"));
  editJson(SETTINGS, stripOurs);
  say(t("hooksRemoved"));
}

// ---------------------------------------------------------------- Mac uygulaması
export function buildApp() {
  if (process.platform !== "darwin") { say(t("macOnly")); return false; }
  const swiftc = run("xcrun", ["--find", "swiftc"]);
  if (swiftc.status !== 0) {
    say(t("noSwift"));
    return false;
  }
  const work = join(tmpdir(), "lazypad-app-" + process.pid);
  const app = join(work, "Lazypad.app");
  try {
    mkdirSync(join(app, "Contents", "MacOS"), { recursive: true });
    mkdirSync(join(app, "Contents", "Resources"), { recursive: true });
    const plist = join(app, "Contents", "Info.plist");
    copyFileSync(join(ROOT, "mac", "Info.plist"), plist);
    for (const [k, v] of [["LazypadNode", NODE], ["LazypadEntry", ENTRY]]) run("plutil", ["-insert", k, "-string", v, plist]);
    for (const k of ["CFBundleVersion", "CFBundleShortVersionString"]) run("plutil", ["-replace", k, "-string", VERSION, plist]);
    const icon = join(ROOT, "mac", "AppIcon.icns");
    if (existsSync(icon)) copyFileSync(icon, join(app, "Contents", "Resources", "AppIcon.icns"));
    say(t("building"));
    const b = run("xcrun", [
      "swiftc", "-O", join(ROOT, "mac", "Lazypad.swift"),
      "-o", join(app, "Contents", "MacOS", "Lazypad"),
      "-framework", "Cocoa", "-framework", "WebKit", "-framework", "AVFoundation", "-framework", "UserNotifications",
    ]);
    if (b.status !== 0) { say(t("buildFailed", b.stderr)); return false; }
    run("codesign", ["--force", "--deep", "-s", "-", app]);
    const dest = APP_PATHS[1]; // ~/Applications
    mkdirSync(dirname(dest), { recursive: true });
    rmSync(dest, { recursive: true, force: true });
    try { renameSync(app, dest); }
    catch (e) {
      if (e.code !== "EXDEV") throw e; // geçici dizin başka diskteyse
      cpSync(app, dest, { recursive: true, verbatimSymlinks: true });
    }
    say(t("appInstalled", dest));
    return true;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------- Codex
const CODEX = process.env.CODEX_HOME || join(homedir(), ".codex");
const CODEX_HOOKS = join(CODEX, "hooks.json"), CODEX_CONFIG = join(CODEX, "config.toml");
const CODEX_EVENTS = {
  UserPromptSubmit: [{ timeout: 5 }],
  PostToolUse: [{ async: true, timeout: 5 }],
  PermissionRequest: [{ timeout: 600 }],
  Stop: [{ timeout: 5 }],
  Interrupt: [{ timeout: 3 }],
  SessionEnd: [{ timeout: 3 }],
};
// Bir karar sorusu on dakika bekleyebilir; Codex araçları normalde bir dakikada keser
const CODEX_MCP = `[mcp_servers.lazypad]\ncommand = ${JSON.stringify(NODE)}\nargs = [${JSON.stringify(ENTRY)}]\ntool_timeout_sec = 620\n`;
const codexText = () => readOr(CODEX_CONFIG);
const withoutCodexMcp = (toml) => toml.replace(/\n?^\[mcp_servers\.(?:"lazypad"|lazypad)(?:\.[^\]\n]*)?\][^\n]*\n?(?:(?!\s*\[)[^\n]*\n?)*/gm, "");
const codex = {
  found: () => !!findProgram("codex", ["/Applications/Codex.app/Contents/Resources/codex", "/Applications/ChatGPT.app/Contents/Resources/codex"]) || existsSync(CODEX_CONFIG),
  state() {
    const toml = codexText(), hooks = ourHooks(loadJson(CODEX_HOOKS), CODEX_EVENTS);
    const here = toml.includes(CODEX_MCP) && JSON.stringify(hooks) === JSON.stringify(ourHooks(withHooks({}, CODEX_EVENTS, "hook codex"), CODEX_EVENTS));
    return here ? "connected" : hooks.length || withoutCodexMcp(toml) !== toml ? "other" : "none";
  },
  connect() {
    const hooks = loadJson(CODEX_HOOKS), toml = withoutCodexMcp(codexText());
    if (/^\s*mcp_servers\s*=/m.test(toml)) throw new Error(t("codexInline", CODEX_CONFIG));
    saveText(CODEX_CONFIG, `${toml}${toml && !toml.endsWith("\n") ? "\n" : ""}${toml ? "\n" : ""}${CODEX_MCP}`);
    saveJson(CODEX_HOOKS, withHooks(hooks, CODEX_EVENTS, "hook codex"));
  },
  disconnect() {
    editJson(CODEX_HOOKS, stripOurs);
    if (existsSync(CODEX_CONFIG)) saveRemoved(CODEX_CONFIG, withoutCodexMcp(codexText()), sameText);
  },
};

// ---------------------------------------------------------------- Antigravity (Gemini): uygulama, IDE ve agy aynı dosyaları okur
const GEMINI = join(homedir(), ".gemini", "config");
const GEMINI_HOOKS = join(GEMINI, "hooks.json"), GEMINI_MCP = join(GEMINI, "mcp_config.json");
const geminiHooks = () => {
  const one = (timeout) => ({ type: "command", command: hookCommand("hook gemini"), timeout });
  return {
    PreInvocation: [one(5)],
    PreToolUse: [{ matcher: "call_mcp_tool|mcp_lazypad_.*", hooks: [one(5)] }], // yalnızca kendi araçlarımız sorusuz geçsin diye
    PostToolUse: [{ matcher: "*", hooks: [one(5)] }],
    Stop: [one(5)],
  };
};
const geminiMcp = () => ({ command: NODE, args: [ENTRY] });
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const gemini = {
  found: () => !!findProgram("agy") || ["Antigravity", "Antigravity IDE"].some((n) => existsSync(`/Applications/${n}.app`) || existsSync(join(homedir(), "Applications", `${n}.app`))),
  state() {
    const hooks = loadJson(GEMINI_HOOKS).lazypad, mcp = loadJson(GEMINI_MCP).mcpServers?.lazypad;
    return same(hooks, geminiHooks()) && same(mcp, geminiMcp()) ? "connected" : hooks || mcp ? "other" : "none";
  },
  connect() {
    const hooks = loadJson(GEMINI_HOOKS), mcp = loadJson(GEMINI_MCP); // ikisi de okunabiliyorsa yaz
    saveJson(GEMINI_MCP, { ...mcp, mcpServers: { ...mcp.mcpServers, lazypad: geminiMcp() } });
    saveJson(GEMINI_HOOKS, { ...hooks, lazypad: geminiHooks() });
  },
  disconnect() {
    editJson(GEMINI_HOOKS, (o) => { delete o.lazypad; });
    editJson(GEMINI_MCP, (o) => { delete o.mcpServers?.lazypad; if (o.mcpServers && !Object.keys(o.mcpServers).length) delete o.mcpServers; });
  },
};

// ---------------------------------------------------------------- Claude Code
const claudeCode = {
  found: () => !!findClaude(),
  state() {
    let mcp = null;
    try { mcp = JSON.parse(readFileSync(join(homedir(), ".claude.json"), "utf8")).mcpServers?.lazypad ?? null; } catch {}
    const hooks = ourHooks(loadJson(SETTINGS));
    // Eski sürümün hook'ları da "other" sayılır: yeniden bağlanınca güncellenir
    const here = mcp?.command === NODE && !!mcp.args?.includes(ENTRY) && same(hooks, ourHooks(withHooks({})));
    return here ? "connected" : mcp || hooks.length ? "other" : "none";
  },
  /** MCP eklenemezse hook'lar da kurulmaz, yarım kurulum kalmaz. */
  connect() {
    loadJson(SETTINGS); // bozuk ayar dosyasında hiçbir şeye başlamadan dur
    registerMcp();
    installHooks();
  },
  disconnect() { removeHooks(); unregisterMcp(); },
};

// ---------------------------------------------------------------- durum (uygulamanın kurulum ekranı okur)
const TOOLS = { claude: claudeCode, codex, gemini };
/** connected: bu kurulum tam bağlı · other: Lazypad başka bir yerden ya da eski sürümden kurulmuş · none: bağlı değil · broken: ayar dosyası okunamıyor */
export function status() {
  const tools = Object.entries(TOOLS).map(([id, tool]) => {
    let state;
    try { state = tool.state(); } catch { state = "broken"; }
    return { id, name: AGENTS[id].product, found: tool.found(), state };
  });
  return { tools, state: tools.some((x) => x.state === "connected") ? "connected" : "none" };
}

const pick = (ids) => (ids.length ? ids : ["claude"]).map((id) => { if (!TOOLS[id]) throw new Error(t("usage")); return TOOLS[id]; });
/** Uygulamadaki "Bağla": seçilen araçlar. Biri olmazsa diğerleri yine bağlanır, hata sonunda söylenir. */
export async function connect(...ids) {
  const errors = [];
  for (const tool of pick(ids)) try { tool.connect(); } catch (e) { errors.push(e.message.trim()); }
  if (errors.length) throw new Error(errors.join("\n"));
}
/** Yalnızca bu aracın bağlantısı kalkar; geçmiş ve ayarlar kalır. */
export async function disconnect(...ids) {
  for (const tool of pick(ids)) tool.disconnect();
}

/** Uygulamadaki "Lazypad'i kaldır": bütün bağlantılar, geçmiş ve ayarlar. Uygulamanın kendisi kalır, onu kullanıcı siler. */
export async function remove() {
  const errors = [];
  for (const tool of Object.values(TOOLS)) try { if (tool === claudeCode || tool.state() !== "none") tool.disconnect(); } catch (e) { errors.push(e.message.trim()); }
  if (errors.length) throw new Error(errors.join("\n"));
  await stopHub();
  rmSync(CONFIG_DIR, { recursive: true, force: true });
  say(t("dataDeleted", CONFIG_DIR));
}

// ---------------------------------------------------------------- komutlar
export async function setup() {
  say(t("installing"));
  let okMcp = true;
  try { registerMcp(); } catch (e) { okMcp = false; say(e.message); }
  try { installHooks(); } catch (e) { say("  ✗ " + e.message); }
  buildApp();
  await stopHub(); // eski sürüm çalışıyorsa yenisi bir sonraki oturumla başlasın
  say(okMcp
    ? t("ready")
    : t("addByHand", `claude mcp add --scope user lazypad -- "${NODE}" "${ENTRY}"`));
}

export async function uninstall() {
  say(t("removing"));
  try { await remove(); } catch (e) { say("  ✗ " + e.message); }
  for (const p of APP_PATHS) if (existsSync(p) && p.startsWith(homedir())) { rmSync(p, { recursive: true, force: true }); say(t("appDeleted")); }
  say(t("restartSessions"));
}
