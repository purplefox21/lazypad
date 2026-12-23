// The hook of Claude Code, Codex (`hook codex`) and Antigravity (`hook gemini`): passes the event to the hub.
// It never gets in the agent's way; when the hub is down it passes silently.
import { approveOwn, fromHub, startedOneShot, toHub } from "./agents.js";
import { ensureHub, exitWithParent, isBackgroundRun, postHub } from "./shared.js";

const agent = process.argv[3] || "claude";
// Antigravity expects JSON even when there is nothing to say
const leave = (out = agent === "gemini" ? "{}" : "") => (out ? process.stdout.write(out, () => process.exit(0)) : process.exit(0));
const skip = isBackgroundRun() || (agent !== "claude" && startedOneShot());
if (skip) leave();

const PERMISSION_WAIT_MS = 590_000; // settings.json'daki 600 sn sınırının altında

let input = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (c) => { input += c; });
process.stdin.on("end", async () => {
  if (skip) return;
  try {
    const h = toHub(agent, JSON.parse(input));
    if (!h) return leave();
    const own = approveOwn(agent, h);
    if (own) return leave(own);
    if (h.hook_event_name === "PreToolUse") return leave();
    // cwd, Claude `cd` yapınca değişir; sekme proje köküne bağlı kalmalı
    if (agent === "claude" && process.env.CLAUDE_PROJECT_DIR) h.project_dir = process.env.CLAUDE_PROJECT_DIR;
    if (["UserPromptSubmit", "PreInvocation"].includes(h.hook_event_name)) await ensureHub();
    // İzin isteği tahtadan cevap bekler; VS Code'daki kutu da bu sırada açıktır, hangisi önce cevaplarsa o geçerli
    const waits = h.hook_event_name === "PermissionRequest";
    if (waits) exitWithParent();
    const { out } = await postHub(waits ? "/permission" : "/hook", h, waits ? PERMISSION_WAIT_MS : 1500);
    if (out.startsWith("{")) return leave(fromHub(agent, out));
  } catch { /* merkez kapalıysa sessizce geç */ }
  leave();
});
