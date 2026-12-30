# 自定义 Agent 接入指南

本文档面向 PotsDeck 维护人员与本地脚本作者，说明如何将本地 `pi` 进程及其他自定义 Coding Agent（例如 `codex`、`DSH`、内部 CLI wrapper 等）接入 PotsDeck 进行统一监控。

---

## 1. 架构与权限边界

PotsDeck 采用**双重只读隔离**，保证写操作只发生在 Pots 原生 `children` 上：

| Agent 类型 | 来源 | `controllable` | 可执行的操作 |
| --- | --- | --- | --- |
| Pots `Main` | `control.sock` `/status` | `false` | 仅监控 |
| Pots `children`（`c1`, `c2`…） | `control.sock` `/children` | `writable && !stoppedAt` | 监控；开启 `--control` 且 Pots 支持 `task` 工具时可 `send / interrupt / stop` |
| 本地 `pi` 进程 / 会话 | `providers/pi.mjs` | 固定 `false` | 仅监控 |
| 声明式外部 Agent（JSON 清单） | `providers/registry.mjs`（`external-dir`） | 固定 `false` | 仅监控 |
| 自定义 JS Provider 插件 | `--provider <file.mjs>` | 固定 `false` | 仅监控 |

双重强制机制：
1. **后端采集层**：`collectProviderAgents()` 会无条件覆盖 `controllable: false`，并剥离内部 `_getMessages` 函数；即使插件返回 `controllable: true` 也会被忽略。
2. **后端控制层**：`POST /task` 仅从 Pots `GET /children` 返回的实时列表中校验 `id` + `conversationId`，任何外部或本地 `pi` agent 的请求都会直接返回 `409 Child changed`（未开启 `--control` 时返回 `403`），不会调用 Pots `/tools/call`。
3. **前端展示层**：`app.js` 统一通过 `canControl(a)` 控制「接管 / Control」按钮、底部输入栏及 `⌘K` 命令面板中的控制项。

---

## 2. 内置本地 `pi` 进程监控

PotsDeck 默认自动发现本机运行中的 `pi` 进程（无需改动 `pi` 配置或安装插件），并将其只读挂载在侧边栏和拓扑图中。

### 工作原理
- **进程探测**：通过 `ps -eo pid=,ppid=,args=` 扫描进程（默认 `1.2s` 节流缓存），自动排除 `monitor.mjs`、`pi-durable-bot`、`pots` 及 shell/grep 等包装进程；支持直接启动的 `pi` / `pi-coding-agent` 以及经由 `node` / `bun` / `tsx` / `deno` 启动的 CLI 入口。
- **工作目录与会话匹配**：
  - Linux 下读取 `/proc/<pid>/cwd`、`/proc/<pid>/environ`（提取 `POTS_CHILD` 与 `PI_CODING_AGENT_DIR`）与 `/proc/<pid>/fd` 打开的 `.jsonl`；
  - macOS 下批量执行 `lsof -a -d cwd -p <pids> -Fn` 与 `ps eww -o pid=,command= -p <pids>`（提取 `POTS_CHILD` 与 `PI_CODING_AGENT_DIR`）；
  - 默认会话目录按 `$PI_CODING_AGENT_DIR/sessions` 推导，未设置时回退到 `~/.pi/agent/sessions`；每个存活 `pi` 进程若自带 `PI_CODING_AGENT_DIR`，则优先并隔离使用该进程自己的 `<PI_CODING_AGENT_DIR>/sessions`，同时在打开的 FD 匹配与 `--pi-recent` 扫描中自动合并所有已发现的目录；
  - 按优先级匹配会话文件：`--session` > 打开的 FD > `--session-dir` / 进程对应会话目录下的 `--<encoded-cwd>--/`（按 `--session-id` 精确匹配，否则取该目录下最新未分配的 `.jsonl`，防止同目录多开串台）。
- **JSONL 树解析**：复用 `providers/shared.mjs` 中的 `parsePiSessionFile()`（基于 `mtimeMs + size` 缓存，上限 200 项），沿最后一条树节点的 `parentId` 回溯活跃分支，提取 `session_info.name`、`model_change`、`usage`（含 `compaction` / `branch_summary` / `usage` 条目）、`context`、`pwd`、`toolCall`/`toolResult`（保留 `toolCallId` 和 `isError`）以及 `pending` 工具调用状态。
- **状态与退出保留**：
  - 若活跃分支最后一次停止原因为 `error` → `Failed`（`3`）；
  - 若无会话文件、存在未配对的 `toolCall`、最后一条消息是 `user` 或文件 12 秒内有写入 → `Running`（`0`）；
  - 其余存活进程 → `Idle`（`5`）；
  - 运行期间观察到退出的进程会保留最近 10 个（标记为 `Done` 或 `Failed`）。
- **父子关系**：若某个 `pi` 进程的 `ppid` 也是已发现的 `pi` 进程，拓扑图会自动挂载到对应 `pi-<ppid>` 节点下，否则挂在 `Main` 下。

### 相关启动参数

