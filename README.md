<div align="center">

<img src="docs/icon.png" width="96" height="96" alt="Lazypad icon">

# Lazypad

**Read less. Lazypad draws what Claude Code, Codex or Gemini tells you, and you click into the parts you want to know.**

[Website](https://lazypad.purpfox.studio) · [Download for macOS](https://github.com/purplefox21/lazypad/releases/latest) · [Türkçe](README.tr.md)

<img src="docs/demo.gif" width="560" alt="The Lazypad board: a plan, a clickable diagram, a permission card, a decision and the finished answer">

</div>

Coding agents write a lot. Lazypad puts a board next to them: a diagram instead of six paragraphs, the changed files, a plan that ticks itself off, and cards for every question. The full answer always stays in the chat, and the diagram stays tied to it, so nothing gets lost on the way.

## What you get

- **Diagrams you can open.** Click a box and it shows the reason, the exact numbers and the passage of the answer it came from. Whatever the diagram left out is listed right under it.
- **Go deeper from a box.** *Go deeper*, *Simpler* and *Give an example* ask about that one part, and the answer comes back as a new picture.
- **Walk me through it.** The diagram is explained box by box, out loud if you like.
- **A board per project.** Every session shows up by itself, each project in its own tab. Blue is working, orange is waiting for you.
- **Answers with one click.** Permissions, multiple-choice questions and decisions become cards. The box in your editor stays open too; whichever you answer first counts.
- **More than diagrams.** Timelines, layers, cycles, comparisons, tables, charts, code changes and images.
- **It talks.** Short spoken notes with the voices already on your Mac, in English or Turkish. You choose how much it says, or turn it off.
- **Write back from the board** while the agent works. Claude Code can also be woken up when it is idle.
- **Notifications and a Dock count** when you are needed.

## Works with

| | Claude Code | Codex (ChatGPT) | Antigravity (Gemini) |
|---|---|---|---|
| Diagrams, go deeper, full answer, files | Yes | Yes | Yes |
| Permissions from the board | Yes | Yes. Codex asks you itself after a minute | No, Antigravity asks in its own window |
| A message from the board | At once, also when idle | While it works; when idle it goes with your next message | Same as Codex |
| To set up | Nothing extra | Trust the hooks once, inside Codex | Nothing extra |

The chat websites (claude.ai, chatgpt.com, gemini.google.com) are not supported: they have no way for a program on your Mac to follow along.

Tested with Claude Code in VS Code and the terminal, the Codex terminal app 0.178 and the Antigravity terminal app 1.5. The Antigravity desktop app reads the same settings files, but has not been tested yet. Codex was tested with a stand-in model, so how well GPT models draw is still to be seen.

## Install

1. [Download Lazypad](https://github.com/purplefox21/lazypad/releases/latest), open it and drag it to **Applications**.
2. Open Lazypad, tick what you use and press **Connect**.
3. Open a new session and send a message. Your project appears on the board. Codex first says *Hooks need review*: choose *Trust all and continue*.

Needs macOS 13.5 or later (Apple silicon or Intel) and [Claude Code](https://claude.com/claude-code), Codex or Antigravity. Node comes inside the app.

**Connect** adds an MCP server and a few hooks to each tool you ticked (in `~/.claude`, `~/.codex` or `~/.gemini/config`). Every file is backed up before it changes and your other settings stay as they are. Lazypad's own drawing tools run without asking; everything else asks as before. Each tool has its own **Disconnect** button in Settings. It takes out what Lazypad added there, and nothing else: the app and your history stay. To uninstall, disconnect everything and delete the app.

<details>
<summary>Run it from source (also without a Mac app)</summary>

```bash
git clone https://github.com/purplefox21/lazypad && cd lazypad
npm install
npm run setup       # connects Claude Code, and builds the app if Xcode's tools are there
node src/index.js connect codex gemini   # the other two
npm run uninstall   # undoes it
```

Needs Node 22 or later. Without the app the board opens in your browser. The tests also run on Linux; the Mac app needs `xcode-select --install`.

</details>

## How it works

```
Claude Code ─┐  hooks + MCP tools
Codex       ─┼──► Lazypad hub (on your Mac) ──► the board
Antigravity ─┘     127.0.0.1 only                one tab per project
```

| Part | What it shows | Depends on the model? |
|---|---|---|
| **Hooks** | Your messages, the answers, changed files, commands, permissions, questions, plans | No, nothing is missed |
| **MCP tools** | Diagrams (`picture`), charts, tables, code and images (`show`), free-form pages (`page`), plans, progress, spoken notes, decisions | Yes, it uses them when they help |

Each box of a diagram carries a short quote from the answer. When the answer is finished, the hub finds those passages, ties them to the boxes and works out what no box covers. That check is plain code on your Mac, not another model call.

Background runs such as `claude -p`, `codex exec`, `agy -p` and Agent SDK scripts are left alone: they don't appear on the board and their output doesn't change.

## How much it draws, and what it costs

Each of your messages carries one extra sentence (about 30 tokens) with the mode you picked:

| Mode | On the board | Extra tokens |
|---|---|---|
| **Visual** (default) | Everything with structure, plus a visual summary after long answers | Yes, for the drawings and the summary |
| **Balanced** | Flows and comparisons, plus the summary | Some |
| **Text** | Drawing is optional, no summary | Very few |

For one message you can simply say it: "draw it" or "explain it in text".

## Keyboard

| Key | |
|---|---|
| `Space` | Hear the last message again |
| `Esc` | Stop talking |
| `M` | Sound on / off |
| `1`–`6` | Pick an answer (never works on permission cards, so a stray key can't allow anything) |
| `/` | Write a message |
| `←` `→` | Previous / next box of an open diagram |
| `[` `]` | Switch tabs |

## Privacy

- Everything stays on your Mac. The hub listens on `127.0.0.1` only, and every connection needs a key that only your user account can read (`~/.lazypad/token`).
- No account, no analytics. Once a day the app asks GitHub whether there is a newer version; it sends nothing about you and downloads nothing.
- The board's history is in `~/.lazypad/history.json`. **Settings › Clear history** deletes it.
- The board loads nothing from the internet, and pages the model draws run no code.

A program running under your own user account could read the key file; that is within what your account can do anyway.

## Good to know

- Approving a **plan** only works in the editor. On the board you can read it and ask for changes.
- If a decision card is not answered in 10 minutes, the model is told that this is not a yes.
- If you stopped Claude with Esc or closed the session, a message from the board can't reach it. The card tells you so.
- Until you trust its hooks, Codex can draw but Lazypad can't follow the conversation. The board tells you when that happens.
- If port 4242 is taken, set `LAZYPAD_PORT`.

## Development

```bash
npm test                               # temporary HOME and free ports, your real settings are not touched
npm run demo                           # screenshots of the board with a made-up session
npm run package                        # dist/Lazypad-<version>.dmg
```

## License

Source available: MIT with the [Commons Clause](https://commonsclause.com/). Free to use, also at work, and to change and share. Not free to sell. See [LICENSE](LICENSE).

Lazypad is an independent project by [purplefox](https://purpfox.studio). It is not made or endorsed by Anthropic, OpenAI or Google; Claude, Codex, ChatGPT, Gemini and Antigravity are their trademarks.
