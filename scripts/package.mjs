// Builds dist/Lazypad-<version>.dmg: the app with its own Node and Lazypad's files, for Apple silicon and Intel.
//   node scripts/package.mjs                 app + disk image, signed with what this Mac has
//   node scripts/package.mjs --notarize P    also sends it to Apple with notarytool profile P and staples the answer
//   node scripts/package.mjs --plain         no arranged Finder window (for CI)
import { execFile, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const NODE = "v26.15.1"; // LTS; needs macOS 13.5, the same as LSMinimumSystemVersion in mac/Info.plist
const MACOS = "13.5";
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DIST = join(ROOT, "dist"), WORK = join(DIST, "work"), CACHE = join(DIST, "node");
const { version } = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
const APP = join(DIST, "Lazypad.app"), DMG = join(DIST, `Lazypad-${version}.dmg`);
const args = process.argv.slice(2);
const profile = args.includes("--notarize") ? args[args.indexOf("--notarize") + 1] : null;

const run = (cmd, ...a) => execFileSync(cmd, a, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 1 << 28 });
const later = promisify(execFile);
const step = (s) => console.log(`· ${s}`);

async function nodeFor(arch) {
  const name = `node-${NODE}-darwin-${arch}`, dir = join(CACHE, name), bin = join(dir, "bin", "node");
  if (existsSync(bin) && existsSync(join(dir, "LICENSE"))) return dir;
  mkdirSync(CACHE, { recursive: true });
  const tar = join(CACHE, `${name}.tar.gz`), base = `https://nodejs.org/dist/${NODE}`;
  const [, { stdout: sums }] = await Promise.all([later("curl", ["-fsSL", "-o", tar, `${base}/${name}.tar.gz`]), later("curl", ["-fsSL", `${base}/SHASUMS256.txt`])]);
  const want = sums.split("\n").find((l) => l.endsWith(`  ${name}.tar.gz`))?.split(" ")[0];
  const got = createHash("sha256").update(readFileSync(tar)).digest("hex");
  if (!want || want !== got) throw new Error(`${name}: checksum does not match nodejs.org`);
  run("tar", "-xzf", tar, "-C", CACHE, `${name}/bin/node`, `${name}/LICENSE`);
  rmSync(tar);
  return dir;
}

async function compile(arch) {
  const out = join(WORK, `Lazypad-${arch}`);
  await later("xcrun", ["swiftc", "-O", "-target", `${arch}-apple-macos${MACOS}`, join(ROOT, "mac", "Lazypad.swift"), "-o", out,
    "-framework", "Cocoa", "-framework", "WebKit", "-framework", "AVFoundation", "-framework", "UserNotifications"]);
  return out;
}

function sign(target, ...extra) {
  const hardened = identity === "-" ? [] : ["--options", "runtime", identity.startsWith("Developer ID") ? "--timestamp" : "--timestamp=none"];
  run("codesign", "--force", "--sign", identity, ...hardened, ...extra, target);
}
const identity = (() => {
  const list = run("security", "find-identity", "-v", "-p", "codesigning");
  return list.match(/"(Developer ID Application: [^"]+)"/)?.[1] ?? list.match(/"(Apple Development: [^"]+)"/)?.[1] ?? "-";
})();

// ---------------------------------------------------------------- the app
rmSync(WORK, { recursive: true, force: true });
rmSync(APP, { recursive: true, force: true });
const contents = join(APP, "Contents"), code = join(contents, "Resources", "lazypad"), node = join(contents, "Helpers", "node");
for (const d of [WORK, code, join(contents, "MacOS"), join(contents, "Helpers")]) mkdirSync(d, { recursive: true });

step(`Lazypad ${version}: compiling, getting Node ${NODE} and the packages`);
for (const f of ["src", "board", "package.json", "package-lock.json", "LICENSE", "README.md"]) cpSync(join(ROOT, f), join(code, f), { recursive: true, filter: (p) => !p.endsWith(".DS_Store") });
const [swift, nodes] = await Promise.all([
  Promise.all(["arm64", "x86_64"].map(compile)),
  Promise.all(["arm64", "x64"].map(nodeFor)),
  later("npm", ["ci", "--omit=dev", "--ignore-scripts", "--no-audit", "--no-fund"], { cwd: code }),
]);
run("lipo", "-create", ...swift, "-output", join(contents, "MacOS", "Lazypad"));
run("lipo", "-create", ...nodes.map((d) => join(d, "bin", "node")), "-output", node);
chmodSync(node, 0o755);
cpSync(join(nodes[0], "LICENSE"), join(contents, "Resources", "node-LICENSE.txt"));
rmSync(join(code, "node_modules", ".bin"), { recursive: true, force: true });
(function slim(dir) { // type files and source maps are not used at run time
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) slim(p);
    else if (/\.(map|d\.[mc]?ts)$/.test(e.name)) rmSync(p);
  }
})(join(code, "node_modules"));

