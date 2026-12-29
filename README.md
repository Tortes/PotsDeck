<div align="center">

# Pots Deck

**Zero-dependency local Mission Control for [Pots](https://github.com/Crokily/pi-durable-bot) agents.**

Watch multi-agent execution timelines, inspect structured tool calls and live token telemetry, map running topology, and step in when needed — all from a single `node` command.

![Node.js 24+](https://img.shields.io/badge/node-%E2%89%A524-111318?style=flat-square&logo=node.js&logoColor=white)
![Zero Dependencies](https://img.shields.io/badge/dependencies-0-15803d?style=flat-square)
![Localhost Only](https://img.shields.io/badge/bind-127.0.0.1-2563eb?style=flat-square)
![Bilingual](https://img.shields.io/badge/UI-EN%20%7C%20%E4%B8%AD%E6%96%87-52525b?style=flat-square)
![License: MIT](https://img.shields.io/badge/license-MIT-52525b?style=flat-square)

<br />

<img src="docs/overview.png" alt="Pots Deck — Dark mode timeline, structured tool cards, and live token telemetry" width="100%" />

</div>

<br />

## Highlights

- **Obsidian & Ceramic Themes** — Low-noise neutral palette with subtle specular rims, pointer-tracking surface sheen, and live micro-equalizers for active runs.
- **Structured Timeline** — Built-in Markdown renderer with single-pass syntax highlighting (`sql`, `ts`/`js`, `json`, `diff`), copy actions, and paired `toolCall` / `toolResult` cards that preserve open state and text selection across SSE updates.
- **Live Topology DAG** — Switch between `Timeline` and `Topology` to inspect parent-child dispatch relationships with animated edges on running tasks.
- **Real-Time Telemetry** — 4-segment token donut ring (`Input`, `Output`, `Cache read`, `Cache write`), live throughput sparkline, elapsed timers, and per-agent cost breakdowns.
- **Command Palette (`⌘K` / `Ctrl+K`)** — Fuzzy-jump across agents and toggle views, control mode, live streaming, theme, or language without leaving the keyboard.
- **Non-Blocking Control** — Opt-in `--control` mode with an emerald engagement indicator, per-agent draft persistence, non-blocking toasts, and two-step inline confirmation for `Interrupt` / `Stop`.
- **Local `pi` & Read-Only Adapters** — Automatically monitors local `pi` processes and JSONL session trees alongside Pots, plus zero-code external JSON manifests and JS providers (strictly read-only; only Pots `children` can be controlled).

<table>
  <tr>
    <td width="50%">
      <img src="docs/control.png" alt="Control mode in light theme (中文)" width="100%" />
      <p align="center"><sub>Control mode · Ceramic Light · 中文</sub></p>
    </td>
    <td width="50%">
      <img src="docs/topology.png" alt="Live topology DAG view" width="100%" />
      <p align="center"><sub>Topology DAG · Obsidian Dark · English</sub></p>
    </td>
  </tr>
</table>

---

## Quick Start

No `npm install`, no build step, and no Pi extension or bot config changes required. Run on the Pots host with Node.js 24+:

```sh
# Read-only observation (includes local pi process monitoring by default)
node monitor.mjs --bot ada

# Enable child control (send / interrupt / stop)
node monitor.mjs --bot ada --control

# Pin a port so language & theme preferences persist
node monitor.mjs --bot ada --control --port 8787

# Configure local pi monitoring & custom read-only external agents
node monitor.mjs --bot ada --no-pi
node monitor.mjs --bot ada --pi-recent 30 --external-dir /tmp/my-agents --provider ./my-provider.mjs
```

Open the full URL printed in the terminal (including the `#key` fragment).

### Remote hosts (SSH tunnel)

```sh
# On the remote Pots host
node monitor.mjs --bot ada --port 8787

# On your local machine
ssh -N -L 8787:127.0.0.1:8787 user@host
```

> **中文快速上手**：在运行 Pots 的机器上使用 Node.js 24+ 执行上述命令即可（只有一个 Bot 时可省略 `--bot ada`；也支持通过 `POTS_HOME` 指定目录）。务必打开终端打印的**完整链接**（包含 `#` 后的密钥）。`Ctrl+C` 停止，直接删除目录即可卸载。自定义 Agent 接入详见 [docs/custom-agents.md](docs/custom-agents.md)。

---

## Keyboard Shortcuts

| Shortcut | Action |
| --- | --- |
| `⌘K` / `Ctrl+K` | Open command palette |
| `↑` / `↓` + `Enter` | Navigate and execute palette item |
| `⌘↵` / `Ctrl+Enter` | Send instruction in Control mode |
| `ESC` | Close command palette |

---

## Security Model

- Binds strictly to `127.0.0.1` — never expose the port publicly.
- Enforces `Host` / `Origin` checks, bearer token auth, `Cache-Control: no-store`, `Referrer-Policy: no-referrer`, and a strict CSP (`default-src 'self'`).
- Extracts the `#key` token from the URL fragment into `sessionStorage` and immediately scrubs the address bar with `history.replaceState`.
- Opens `bot.sqlite` in read-only mode.
- Guards `/task` mutations with `conversationId` matching (`409` on mismatch) and zero automatic write retries. Non-child agents (`Main`, local `pi`, external manifests, custom providers) are strictly read-only.
- All dynamic output, Markdown, and syntax-highlighted tokens are HTML-escaped prior to rendering.

---

## Scope & Verification

- Standalone application plugin following the [Pots plugins spec](https://github.com/Crokily/pi-durable-bot/blob/main/docs/plugins.md).
- **Compatibility**: Pots `0.9.13` supports observation; control requires a version exposing `task` via `GET /tools` (otherwise the console stays read-only). Only active Pots `children` are controllable; `Main`, local `pi`, and custom external agents are always read-only.
- **Custom Agents**: See [docs/custom-agents.md](docs/custom-agents.md) for local `pi` options, declarative JSON manifests (`~/.pots/bots/<bot>/external-agents/` / `--external-dir`), and JS provider plugins (`--provider`).
- **Stream**: Polls `/status` and `/children` roughly every `1.5s` per connected tab and pushes changed snapshots over SSE. Shows the latest `80` entries per conversation (text/tool blocks truncated at 3,000 chars each end).
- **Telemetry**: Token totals include cached reads/writes; `Last call` reflects the latest recorded call rather than remaining context window; cost is the recorded estimate.

```sh
node --test test.mjs ui.test.mjs providers.test.mjs
```