```sh
# 禁用本地 pi 进程扫描
node monitor.mjs --bot ada --no-pi

# 指定自定义 pi 会话目录（默认 $PI_CODING_AGENT_DIR/sessions 或 ~/.pi/agent/sessions）
node monitor.mjs --bot ada --pi-sessions-dir ~/custom-pi-sessions

# 额外显示最近 30 分钟内更新过但已退出的历史 pi 会话
node monitor.mjs --bot ada --pi-recent 30
```

---

## 3. 方式一：零代码声明式 JSON 清单（推荐）

适合封装 `codex`、`DSH`、后台 `bash` 任务或任何自定义 CLI Agent。无需修改 PotsDeck 源码，只要向监控目录写入 `.json` 文件即可自动出现在侧边栏、时间轴、拓扑图和 Telemetry 面板中。

### 扫描目录
PotsDeck 会自动扫描以下目录（不存在的目录会自动跳过，忽略 `.` 开头的隐藏文件和超过 `512 KB` 的文件）：
1. `~/.pots/bots/<bot>/external-agents/`（默认目录）
2. 环境变量 `POTSDECK_EXTERNAL_DIR` 指定的目录
3. 通过 `--external-dir <path>` 传入的目录（可重复指定多个）

```sh
node monitor.mjs --bot ada --external-dir /tmp/my-agents --external-dir ~/dsh-state
```

### 清单字段规范

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `id` | `string` | 是 | Agent 唯一标识（若与 `Main` 或 Pots child 重名，会自动加 `<kind>-` 前缀防冲突） |
| `kind` | `string` | 否 | 类型徽标（如 `"codex"`, `"dsh"`, `"pi"`, `"custom"`），默认 `"custom"` |
| `title` | `string` | 否 | 展示标题，默认等于 `id` |
| `parent` | `string` | 否 | 拓扑图父节点 `id`，默认 `"Main"` |
| `state` | `number \| string` | 否 | 支持 `0..5` 或 `"running"` / `"done"` / `"waiting"` / `"failed"` / `"stopped"` / `"idle"`，默认 `5` (`idle`) |
| `pid` | `number` | 否 | 关联系统 PID；当 `pid` 存在但进程已退出，且 `state` 仍为 `running`/`waiting`/`idle` 时，自动降级为 `done`（有 `endedAt`）或 `stopped`（无 `endedAt`） |
| `pwd` | `string` | 否 | 工作目录 |
| `model` | `string` | 否 | 模型名称（也用于自动查表推导缺失的 `context.window`） |
| `conversationId` | `string` | 否 | 会话 ID，默认 `${kind}:${id}` |
| `startedAt` / `since` / `endedAt` / `stoppedAt` | `number \| string` | 否 | Unix 毫秒时间戳或 ISO 字符串 |
| `failed` | `string` | 否 | 失败原因横幅文本 |
| `usage` | `object` | 否 | `{ input, output, cacheRead, cacheWrite, total, latest, cost }` |
| `context` | `object` | 否 | `{ used, window, compactAt, pct }`（缺少 `window` 或 `pct` 时会自动计算） |
| `activity` | `object` | 否 | `{ calls: [{ tool, command, output: { line } }] }` |
| `messages` | `array` | 否 | 内联消息数组（最多保留最后 80 条） |
| `messagesFile` | `string` | 否 | 外部消息/日志文件路径（支持 `~/` 展开） |
| `messagesFormat` | `string` | 否 | `"potsdeck-jsonl"`（默认）、`"pi-jsonl"` 或 `"text"` |

> 提示：当 `messagesFormat` 为 `"pi-jsonl"` 且提供了 `messagesFile` 时，缺失的 `usage`、`context`、`model`、`pwd`、`startedAt` 会自动从该 `.jsonl` 会话文件补齐。

### 支持的 `messagesFormat`

1. **`potsdeck-jsonl`（默认）**：每行一条 JSON 对象（自动忽略空行与损坏行），最多取最后 80 条：
   ```json
   {"id":"1","role":"user","text":"Fix login redirect","time":1767000000000}
   {"id":"2","role":"toolCall","toolCallId":"c1","name":"bash","text":"{\"command\":\"npm test\"}","time":1767000001000}
   {"id":"3","role":"toolResult","toolCallId":"c1","name":"bash","text":"all passed","isError":false,"time":1767000002000}
   {"id":"4","role":"assistant","text":"Done.","time":1767000003000}
   ```
2. **`pi-jsonl`**：直接指向原生 Pi session `.jsonl` 文件，复用完整树解析和工具配对逻辑。
3. **`text`**：直接指向普通 stdout/stderr 日志文件，读取尾部最多 `64 KB`（显示时按 6,000 字符头尾截断）。

### 原子写入建议
为了避免 `monitor.mjs` 读到写了一半的 JSON，请先写临时文件（以 `.` 开头会被采集器跳过），再 `mv` 覆盖正式文件。

### 示例：用 Bash 包装脚本接入任意 CLI Agent（如 `codex`）

