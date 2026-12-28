# Pots Deck

Watch your Pots agents, inspect tool calls, and send instructions from your browser.

![Light theme showing child progress, a live benchmark and token usage](docs/overview.png)

### Direct a child · 接管子任务

Open **Control** to send a message, interrupt a tool, or stop a child. Main can still send tasks.

![中文深色模式下的接管界面，展示工具调用和待发送的指令](docs/control.png)

*Screenshots use sample sessions. Both themes support English and Chinese.*

Local, bilingual browser console for one running Pots bot. Standalone application plugin following https://github.com/Crokily/pi-durable-bot/blob/main/docs/plugins.md . No npm dependencies, build, Pi extension or bot configuration changes.

## 安装与启动 / Quick start

Unzip the directory on the Pots host. Use Node.js 24. Run as the Pots user from this directory. Keep the terminal open.

```sh
node monitor.mjs --bot ada
node monitor.mjs --bot ada --control
```

第一行只读，第二行允许控制，二选一。把 ada 换成 ~/.pots/bots 下的目录名。也支持 POTS_HOME，只有一个 Bot 时可省略 --bot ada。打开终端打印的完整链接，含 # 后面的密钥。可指定 --port 8787 固定端口以保留语言和主题偏好。默认随机端口。停止用 Ctrl+C，卸载直接删除解压目录。

Open the full printed URL. Keep it private. Only 127.0.0.1 is served. For a remote host use --port 8787 and ssh -N -L 8787:127.0.0.1:8787 user@host. Never expose the port publicly. Anyone with access to the URL and service can read private conversations and command output and, in control mode, direct children with the bot's privileges. Stop with Ctrl+C and remove the folder to uninstall.

## Scope

- Pots 0.9.13 supports observation. Control requires a newer version exposing task via GET /tools. The console falls back to read-only without it.
- Main is read-only. 选择 Child → 接管 → 发送（Ctrl/Cmd+Enter）。退出仅关闭输入。Main 仍能派单。中断结束正在执行的工具。停止会永久停止该 Child 和下级任务。结果不确定时先检查任务状态再决定是否重发。
- Uses /status and /children about every 1.5 seconds per connected tab and pushes changed snapshots via SSE. Reads bot.sqlite in read-only mode. Reload the process after replacing the database. No automatic retries for writes.
- Shows the latest 80 entries per conversation, first model message per record, text and tool data only. Long blocks show the first and last 3,000 characters. Live command output is the latest line Pots reports, not a terminal emulator.
- Token totals include cache usage from recorded calls. Last call means the latest recorded token total, not remaining context. Cost is the recorded estimate, not provider balance. Missing data shows a dash.
- Run node --test test.mjs ui.test.mjs from this directory for the temporary socket/SQLite integration test and UI logic test. These tests do not contact your bot.
