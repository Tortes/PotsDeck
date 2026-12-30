import { readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

export function expandHome(p, home) {
  if (!p || !home) return p;
  if (p === '~') return home;
  if (p.startsWith('~/')) return join(home, p.slice(2));
  return p;
}

export function pwdFromCommand(cmd, base, home) {
  if (typeof cmd !== 'string' || !base) return null;
  let cur = base;
  let found = false;
  for (const seg of cmd.split(/&&|\|\||;|\n/)) {
    const m = seg.match(/^\s*cd\s+(?:"([^"]+)"|'([^']+)'|(\S+))/);
    if (!m) continue;
    const raw = (m[1] ?? m[2] ?? m[3]).trim();
    if (!raw || raw === '-' || raw.includes('$')) continue;
    cur = resolve(cur, expandHome(raw, home));
    found = true;
  }
  if (found) return cur;
  const gm = cmd.match(/\bgit\s+-C\s+(?:"([^"]+)"|'([^']+)'|(\S+))/);
  if (gm) {
    const raw = (gm[1] ?? gm[2] ?? gm[3]).trim();
    if (raw && !raw.includes('$')) return resolve(base, expandHome(raw, home));
  }
  return null;
}

export function pwdFromToolCall(name, args, base, home) {
  if (!args || typeof args !== 'object' || !base) return null;
  if (typeof args.cwd === 'string' && args.cwd.trim()) {
    return resolve(base, expandHome(args.cwd.trim(), home));
  }
  if ((name === 'bash' || name === 'shell') && typeof args.command === 'string') {
    return pwdFromCommand(args.command, base, home);
  }
  if ((name === 'grep' || name === 'find') && typeof args.path === 'string' && args.path.trim()) {
    return resolve(base, expandHome(args.path.trim(), home));
  }
  if ((name === 'read' || name === 'write' || name === 'edit') && typeof args.path === 'string' && args.path.trim()) {
    return dirname(resolve(base, expandHome(args.path.trim(), home)));
  }
  return null;
}

export function normalizeContentParts(content) {
  if (Array.isArray(content)) return content;
  if (typeof content === 'string') return [{ type: 'text', text: content }];
  if (content && typeof content === 'object') return [content];
  return [];
}

export function truncateText(text) {
  const str = String(text ?? '');
  return str.length > 6000 ? str.slice(0, 3000) + '\n…\n' + str.slice(-3000) : str;
}

const STATE_NAME_MAP = {
  running: 0,
  run: 0,
  busy: 0,
  active: 0,
  done: 1,
  completed: 1,
  finished: 1,
  ok: 1,
  waiting: 2,
  wait: 2,
  paused: 2,
  failed: 3,
  fail: 3,
  error: 3,
  stopped: 4,
  stop: 4,
  killed: 4,
  exited: 4,
  idle: 5,
  ready: 5
};

export function normalizeState(state) {
  if (typeof state === 'number' && Number.isInteger(state) && state >= 0 && state <= 5) {
    return state;
  }
  if (typeof state === 'string') {
    const key = state.trim().toLowerCase();
    if (key in STATE_NAME_MAP) return STATE_NAME_MAP[key];
  }
  return 5;
}

export function isPidAlive(pid) {
  if (typeof pid !== 'number' || !Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === 'EPERM';
  }
}

export function computeContext(used, win, compactAt, model, lookupContextWindow) {
  const usedNum = typeof used === 'number' && Number.isFinite(used) ? used : 0;
  let winNum = typeof win === 'number' && Number.isFinite(win) && win > 0 ? win : null;
  if (winNum == null && typeof lookupContextWindow === 'function' && model) {
    const looked = lookupContextWindow(model);
    if (typeof looked === 'number' && Number.isFinite(looked) && looked > 0) winNum = looked;
  }
  const compactNum = typeof compactAt === 'number' && Number.isFinite(compactAt) ? compactAt : null;
  const pct = winNum && winNum > 0 ? Math.min(100, Math.round((usedNum / winNum) * 1000) / 10) : null;
  return { used: usedNum, window: winNum, compactAt: compactNum, pct };
}

export function normalizeModelMessages(msgs, idBase, { skipSystem = false } = {}) {
  const list = Array.isArray(msgs) ? msgs.filter(m => m && typeof m === 'object') : [];
  return list.flatMap((msg, mi) => {
    if (skipSystem && msg.role === 'system') return [];
    const parts = normalizeContentParts(msg.content);
    const idPrefix = list.length > 1 ? `${idBase}-${mi}` : String(idBase);
    if (msg.role === 'toolResult') {
      const chunks = parts
        .map(p => typeof p === 'string' ? p : (p?.type === 'text' && typeof p.text === 'string' ? p.text : null))
        .filter(t => t !== null);
      const raw = chunks.join('\n');
      const partCallId = parts.find(p => p && typeof p === 'object' && (p.toolCallId || p.id));
      const toolCallId = msg.toolCallId || partCallId?.toolCallId || partCallId?.id || undefined;
      if (!raw && !toolCallId && typeof msg.isError !== 'boolean') return [];
      const out = { id: idPrefix + '-0', role: 'toolResult', name: msg.toolName, text: truncateText(raw), time: msg.timestamp };
      if (toolCallId) out.toolCallId = toolCallId;
      if (typeof msg.isError === 'boolean') out.isError = msg.isError;
      return [out];
    }
    return parts.flatMap((p, i) => {
      if (typeof p === 'string') {
        return p ? [{ id: idPrefix + '-' + i, role: msg.role, name: msg.toolName, text: truncateText(p), time: msg.timestamp }] : [];
      }
      if (!p || typeof p !== 'object') return [];
      const call = p.type === 'toolCall';
      const text = call ? JSON.stringify(p.arguments ?? {}, null, 2) : p.type === 'text' ? p.text : null;
      if (typeof text !== 'string' || (!call && !text)) return [];
      const out = { id: idPrefix + '-' + i, role: call ? 'toolCall' : msg.role, name: p.name || msg.toolName, text: truncateText(text), time: msg.timestamp };
      if (call) {
        const toolCallId = p.id || p.toolCallId;
        if (toolCallId) out.toolCallId = toolCallId;
      }
      return [out];
    });
  });
}

export function encodePiCwd(cwd) {
  const stripped = String(cwd || '').replace(/^[/\\]+/, '');
  return `--${stripped.replace(/[/\\:]/g, '-')}--`;
}

export const MAX_RATE_SAMPLES = 14;
const MIN_TURN_MS = 200;
const MAX_TURN_MS = 30 * 60 * 1000;

export function toTimestampMs(val) {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string' && val) {
    const parsed = Date.parse(val);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

export function computeOutputRate(outputTokens, startMs, endMs) {
  const out = Number(outputTokens);
  if (!Number.isFinite(out) || out <= 0) return null;
  if (typeof startMs !== 'number' || !Number.isFinite(startMs)) return null;
  if (typeof endMs !== 'number' || !Number.isFinite(endMs)) return null;
  const dtMs = endMs - startMs;
  if (dtMs < MIN_TURN_MS || dtMs > MAX_TURN_MS) return null;
  return Math.round((out / (dtMs / 1000)) * 10) / 10;
}

function accumulateUsage(target, u, { updateLatest = false } = {}) {
  if (!u || typeof u !== 'object') return;
  for (const field of ['input', 'output', 'cacheRead', 'cacheWrite']) {
    target[field] += Number(u[field]) || 0;
  }
  const stepTokens = typeof u.totalTokens === 'number'
    ? u.totalTokens
    : (Number(u.input) || 0) + (Number(u.output) || 0) + (Number(u.cacheRead) || 0) + (Number(u.cacheWrite) || 0);
  if (updateLatest && stepTokens > 0) target.latest = stepTokens;
  target.total += stepTokens;
  if (typeof u.cost?.total === 'number' && Number.isFinite(u.cost.total)) {
    target.cost = (target.cost || 0) + u.cost.total;
  }
}

function extractFirstLine(content, maxLen = 64) {
  for (const p of normalizeContentParts(content)) {
    const text = typeof p === 'string' ? p : (p?.type === 'text' && typeof p.text === 'string' ? p.text : '');
    const line = text.split('\n').map(s => s.trim()).find(Boolean);
    if (line) return line.length > maxLen ? line.slice(0, maxLen) + '…' : line;
  }
  return '';
}

const sessionCache = new Map();
const MAX_SESSION_CACHE = 200;

export function parsePiSessionFile(filePath, { home, defaultWorkspace, lookupContextWindow } = {}) {
  if (!filePath) return null;
  let stat;
  try {
    stat = statSync(filePath);
    if (!stat.isFile()) return null;
  } catch {
    return null;
  }

  const cached = sessionCache.get(filePath);
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
    return cached.value;
  }

  let raw;
  try {
    raw = readFileSync(filePath, 'utf8');
  } catch {
    return null;
  }

  let header = null;
  const entries = [];
  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let obj;
    try {
      obj = JSON.parse(trimmed);
    } catch {
      continue;
    }
    if (!obj || typeof obj !== 'object') continue;
    if (obj.type === 'session') {
      header = obj;
    } else {
      entries.push(obj);
    }
  }

  const hasTreeIds = entries.some(e => typeof e.id === 'string' && e.id);
  let activeBranch = entries;
  if (hasTreeIds) {
    const byId = new Map();
    let leaf = null;
    for (const e of entries) {
      if (typeof e.id === 'string' && e.id) {
        byId.set(e.id, e);
        leaf = e;
      }
    }
    if (leaf) {
      const chain = [];
      const seen = new Set();
      let cur = leaf;
      while (cur && typeof cur.id === 'string' && !seen.has(cur.id)) {
        seen.add(cur.id);
        chain.push(cur);
        cur = typeof cur.parentId === 'string' ? byId.get(cur.parentId) : null;
      }
      activeBranch = chain.reverse();
    }
  }

  const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 };
  let hasUsage = false;
  let model = null;
  let sessionName = '';
  let firstUserText = '';
  const cwd = typeof header?.cwd === 'string' && header.cwd ? header.cwd : null;
  const pwdBase = cwd || defaultWorkspace || null;
  let pwd = pwdBase;
  let startedAt = toTimestampMs(header?.timestamp);
  let lastEntryAt = null;
  let lastEntryRole = null;
  let lastStopReason = null;
  let turnStartAt = null;
  const rateSamples = [];

  const pendingCallIds = new Set();
  let pendingUnnamedCalls = 0;
  const displayEntries = [];

  for (let i = 0; i < activeBranch.length; i++) {
    const e = activeBranch[i];
    const ts = toTimestampMs(e.timestamp) ?? toTimestampMs(e.message?.timestamp);
    if (startedAt == null && ts != null) startedAt = ts;
    if (ts != null) lastEntryAt = ts;

    if (e.type === 'session_info' && typeof e.name === 'string' && e.name.trim()) {
      sessionName = e.name.trim();
    } else if (e.type === 'model_change' && e.modelId) {
      model = e.provider ? `${e.provider}/${e.modelId}` : String(e.modelId);
    } else if (e.type === 'usage' && e.usage && typeof e.usage === 'object') {
      accumulateUsage(usage, e.usage, { updateLatest: false });
      hasUsage = true;
    } else if (e.type === 'compaction' || e.type === 'branch_summary') {
      if (e.usage && typeof e.usage === 'object') {
        accumulateUsage(usage, e.usage, { updateLatest: false });
        hasUsage = true;
      }
      if (ts != null) turnStartAt = ts;
    } else if (e.type === 'custom_message' && e.display !== false) {
      const content = e.content;
      const parts = normalizeContentParts(content);
      const hasText = parts.some(p => typeof p === 'string' ? p : (p?.type === 'text' && p.text));
      if (hasText) {
        displayEntries.push({
          id: e.id || `cm-${i}`,
          kind: 'custom_message',
          msg: { role: 'user', content, timestamp: ts }
        });
      }
      if (ts != null) turnStartAt = ts;
    } else if (e.type === 'message' && e.message && typeof e.message === 'object') {
      const msg = e.message;
      const role = msg.role;
      if (role !== 'system') {
        lastEntryRole = role || lastEntryRole;
        displayEntries.push({
          id: e.id || `m-${i}`,
          kind: 'message',
          msg: ts != null && msg.timestamp == null ? { ...msg, timestamp: ts } : msg
        });
      }
      if (role === 'user') {
        if (!firstUserText) firstUserText = extractFirstLine(msg.content);
        if (ts != null) turnStartAt = ts;
        pendingCallIds.clear();
        pendingUnnamedCalls = 0;
        lastStopReason = null;
      } else if (role === 'assistant') {
        if (msg.model) {
          model = msg.provider && !String(msg.model).includes('/') ? `${msg.provider}/${msg.model}` : String(msg.model);
        }
        if (msg.usage && typeof msg.usage === 'object') {
          accumulateUsage(usage, msg.usage, { updateLatest: true });
          hasUsage = true;
          const rate = computeOutputRate(msg.usage.output, turnStartAt, ts);
          if (rate != null) {
            rateSamples.push(rate);
            if (rateSamples.length > MAX_RATE_SAMPLES) rateSamples.shift();
          }
        }
        turnStartAt = null;
        if (typeof msg.stopReason === 'string') lastStopReason = msg.stopReason;
        if (msg.stopReason === 'error' || msg.stopReason === 'aborted') {
          pendingCallIds.clear();
          pendingUnnamedCalls = 0;
        }
        for (const p of normalizeContentParts(msg.content)) {
          if (!p || typeof p !== 'object' || p.type !== 'toolCall') continue;
          const nextPwd = pwdFromToolCall(p.name, p.arguments, pwdBase, home);
          if (nextPwd) pwd = nextPwd;
          if (msg.stopReason !== 'error' && msg.stopReason !== 'aborted') {
            const callId = p.id || p.toolCallId;
            if (callId) pendingCallIds.add(callId);
            else pendingUnnamedCalls += 1;
          }
        }
      } else if (role === 'toolResult') {
        if (ts != null) turnStartAt = ts;
        const parts = normalizeContentParts(msg.content);
        const partCallId = parts.find(p => p && typeof p === 'object' && (p.toolCallId || p.id));
        const toolCallId = msg.toolCallId || partCallId?.toolCallId || partCallId?.id;
        if (toolCallId && pendingCallIds.has(toolCallId)) {
          pendingCallIds.delete(toolCallId);
        } else if (pendingUnnamedCalls > 0) {
          pendingUnnamedCalls -= 1;
        }
      }
    }
  }

  const messages = displayEntries.slice(-80).flatMap(item =>
    normalizeModelMessages([item.msg], item.id, { skipSystem: true })
  );

  const hasPendingToolCall = pendingCallIds.size > 0 || pendingUnnamedCalls > 0;
  if (rateSamples.length > 0) {
    usage.rateSamples = rateSamples;
    usage.outputRate = rateSamples[rateSamples.length - 1];
  }
  const finalUsage = hasUsage ? usage : undefined;
  const context = computeContext(usage.latest ?? 0, null, null, model, lookupContextWindow);

  const result = {
    filePath,
    mtimeMs: stat.mtimeMs,
    sessionId: typeof header?.id === 'string' ? header.id : null,
    cwd,
    pwd,
    model,
    sessionName,
    firstUserText,
    startedAt,
    lastEntryAt,
    lastEntryRole,
    lastStopReason,
    hasPendingToolCall,
    usage: finalUsage,
    context,
    messages
  };

  if (sessionCache.size >= MAX_SESSION_CACHE) {
    const oldestKey = sessionCache.keys().next().value;
    if (oldestKey !== undefined) sessionCache.delete(oldestKey);
  }
  sessionCache.set(filePath, { mtimeMs: stat.mtimeMs, size: stat.size, value: result });
  return result;
}