const plist = join(contents, "Info.plist");
cpSync(join(ROOT, "mac", "Info.plist"), plist);
for (const k of ["CFBundleVersion", "CFBundleShortVersionString"]) run("plutil", "-replace", k, "-string", version, plist);
cpSync(join(ROOT, "mac", "AppIcon.icns"), join(contents, "Resources", "AppIcon.icns"));

step(`Signing: ${identity}`);
sign(node, "--entitlements", join(ROOT, "mac", "node.entitlements"), "--identifier", "studio.purpfox.lazypad.node");
sign(APP);
run("codesign", "--verify", "--strict", "--deep", APP);

// ---------------------------------------------------------------- the disk image
step("Disk image");
rmSync(DMG, { force: true });
const stage = join(WORK, "stage");
mkdirSync(stage);
run("ditto", APP, join(stage, "Lazypad.app"));
symlinkSync("/Applications", join(stage, "Applications"));
let arranged = false;
if (!args.includes("--plain")) {
  try { arrange(); arranged = true; } catch (e) { step(`plain window (${String(e.stderr || e.message).trim().slice(0, 140)})`); }
}
if (!arranged) run("hdiutil", "create", "-volname", "Lazypad", "-srcfolder", stage, "-ov", "-format", "ULFO", DMG);

/** Finder writes the window's look itself: icon places and the picture with the arrow. */
function arrange() {
  const mount = "/Volumes/Lazypad", rw = join(WORK, "rw.dmg"), art = join(ROOT, "mac", "dmg-background.tiff");
  if (existsSync(mount)) throw new Error(`${mount} is already open`);
  mkdirSync(join(stage, ".background"));
  cpSync(art, join(stage, ".background", "art.tiff"));
  run("hdiutil", "create", "-volname", "Lazypad", "-srcfolder", stage, "-ov", "-fs", "HFS+", "-format", "UDRW", rw);
  run("hdiutil", "attach", rw, "-noautoopen", "-noverify");
  try {
    execFileSync("osascript", ["-"], { timeout: 60_000, stdio: ["pipe", "pipe", "pipe"], input: `
      tell application "Finder" to tell disk "Lazypad"
        open
        tell container window
          set current view to icon view
          set toolbar visible to false
          set statusbar visible to false
          set bounds to {240, 140, 880, 568}
        end tell
        set o to icon view options of container window
        set arrangement of o to not arranged
        set icon size of o to 112
        set position of item "Lazypad.app" to {170, 180}
        set position of item "Applications" to {470, 180}
        set background picture of o to file ".background:art.tiff"
        update without registering applications
        delay 1
        close
      end tell` });
    for (let i = 0; i < 20 && !existsSync(join(mount, ".DS_Store")); i++) run("sleep", "0.5");
    if (!existsSync(join(mount, ".DS_Store"))) throw new Error("Finder did not keep the window");
    run("sync");
  } finally {
    try { run("hdiutil", "detach", mount); } catch { run("sleep", "2"); run("hdiutil", "detach", mount, "-force"); }
  }
  run("hdiutil", "convert", rw, "-format", "ULFO", "-o", DMG);
}
if (identity !== "-") run("codesign", "--force", "--sign", identity, identity.startsWith("Developer ID") ? "--timestamp" : "--timestamp=none", DMG);

if (profile) {
  step("Waiting for Apple");
  const answer = JSON.parse(run("xcrun", "notarytool", "submit", DMG, "--keychain-profile", profile, "--wait", "--output-format", "json"));
  if (answer.status !== "Accepted") throw new Error(`Apple said ${answer.status}: xcrun notarytool log ${answer.id} --keychain-profile ${profile}`);
  run("xcrun", "stapler", "staple", DMG);
}
rmSync(WORK, { recursive: true, force: true });
const sha256 = createHash("sha256").update(readFileSync(DMG)).digest("hex");
writeFileSync(`${DMG}.sha256`, `${sha256}  Lazypad-${version}.dmg\n`);
console.log(JSON.stringify({ dmg: DMG, megabytes: Math.round(statSync(DMG).size / 1e6), sha256, identity, arranged, notarized: !!profile }, null, 2));
