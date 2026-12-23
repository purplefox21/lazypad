// Kullanıcının gördüğü sunucu metinleri. Claude'a giden metinler hep İngilizcedir, burada durmaz.
import { spawnSync } from "node:child_process";
import { readConfig } from "./shared.js";

const TEXT = {
  en: {
    needsPermission: (tool) => `Needs your permission to use ${tool}`,
    needsPermissionAny: "Needs your permission",
    needsAnswer: "Needs an answer from you",
    waiting: "Waiting for you",
    planWaiting: "Waiting for you to approve the plan",
    stopped: (who, why) => `${who} stopped: ${why}.`,
    rate_limit: "it hit the rate limit",
    overloaded: "the service is overloaded",
    authentication_failed: "it could not sign in",
    billing_error: "there is a billing problem",
    server_error: "the server had an error",
    max_output_tokens: "the answer was too long and got cut off",
    unknownError: "something went wrong",
    done: "Done.",
    runCommand: "Wants to run a command",
    writeFile: (f) => `Wants to write a file: ${f}`,
    editFile: (f) => `Wants to change a file: ${f}`,
    editNotebook: (f) => `Wants to change a notebook: ${f}`,
    openPage: "Wants to open a web page",
    searchWeb: "Wants to search the web",
    useTool: (t) => `Wants to use ${t}`,
    codexHooks: "Codex can draw here, but Lazypad can't follow the conversation yet. Type /hooks in Codex and press t to trust it. You do this once.",
    allowed: "Allowed from the board",
    denied: "Denied from the board",
    deniedWhy: (why) => `Denied from the board: ${why}`,
    yourAnswer: (a) => `Your answer: ${a}`,
    changesAsked: (n) => `Changes requested: ${n}`,
    usage: `Usage: lazypad <command>

  setup              Connect to Claude Code, install the hooks and the Mac app
  connect <tool>     Connect one or more of: claude codex gemini
  disconnect <tool>  Undo that connection only
  uninstall          Undo all of it
  status             Show whether Lazypad is connected
  app                Build the Mac app again
  open [browser]     Open the board now
  mode <m>           Where the board opens: auto | app | browser | none
  lang <l>           Language: auto | en | tr
  stop               Stop the hub (it starts again when needed)`,
    modeNow: (m) => `Now: ${m}\nUsage: lazypad mode auto|app|browser|none`,
    modeSet: (m) => `The board will now open in: ${m}`,
    langNow: (l) => `Now: ${l}\nUsage: lazypad lang auto|en|tr`,
    langSet: (l) => `Language: ${l}`,
    portTaken: (url) => `${url} is used by another app. Pick another port with LAZYPAD_PORT.`,
    hubFailed: "The hub could not start.",
    openingApp: "Opening the app",
    openingBrowser: (url) => `Opening in the browser: ${url}`,
    hubStopped: "Hub stopped",
    hubNotRunning: "The hub was not running",
    noClaude: "  ✗ Claude Code was not found. Is it installed?",
    mcpFailed: (e) => `  ✗ Could not add the MCP server:\n${e}`,
    mcpAdded: "  ✓ Added to Claude Code as an MCP server",
    mcpRemoved: "  ✓ MCP server removed",
    mcpNone: "  · The MCP server was not registered",
    badSettings: (f) => `${f} could not be read (invalid JSON). Fix it and try again.`,
    hooksAdded: (f) => `  ✓ Automatic tracking (hooks) installed → ${f}`,
    codexInline: (f) => `${f} lists its MCP servers on one line, so Lazypad left it alone. Turn "mcp_servers = …" into [mcp_servers.name] sections and try again.`,
    hooksNone: "  · There were no hooks",
    hooksRemoved: "  ✓ Hooks removed",
    macOnly: "  · The Mac app only builds on macOS (the board opens in the browser)",
    noSwift: "  · Swift not found, the board opens in the browser. For the app: xcode-select --install, then npm run app",
    building: "  … Building the Mac app (can take a minute)",
    buildFailed: (e) => `  ✗ The build failed:\n${e}`,
    appInstalled: (p) => `  ✓ Lazypad.app installed → ${p}`,
    installing: "\nInstalling Lazypad\n",
    ready: "\nReady. Restart Claude Code and the board opens by itself.\n",
    addByHand: (c) => `\nAdd the MCP server by hand:\n  ${c}\n`,
    removing: "\nRemoving Lazypad\n",
    appDeleted: "  ✓ App deleted",
    dataDeleted: (d) => `  ✓ Settings and access key deleted (${d})`,
    restartSessions: "\nRestart any open Claude Code sessions.\n",
  },
  tr: {
    needsPermission: (tool) => `${tool} için iznini bekliyor`,
    needsPermissionAny: "İznini bekliyor",
    needsAnswer: "Senden cevap bekliyor",
    waiting: "Seni bekliyor",
    planWaiting: "Plan onayını bekliyor",
    stopped: (who, why) => `${who} durdu: ${why}.`,
    rate_limit: "istek sınırına takıldı",
    overloaded: "servis çok yoğun",
    authentication_failed: "oturum doğrulanamadı",
    billing_error: "faturalandırma sorunu var",
    server_error: "sunucu hatası oldu",
    max_output_tokens: "cevap çok uzadığı için kesildi",
    unknownError: "bir hata oldu",
    done: "Bitti.",
    runCommand: "Komut çalıştırmak istiyor",
    writeFile: (f) => `Dosya yazmak istiyor: ${f}`,
    editFile: (f) => `Dosya değiştirmek istiyor: ${f}`,
    editNotebook: (f) => `Not defterini değiştirmek istiyor: ${f}`,
    openPage: "Web sayfası açmak istiyor",
    searchWeb: "Web'de aramak istiyor",
    useTool: (t) => `${t} aracını kullanmak istiyor`,
    codexHooks: "Codex burada çizebiliyor ama Lazypad konuşmayı henüz takip edemiyor. Codex'te /hooks yaz ve t tuşuyla güven. Bunu bir kez yaparsın.",
    allowed: "Tahtadan izin verildi",
    denied: "Tahtadan reddedildi",
    deniedWhy: (why) => `Tahtadan reddedildi: ${why}`,
    yourAnswer: (a) => `Cevabın: ${a}`,
    changesAsked: (n) => `Düzeltme istendi: ${n}`,
    usage: `Kullanım: lazypad <komut>

  setup              Claude Code'a bağla, hook'ları ve Mac uygulamasını kur
  connect <araç>     Şunlardan birini ya da birkaçını bağla: claude codex gemini
  disconnect <araç>  Yalnızca o bağlantıyı kaldır
  uninstall          Hepsini geri al
  status             Lazypad bağlı mı, göster
  app                Mac uygulamasını yeniden derle
  open [browser]     Tahtayı şimdi aç
  mode <m>           Tahta nerede açılsın: auto | app | browser | none
  lang <l>           Dil: auto | en | tr
  stop               Merkezi kapat (gerekince yeniden başlar)`,
    modeNow: (m) => `Şu an: ${m}\nKullanım: lazypad mode auto|app|browser|none`,
    modeSet: (m) => `Tahta artık şurada açılacak: ${m}`,
    langNow: (l) => `Şu an: ${l}\nKullanım: lazypad lang auto|en|tr`,
    langSet: (l) => `Dil: ${l}`,
    portTaken: (url) => `${url} başka bir uygulama tarafından kullanılıyor. LAZYPAD_PORT ile başka bir port seç.`,
    hubFailed: "Merkez başlatılamadı.",
    openingApp: "Uygulama açılıyor",
    openingBrowser: (url) => `Tarayıcıda açılıyor: ${url}`,
    hubStopped: "Merkez kapatıldı",
    hubNotRunning: "Merkez zaten kapalı",
    noClaude: "  ✗ Claude Code bulunamadı. Kurulu mu?",
    mcpFailed: (e) => `  ✗ MCP eklenemedi:\n${e}`,
    mcpAdded: "  ✓ Claude Code'a MCP olarak eklendi",
    mcpRemoved: "  ✓ MCP kaldırıldı",
    mcpNone: "  · MCP zaten kayıtlı değildi",
    badSettings: (f) => `${f} okunamadı (geçersiz JSON). Elle düzeltip tekrar dene.`,
    hooksAdded: (f) => `  ✓ Otomatik takip (hook'lar) kuruldu → ${f}`,
    codexInline: (f) => `${f} MCP sunucularını tek satırda tutuyor, bu yüzden Lazypad dokunmadı. "mcp_servers = …" satırını [mcp_servers.ad] bölümlerine çevirip tekrar dene.`,
    hooksNone: "  · Hook yoktu",
    hooksRemoved: "  ✓ Hook'lar kaldırıldı",
    macOnly: "  · Mac uygulaması sadece macOS'ta derlenir (tahta tarayıcıda açılır)",
    noSwift: "  · Swift bulunamadı, tahta tarayıcıda açılır. Uygulama için: xcode-select --install, sonra npm run app",
    building: "  … Mac uygulaması derleniyor (bir dakika sürebilir)",
    buildFailed: (e) => `  ✗ Derleme olmadı:\n${e}`,
    appInstalled: (p) => `  ✓ Lazypad.app kuruldu → ${p}`,
    installing: "\nLazypad kuruluyor\n",
    ready: "\nHazır. Claude Code'u yeniden başlat, tahta kendiliğinden açılacak.\n",
    addByHand: (c) => `\nMCP elle eklenmeli:\n  ${c}\n`,
    removing: "\nLazypad kaldırılıyor\n",
    appDeleted: "  ✓ Uygulama silindi",
    dataDeleted: (d) => `  ✓ Ayarlar ve erişim anahtarı silindi (${d})`,
    restartSessions: "\nAçık Claude Code oturumlarını yeniden başlat.\n",
  },
};
export const LANGS = Object.keys(TEXT);
export const TEXT_KEYS = Object.fromEntries(LANGS.map((l) => [l, Object.keys(TEXT[l])]));

function systemLang() {
  let first = "";
  if (process.platform === "darwin") { // arka plan süreçlerinde LANG boştur
    first = spawnSync("defaults", ["read", "-g", "AppleLanguages"], { encoding: "utf8", timeout: 2000 }).stdout?.match(/[a-z]{2,3}(?=[-"\s,)])/)?.[0] || "";
  }
  return (first || process.env.LC_ALL || process.env.LANG || "").toLowerCase().startsWith("tr") ? "tr" : "en";
}

let current = null;
/** LAZYPAD_LANG > ayarlarda seçilen dil > sistem dili (Türkçe değilse İngilizce). */
export function getLang() {
  if (current) return current;
  const chosen = process.env.LAZYPAD_LANG || readConfig().lang;
  return (current = LANGS.includes(chosen) ? chosen : systemLang());
}
export const refreshLang = () => { current = null; return getLang(); };

export function t(key, ...args) {
  const v = TEXT[getLang()][key] ?? TEXT.en[key];
  return typeof v === "function" ? v(...args) : v;
}
