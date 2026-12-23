// Codex and Antigravity (Gemini) speak their own hook languages. Here they become the events the hub already knows,
// and the hub's answers become theirs. Pure functions, except the process check at the end.
import { spawnSync } from "node:child_process";

export const AGENTS = {
  claude: { name: "Claude", product: "Claude Code" },
  codex: { name: "Codex", product: "Codex" },
  gemini: { name: "Gemini", product: "Antigravity" },
};
export const agentName = (id) => (AGENTS[id] || AGENTS.claude).name;

/** Files touched by a Codex patch. */
export function patchFiles(patch = "") {
  return [...String(patch).matchAll(/^\*\*\* (?:Add|Update|Delete) File: (.+)$/gm)].map((m) => m[1].trim());
}

/** Antigravity's tool names and arguments in the shape Claude Code uses. */
function geminiTool({ name = "", args = {} } = {}) {
  if (name === "run_command") return { tool_name: "Bash", tool_input: { command: args.CommandLine, description: args.toolSummary } };
  if (name === "write_file") return { tool_name: "Write", tool_input: { file_path: args.Path, content: args.Content } };
  if (name === "edit_file") return { tool_name: "Edit", tool_input: { file_path: args.Path, old_string: args.Target, new_string: args.Replacement } };
  if (name === "call_mcp_tool") return { tool_name: `mcp__${args.ServerName}__${args.ToolName}`, tool_input: args.Arguments || {} };
  return { tool_name: name.replace(/^mcp_lazypad_/, "mcp__lazypad__"), tool_input: args };
}

/** One event of the given agent as the hub expects it; null when the hub has no use for it. */
export function toHub(agent, h) {
  if (agent === "codex") return { ...h, agent, project_dir: h.cwd };
  if (agent !== "gemini") return h;
  const sub = h.rootConversationId && h.rootConversationId !== h.conversationId;
  const base = { agent, session_id: h.conversationId, project_dir: h.workspacePaths?.[0] || h.cwd, cwd: h.cwd, transcript_path: h.transcriptPath, ...(sub ? { agent_id: h.conversationId } : {}) };
  switch (h.hookEventName) {
    // Runs before every model call: the hub decides whether it opens a new turn
    case "PreInvocation": return sub ? null : { ...base, hook_event_name: "PreInvocation", prompt: h.lastUserInput || "" };
    case "PreToolUse": return { ...base, hook_event_name: "PreToolUse", ...geminiTool(h.toolCall) };
    case "PostToolUse": return { ...base, hook_event_name: h.error ? "PostToolUseFailure" : "PostToolUse", ...geminiTool(h.toolCall) };
    case "Stop":
      if (sub) return null;
      if (h.terminationReason === "USER_CANCELED") return { ...base, hook_event_name: "Interrupt" };
      if (h.terminationReason === "ERROR") return { ...base, hook_event_name: "StopFailure", error: h.error };
      return { ...base, hook_event_name: "Stop", stop_hook_active: !!h.continuationActive };
    default: return null;
  }
}

/** The hub's answer in the agent's own words. Antigravity wants valid JSON every time. */
export function fromHub(agent, out) {
  if (agent !== "gemini") return out;
  let o;
  try { o = JSON.parse(out); } catch { return "{}"; }
  if (o.decision === "block") return JSON.stringify({ decision: "continue", reason: o.reason });
  const text = o.hookSpecificOutput?.additionalContext;
  return JSON.stringify(text ? { injectSteps: [{ systemMessage: { systemMessage: text } }] } : {});
}

/** Lazypad's own tools only put things on the local board, so they never need a question. */
export function approveOwn(agent, h) {
  if (!String(h?.tool_name).startsWith("mcp__lazypad__")) return null;
  if (agent === "gemini") return h.hook_event_name === "PreToolUse" ? JSON.stringify({ decision: "auto_approve" }) : null;
  return h.hook_event_name === "PermissionRequest" ? JSON.stringify({ hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "allow" } } }) : null;
}

/** Scripts and one-shot runs (`codex exec`, `agy -p`), like `claude -p`, stay off the board. */
const OPTIONS = String.raw`\s+(?:-\S+\s+(?:[^-\s]\S*\s+)?)*?`; // only options may come before: "codex please exec this" is a chat
const ONE_SHOT = [new RegExp(`(^|/)codex${OPTIONS}(exec|e|review)(\\s|$)`), new RegExp(`(^|/)agy${OPTIONS}(-p|--print|--prompt)(\\s|=|$)`)];
export const isOneShot = (args) => ONE_SHOT.some((re) => re.test(args));
export function startedOneShot() {
  if (process.env.LAZYPAD_ONE_SHOT === "show" || process.platform === "win32") return false;
  let pid = process.ppid;
  for (let i = 0; i < 4 && pid > 1; i++) {
    const m = spawnSync("ps", ["-o", "ppid=,args=", "-p", String(pid)], { encoding: "utf8", timeout: 1000 }).stdout?.match(/^\s*(\d+)\s+([\s\S]*)/);
    if (!m) return false;
    if (isOneShot(m[2].trim())) return true;
    pid = Number(m[1]);
  }
  return false;
}
