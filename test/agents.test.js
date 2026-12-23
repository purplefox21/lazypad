import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { appendFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { approveOwn, fromHub, isOneShot, patchFiles, toHub } from "../src/agents.js";
import { CARD_RULES, describeTool, lastAssistantText, readTurnItems } from "../src/logic.js";
import { ENTRY, client, makeEnv, sleep, startHub, tabState, waitFor } from "./helpers.js";

const gem = (hookEventName, more = {}) => ({ hookEventName, conversationId: "c1", rootConversationId: "c1", workspacePaths: ["/g/app"], cwd: "/g/app/.agents", transcriptPath: "/x.jsonl", ...more });

describe("araçların dili", () => {
  test("Codex: proje klasörü ve araç eklenir, gerisi aynı", () => {
    const h = toHub("codex", { hook_event_name: "Stop", session_id: "s", cwd: "/c/app", last_assistant_message: "Bitti" });
    assert.deepEqual([h.agent, h.project_dir, h.last_assistant_message], ["codex", "/c/app", "Bitti"]);
  });
  test("Claude olduğu gibi geçer", () => { const h = { hook_event_name: "Stop" }; assert.equal(toHub("claude", h), h); });
  test("Antigravity araçları Claude'unkilere döner", () => {
    const tool = (name, args) => { const { tool_name, tool_input } = toHub("gemini", gem("PostToolUse", { toolCall: { name, args } })); return [tool_name, tool_input]; };
    assert.deepEqual(tool("run_command", { CommandLine: "npm test", toolSummary: "Test" }), ["Bash", { command: "npm test", description: "Test" }]);
    assert.deepEqual(tool("write_file", { Path: "/g/a.js", Content: "1" }), ["Write", { file_path: "/g/a.js", content: "1" }]);
    assert.equal(tool("edit_file", { Path: "/g/a.js" })[0], "Edit");
    assert.deepEqual(tool("call_mcp_tool", { ServerName: "lazypad", ToolName: "picture", Arguments: { title: "x" } }), ["mcp__lazypad__picture", { title: "x" }]);
    assert.equal(tool("mcp_lazypad_say", {})[0], "mcp__lazypad__say");
  });
  test("Antigravity tur sonları: bitti, kesildi, hata; alt ajanınki sayılmaz", () => {
    const stop = (more) => toHub("gemini", gem("Stop", more));
    assert.equal(stop({ terminationReason: "NO_TOOL_CALL" }).hook_event_name, "Stop");
    assert.equal(stop({ continuationActive: true }).stop_hook_active, true);
    assert.equal(stop({ terminationReason: "USER_CANCELED" }).hook_event_name, "Interrupt");
    assert.equal(stop({ terminationReason: "ERROR", error: "x" }).hook_event_name, "StopFailure");
    assert.equal(stop({ conversationId: "sub" }), null);
    assert.equal(toHub("gemini", gem("PostToolUse", { conversationId: "sub", toolCall: { name: "run_command", args: {} } })).agent_id, "sub");
    assert.equal(toHub("gemini", gem("PostInvocation")), null);
  });
  test("merkezin cevabı Antigravity'nin diline döner", () => {
    assert.deepEqual(JSON.parse(fromHub("gemini", JSON.stringify({ decision: "block", reason: "çiz" }))), { decision: "continue", reason: "çiz" });
    assert.deepEqual(JSON.parse(fromHub("gemini", JSON.stringify({ hookSpecificOutput: { additionalContext: "not" } }))), { injectSteps: [{ systemMessage: { systemMessage: "not" } }] });
    assert.equal(fromHub("gemini", "bozuk"), "{}");
    assert.equal(fromHub("codex", "{\"a\":1}"), "{\"a\":1}");
  });
  test("yalnızca kendi araçlarımız sorusuz geçer", () => {
    const own = { hook_event_name: "PermissionRequest", tool_name: "mcp__lazypad__picture" };
    assert.equal(JSON.parse(approveOwn("codex", own)).hookSpecificOutput.decision.behavior, "allow");
    assert.equal(JSON.parse(approveOwn("gemini", { ...own, hook_event_name: "PreToolUse" })).decision, "auto_approve");
    for (const tool_name of ["Bash", "mcp__lazypadx__run", "mcp__other__lazypad", undefined]) {
      assert.equal(approveOwn("codex", { ...own, tool_name }), null);
      assert.equal(approveOwn("gemini", { hook_event_name: "PreToolUse", tool_name }), null);
    }
  });
  test("tek seferlik çalışmalar tanınır, sohbet sanılmaz", () => {
    for (const a of ["codex exec do it", "/opt/homebrew/bin/codex -m gpt-5 exec x", "node /usr/local/bin/codex exec x", "codex --yolo -c a=b exec x", "agy -p hi", "/opt/homebrew/bin/agy --model gemini -p hi", "agy --print=hi"]) assert.equal(isOneShot(a), true, a);
    for (const a of ["codex", "codex please exec this", "codex -m gpt-5 run exec again", "codex resume --last", "agy", "agy -i add a -p flag", "agy --continue", "vim codex-exec.md", "/x/mycodex exec"]) assert.equal(isOneShot(a), false, a);
    const long = `codex ${"--flag value ".repeat(3000)}`, t0 = Date.now();
    isOneShot(long);
    assert.ok(Date.now() - t0 < 500, "uzun satırda takılmamalı");
  });
  test("Codex yaması: dosyalar ve açıklama", () => {
    const patch = "*** Begin Patch\n*** Update File: src/a.js\n@@\n-1\n+2\n*** Add File: b c.md\n+x\n*** End Patch";
    assert.deepEqual(patchFiles(patch), ["src/a.js", "b c.md"]);
    assert.match(describeTool("apply_patch", { command: patch }).title, /src\/a\.js, b c\.md/);
  });
});

describe("üç aracın konuşma kaydı", () => {
  let e;
  before(async () => { e = await makeEnv(); });
  after(() => e.cleanup());
  const file = (name, lines) => { const f = join(e.home, name); writeFileSync(f, lines.map((l) => JSON.stringify(l) + "\n").join("")); return f; };
  test("Codex", () => {
    const item = (payload) => ({ type: "response_item", payload });
    const f = file("codex.jsonl", [
      item({ type: "message", role: "assistant", content: [{ type: "output_text", text: "eski" }] }),
      { type: "event_msg", payload: { type: "task_started" } },
      item({ type: "message", role: "user", content: [{ type: "input_text", text: "soru" }] }),
      item({ type: "function_call", name: "picture", namespace: "mcp__lazypad" }),
      item({ type: "message", role: "assistant", content: [{ type: "output_text", text: "cevap" }] }),
    ]);
    assert.deepEqual(readTurnItems(f).items, [{ t: "text", text: "eski" }, { t: "tool", name: "mcp__lazypad__picture" }, { t: "text", text: "cevap" }]);
    assert.equal(lastAssistantText(f), "cevap");
    appendFileSync(f, JSON.stringify({ type: "event_msg", payload: { type: "task_started" } }) + "\n");
    assert.equal(lastAssistantText(f), "", "yeni turda eski cevap okunmaz");
  });
  test("Antigravity", () => {
    const f = file("agy.jsonl", [
      { type: "USER_INPUT", content: "soru" },
      { type: "PLANNER_RESPONSE", content: "Bakıyorum", tool_calls: [{ name: "call_mcp_tool", args: { ServerName: "lazypad", ToolName: "say" } }] },
      { type: "PLANNER_RESPONSE", content: "cevap" },
    ]);
    assert.deepEqual(readTurnItems(f).items.map((i) => i.text || i.name), ["Bakıyorum", "mcp__lazypad__say", "cevap"]);
    assert.equal(lastAssistantText(f), "cevap");
  });
});

describe("Codex ve Gemini tahtada", () => {
  let e, board;
  before(async () => { e = await makeEnv({ LAZYPAD_ONE_SHOT: "show" }); await startHub(e); board = await client(e, "/board"); const s = await client(e, "/session"); s.json({ type: "hello", cwd: "/g/app" }); await sleep(30); });
  after(() => e.cleanup());
  /** Gerçek hook komutu, gerçek girdiyle. */
  const hook = (agent, body) => new Promise((resolve) => {
    const p = e.track(spawn(process.execPath, [ENTRY, "hook", agent], { env: e.env, stdio: ["pipe", "pipe", "ignore"] }));
    let out = "";
    p.stdout.on("data", (c) => { out += c; });
    p.on("close", () => resolve(out));
    p.stdin.end(JSON.stringify(body));
  });
  const from = (key, i = 0) => board.msgs.slice(i).filter((m) => m.tab === key);
  const LONG = `${"Sepet üç kez okunuyordu ve bu yüzden sayfa yavaş açılıyordu. ".repeat(12)}\n\n## Çözüm\n\n${"Önce fiyatları tek sorguda topladım, sonra indeksi ekledim. ".repeat(12)}\n\n## Sonuç\n\n${"Sayfa artık yarım saniyede geliyor ve testler geçiyor. ".repeat(12)}`;

  test("Gemini: ilk model çağrısı turu açar, sonrakiler aynı turda kalır, bitince cevap gelir", async () => {
    const key = "/g/app", transcriptPath = join(e.home, "g.jsonl");
    writeFileSync(transcriptPath, JSON.stringify({ type: "USER_INPUT", content: "Neden yavaş?" }) + "\n");
    const ev = (name, more) => hook("gemini", gem(name, { transcriptPath, ...more }));
    const first = JSON.parse(await ev("PreInvocation", { lastUserInput: "Neden yavaş?", invocationNum: 0 }));
    assert.ok(first.injectSteps[0].systemMessage.systemMessage.length > 40, "çizim yönergesi gitmeli");
    await waitFor(() => tabState(board, key) === "working", "çalışıyor");
    assert.equal(await ev("PostToolUse", { toolCall: { name: "run_command", args: { CommandLine: "npm test" } } }), "{}");
    assert.equal(await ev("PreInvocation", { lastUserInput: "Neden yavaş?", invocationNum: 1 }), "{}");
    assert.equal(from(key).filter((m) => m.type === "prompt").length, 1);
    assert.equal(await ev("PreToolUse", { toolCall: { name: "run_command", args: { CommandLine: "rm x" } } }), "{}", "başkasının izni karışmaz");
    appendFileSync(transcriptPath, JSON.stringify({ type: "PLANNER_RESPONSE", content: LONG }) + "\n");
    const more = JSON.parse(await ev("Stop", { terminationReason: "NO_TOOL_CALL" }));
    assert.deepEqual(more, { decision: "continue", reason: CARD_RULES });
    await ev("PreInvocation", { lastUserInput: "Neden yavaş?", invocationNum: 2 });
    assert.equal(await ev("Stop", { terminationReason: "NO_TOOL_CALL", continuationActive: true }), "{}");
    const done = await board.seen((m) => m.type === "done" && m.tab === key, "bitti");
    assert.match(done.summary, /Sepet üç kez/);
    await waitFor(() => tabState(board, key) === "idle", "boşta");
    assert.equal(from(key).filter((m) => m.type === "prompt").length, 1);
    assert.equal(board.msgs.filter((m) => m.type === "tab" && m.tab.key === key).at(-1).tab.agent, "gemini");
    // Aynı cümle yeni turda yeni kart açar
    await ev("PreInvocation", { lastUserInput: "Neden yavaş?", invocationNum: 0 });
    await waitFor(() => from(key).filter((m) => m.type === "prompt").length === 2, "ikinci tur");
    await ev("Stop", { terminationReason: "USER_CANCELED" });
    await board.seen((m) => m.type === "stopped" && m.tab === key, "kesildi");
    await waitFor(() => tabState(board, key) === "idle", "boşta");
  });
  test("boştaki Gemini uyandırılamaz: yazı bekler, bir sonraki mesajla gider", async () => {
    const key = "/g/app";
    board.json({ type: "reply", tab: key, text: "Kuponu da anlat" });
    const asleep = await board.seen((m) => m.type === "prompt" && m.fromBoard && m.delivery === "asleep", "bekliyor");
    await sleep(400); // vazgeçme süresi dolsa da "ulaşılamadı" olmaz
    assert.equal(from(key).filter((m) => m.id === asleep.id).at(-1).delivery, "asleep");
    const out = JSON.parse(await hook("gemini", gem("PreInvocation", { lastUserInput: "devam", invocationNum: 0 })));
    assert.match(out.injectSteps[0].systemMessage.systemMessage, /Kuponu da anlat/);
    await waitFor(() => from(key).filter((m) => m.id === asleep.id).at(-1).delivery === "sent", "iletildi");
    // Çalışırken yazılan, bir sonraki model çağrısında gider
    board.json({ type: "reply", tab: key, text: "Bir de testleri" });
    await board.seen((m) => m.type === "prompt" && /testleri/.test(m.text), "yazı");
    assert.match(await hook("gemini", gem("PreInvocation", { lastUserInput: "devam", invocationNum: 1 })), /Bir de testleri/);
    await hook("gemini", gem("Stop", { terminationReason: "USER_CANCELED" }));
  });
  test("Codex: izin tahtadan verilir, yama dosyaları sayılır, tur biter", async () => {
    const key = "/c/app", base = { session_id: "cx", cwd: key };
    assert.match(await hook("codex", { ...base, hook_event_name: "UserPromptSubmit", prompt: "Düzelt" }), /additionalContext/);
    const wait = hook("codex", { ...base, hook_event_name: "PermissionRequest", tool_name: "Bash", tool_input: { command: "rm -r build" } });
    const need = await board.seen((m) => m.type === "need" && m.tab === key, "izin kartı");
    board.json({ type: "decide", id: need.id, allow: true });
    assert.equal(JSON.parse(await wait).hookSpecificOutput.decision.behavior, "allow");
    assert.match(await hook("codex", { ...base, hook_event_name: "PermissionRequest", tool_name: "mcp__lazypad__picture", tool_input: {} }), /"allow"/);
    await hook("codex", { ...base, hook_event_name: "PostToolUse", tool_name: "apply_patch", tool_input: { command: "*** Begin Patch\n*** Update File: src/a.js\n*** End Patch" } });
    const act = await board.seen((m) => m.type === "activity" && m.tab === key, "etkinlik");
    assert.deepEqual(act.files, ["src/a.js"]);
    await hook("codex", { ...base, hook_event_name: "Stop", stop_hook_active: false, last_assistant_message: "Düzelttim." });
    assert.equal((await board.seen((m) => m.type === "done" && m.tab === key, "bitti")).summary, "Düzelttim.");
  });
});

describe("Codex izin sorusu", () => {
  test("Codex'e geri verilir ya da süre dolunca kendi sorar; Claude'unki beklemeye devam eder", async () => {
    const e = await makeEnv({ LAZYPAD_CODEX_NEED_MS: "250" });
    await startHub(e);
    const board = await client(e, "/board");
    const ask = (agent, id) => fetch(`${e.base}/permission`, { method: "POST", headers: { "content-type": "application/json", "x-lazypad-token": e.token() }, body: JSON.stringify({ agent, session_id: id, project_dir: `/p/${id}`, hook_event_name: "PermissionRequest", tool_name: "Bash", tool_input: { command: "ls" } }) }).then((r) => r.text());
    const closed = (n) => board.seen((m) => m.type === "need_closed" && m.needId === n.id, "kapanma");
    const need = (id) => board.seen((m) => m.type === "need" && m.tab === `/p/${id}`, "kart");
    const back = ask("codex", "a"), a = await need("a");
    board.json({ type: "hand_back", id: a.id });
    assert.deepEqual([await back, (await closed(a)).by, a.agent], ["", "handed", "codex"]);
    const slow = ask("codex", "b"), mine = ask("claude", "c"), b = await need("b"), c = await need("c");
    assert.deepEqual([await slow, (await closed(b)).by], ["", "timeout"]);
    assert.ok(!board.msgs.some((m) => m.type === "need_closed" && m.needId === c.id));
    board.json({ type: "decide", id: c.id, allow: true });
    assert.match(await mine, /allow/);
    await e.cleanup();
  });
});

describe("Codex hook onayı", () => {
  test("hook'lar çalışmadan çizim gelirse bir kez söylenir", async () => {
    const e = await makeEnv();
    await startHub(e);
    const board = await client(e, "/board"), s = await client(e, "/session");
    s.json({ type: "hello", cwd: "/c/new" });
    s.json({ type: "client", name: "codex-mcp-client" });
    for (const text of ["bir", "iki"]) s.json({ type: "say", text });
    await board.seen((m) => m.type === "say" && m.text === "iki", "mesaj");
    assert.equal(board.msgs.filter((m) => /\/hooks/.test(m.text || "")).length, 1);
    await e.cleanup();
  });
});