```sh
#!/usr/bin/env bash
set -euo pipefail

BOT="${POTS_BOT:-ada}"
ID="codex-$(date +%s)-$$"
STATE_DIR="${POTS_HOME:-$HOME/.pots}/bots/${BOT}/external-agents"
LOG_FILE="/tmp/${ID}.log"
mkdir -p "$STATE_DIR"

write_state() {
  local state="$1"
  local ended="${2:-null}"
  local tmp="${STATE_DIR}/.${ID}.tmp"
  jq -n \
    --arg id "$ID" \
    --arg kind "codex" \
    --arg title "$1" \
    --arg pwd "$PWD" \
    --arg state "$state" \
    --arg log "$LOG_FILE" \
    --argjson pid "$$" \
    --argjson started "$STARTED_AT" \
    --argjson ended "$ended" \
    '{
      id: $id,
      kind: $kind,
      title: ("codex · " + ($pwd | split("/") | last)),
      parent: "Main",
      state: $state,
      pid: $pid,
      pwd: $pwd,
      startedAt: $started,
      endedAt: $ended,
      messagesFile: $log,
      messagesFormat: "text"
    } | if .endedAt == null then del(.endedAt) else . end' > "$tmp"
  mv "$tmp" "${STATE_DIR}/${ID}.json"
}

STARTED_AT="$(node -e 'console.log(Date.now())')"
write_state "running"

set +e
codex "$@" 2>&1 | tee "$LOG_FILE"
CODE="${PIPESTATUS[0]}"
set -e

ENDED_AT="$(node -e 'console.log(Date.now())')"
if [ "$CODE" -eq 0 ]; then
  write_state "done" "$ENDED_AT"
else
  write_state "failed" "$ENDED_AT"
fi
exit "$CODE"
```

---

## 4. 方式二：自定义 JS Provider 插件

如果需要通过 HTTP API、SQLite 或自定义 IPC 实时轮询外部 Agent，可以编写一个零依赖 ESM 模块并通过 `--provider` 加载（可重复传入多个）：

```sh
node monitor.mjs --bot ada --provider ./my-dsh-provider.mjs
```

### 插件导出规范
插件模块可以通过 `export default`、`export const provider` 或 `export function createProvider(ctx)` 导出：
- 一个对象：`{ name: string, async discover(ctx): Promise<Agent[]> }`
- 或一个工厂函数：`async (ctx) => ({ name, async discover(ctx) })`

`ctx` 上下文对象包含：

| 属性 | 类型 | 说明 |
| --- | --- | --- |
| `home` | `string` | 当前用户主目录 |
| `botId` | `string` | 当前监控的 Pots bot ID |
| `botFolder` | `string` | Bot 数据目录（`~/.pots/bots/<botId>`） |
| `defaultWorkspace` | `string` | 默认工作目录（`<botFolder>/workspace`） |
| `lookupContextWindow` | `(model: string) => number \| null` | 内置 + `~/.pi/agent/models.json` 上下文窗口查询函数 |

### 隔离与容错保证
- 单个 Provider 在 `discover()` 中抛错只会被静默跳过，不会影响 `/events` SSE 主循环。
- 单个 Agent 的 `getMessages()`（可选，延迟加载仅在用户选中该会话时执行）抛错会返回空消息数组 `[]`。
- 返回的 `id` 若与 `Main`、Pots `children` 或已采集的外部 Agent 冲突，系统会自动添加 `${kind}-`（必要时附带 `-2`, `-3`…）前缀。
- `controllable` 始终会被强制设为 `false`。

### 示例：`my-dsh-provider.mjs`

```js
import { readFileSync } from 'node:fs';
import { computeContext, isPidAlive, normalizeState } from './providers/shared.mjs';

export default function createDshProvider(ctx) {
  return {
    name: 'dsh',
    async discover() {
      let rows;
      try {
        rows = JSON.parse(readFileSync('/tmp/dsh-sessions.json', 'utf8'));
      } catch {
        return [];
      }
      return rows.map(row => {
        const alive = row.pid ? isPidAlive(row.pid) : true;
        const state = alive ? normalizeState(row.state) : 1;
        return {
          id: `dsh-${row.id}`,
          kind: 'dsh',
          title: row.title || row.id,
          parent: row.parent || 'Main',
          pid: row.pid,
          pwd: row.pwd || ctx.defaultWorkspace,
          model: row.model || null,
          state,
          startedAt: row.startedAt,
          usage: row.usage,
          context: computeContext(row.usedTokens, row.window, null, row.model, ctx.lookupContextWindow),
          getMessages: () => Array.isArray(row.messages) ? row.messages.slice(-80) : []
        };
      });
    }
  };
}
```

---

## 5. 维护者核对清单与测试

新增或调整 Provider 时，请确保：
1. 不引入任何第三方 npm 依赖（保持 PotsDeck 零依赖特性）。
2. 不绕过 `controllable: false` 与 `POST /task` 的 `/children` 校验边界。
3. 进程扫描、文件读取等 I/O 操作均包含异常捕获与大小/数量上限，避免拖慢 SSE 推流。
4. 运行完整回归测试并全部通过：

```sh
node --test test.mjs ui.test.mjs providers.test.mjs
```
