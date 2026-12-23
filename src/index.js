#!/usr/bin/env node
/**
 * Lazypad — Claude Code, Codex ve Antigravity (Gemini) için sesli + görsel tahta.
 *
 *   lazypad                 MCP sunucusu (Claude Code bunu kendisi başlatır)
 *   lazypad setup           Claude Code'a bağla + hook'lar + Mac uygulaması
 *   lazypad connect <a>     Bağla: claude | codex | gemini (birden çok yazılabilir)
 *   lazypad disconnect <a>  Yalnızca o aracın bağlantısını kaldır
 *   lazypad uninstall       Hepsini geri al
 *   lazypad app             Sadece Mac uygulamasını (yeniden) derle
 *   lazypad open            Tahtayı şimdi aç
 *   lazypad mode <m>        Tahta nerede açılsın: auto | app | browser | none
 *   lazypad stop            Merkezi kapat (Claude bir sonraki işte yeniden başlatır)
 *   lazypad hub | hook | wait | ensure | remove   (iç kullanım, uygulama çağırır)
 */
import { BASE, ensureHub, ensureOwnHub, launchBoard, probeHub, readConfig, stopHub, writeConfig } from "./shared.js";
import { LANGS, t } from "./i18n.js";

const [cmd, arg, ...rest] = process.argv.slice(2);

switch (cmd) {
  case undefined:
    await import("./mcp.js");
    break;
  case "hub":
    await import("./hub.js");
    break;
  case "hook":
    await import("./hook.js");
    break;
  case "wait":
    await import("./wait.js");
    break;
  case "setup":
    await (await import("./setup.js")).setup();
    break;
  case "uninstall":
    await (await import("./setup.js")).uninstall();
    break;
  case "app":
    (await import("./setup.js")).buildApp();
    break;
  case "mode": {
    if (!["auto", "app", "browser", "none"].includes(arg)) {
      console.log(t("modeNow", readConfig().open || "auto"));
      break;
    }
    writeConfig({ open: arg });
    console.log(t("modeSet", arg));
    break;
  }
  case "lang": {
    if (arg !== "auto" && !LANGS.includes(arg)) { console.log(t("langNow", readConfig().lang || "auto")); break; }
    writeConfig({ lang: arg });
    await stopHub(); // yeni dille yeniden başlasın
    console.log(t("langSet", arg));
    break;
  }
  case "status":
    console.log(JSON.stringify((await import("./setup.js")).status()));
    break;
  // Uygulamanın düğmeleri: sonuç son satırda JSON
  case "ensure":
    console.log(JSON.stringify(await ensureOwnHub() ? { ok: true } : { ok: false, error: await probeHub() === "foreign" ? t("portTaken", BASE) : t("hubFailed") }));
    break;
  case "connect":
  case "disconnect":
  case "remove": {
    const setup = await import("./setup.js");
    try { await setup[cmd](...[arg, ...rest].filter(Boolean)); console.log(JSON.stringify({ ok: true })); }
    catch (e) { console.log(JSON.stringify({ ok: false, error: e.message.trim() })); process.exitCode = 1; }
    break;
  }
  case "open": {
    if (!await ensureHub()) {
      console.log(await probeHub() === "foreign"
        ? t("portTaken", BASE)
        : t("hubFailed"));
      process.exitCode = 1;
      break;
    }
    const where = launchBoard(arg || readConfig().open);
    console.log(where === "app" ? t("openingApp") : t("openingBrowser", BASE));
    break;
  }
  case "stop":
    console.log(await stopHub() ? t("hubStopped") : t("hubNotRunning"));
    break;
  case "help":
  case "--help":
  case "-h":
    console.log(t("usage"));
    break;
  default:
    console.log(t("usage"));
    process.exitCode = 1;
}
