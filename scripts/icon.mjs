// mac/icon.svg → mac/AppIcon.icns (headless Chrome draws it, iconutil packs it).
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const mac = join(dirname(fileURLToPath(import.meta.url)), "..", "mac");
const CHROME = process.env.CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const work = mkdtempSync(join(tmpdir(), "lazypad-icon-"));
try {
  const page = join(work, "icon.html"), png = join(work, "icon.png"), set = join(work, "AppIcon.iconset");
  writeFileSync(page, `<style>html,body{margin:0;background:transparent}svg{display:block;width:1024px;height:1024px}</style>${readFileSync(join(mac, "icon.svg"), "utf8")}`);
  execFileSync(CHROME, ["--headless=new", `--user-data-dir=${join(work, "p")}`, "--hide-scrollbars", "--default-background-color=00000000", "--window-size=1024,1024", `--screenshot=${png}`, `file://${page}`], { stdio: "ignore", timeout: 40_000 });
  mkdirSync(set);
  for (const n of [16, 32, 128, 256, 512]) for (const k of [1, 2]) {
    execFileSync("sips", ["-z", String(n * k), String(n * k), png, "--out", join(set, `icon_${n}x${n}${k === 2 ? "@2x" : ""}.png`)], { stdio: "ignore" });
  }
  execFileSync("iconutil", ["-c", "icns", set, "-o", join(mac, "AppIcon.icns")]);
  if (process.argv[2]) writeFileSync(process.argv[2], readFileSync(png));
} finally { rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
