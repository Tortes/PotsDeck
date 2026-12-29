import { execFile } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, readlinkSync, statSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { encodePiCwd, expandHome, parsePiSessionFile } from './shared.mjs';

const execFileAsync = promisify(execFile);

const EXCLUDED_SUBSTRINGS = ['monitor.mjs', 'pi-durable-bot'];
const SHELL_WRAPPERS = new Set(['sh', 'bash', 'zsh', 'fish', 'tmux', 'grep', 'rg', 'ps', 'pgrep', 'pkill', 'sed', 'awk', 'cat', 'tail', 'less', 'vim', 'nvim']);
const JS_RUNTIMES = new Set(['node', 'bun', 'tsx', 'deno']);
const PI_SCRIPT_SUFFIXES = ['/pi', '/pi.js', '/pi.mjs', '/pi-coding-agent', 'coding-agent/dist/cli.js'];

export function tokenizeArgs(cmdLine) {
  const s = String(cmdLine || '');
  const tokens = [];
  let cur = '';
  let quote = null;
  let escaping = false;
  let started = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (escaping) {
      cur += ch;
      escaping = false;
      started = true;
      continue;
    }
    if (ch === '\\' && quote !== "'") {
      escaping = true;
      started = true;
      continue;
    }
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      started = true;
      continue;
    }
    if (/\s/.test(ch)) {
      if (started) {
        tokens.push(cur);
        cur = '';
        started = false;
      }
      continue;
    }
    cur += ch;
    started = true;
  }
  if (started) tokens.push(cur);
  return tokens;
}

function cleanBinName(token) {
  return basename(String(token || '')).replace(/^-+/, '').replace(/\.exe$/i, '').toLowerCase();
}

export function isPiProcess(args, selfPid) {
  let tokens;
  let rawLine;
  if (args && typeof args === 'object' && !Array.isArray(args)) {
    if (selfPid != null && args.pid === selfPid) return false;
    rawLine = typeof args.args === 'string' ? args.args : '';
    tokens = Array.isArray(args.tokens) ? args.tokens : tokenizeArgs(rawLine);
  } else if (Array.isArray(args)) {
    tokens = args;
    rawLine = args.join(' ');
  } else {
    rawLine = String(args || '');
    tokens = tokenizeArgs(rawLine);
  }
  if (!tokens.length) return false;

  const lowerLine = rawLine.toLowerCase();
  for (const ex of EXCLUDED_SUBSTRINGS) {
    if (lowerLine.includes(ex)) return false;
  }

  const bin = cleanBinName(tokens[0]);
  if (!bin || SHELL_WRAPPERS.has(bin) || bin === 'pots') return false;
  if (bin === 'pi' || bin === 'pi-coding-agent') return true;

  if (JS_RUNTIMES.has(bin)) {
    for (let i = 1; i < tokens.length; i++) {
      const t = tokens[i];
      if (!t || t === '--') continue;
      if (t.startsWith('-')) {
        // Skip runtime flags that take a separate value argument
        if (t === '-r' || t === '--require' || t === '--loader' || t === '--import' || t === '--conditions' || t === '-e' || t === '--eval' || t === '--print') {
          i += 1;
        }
        continue;
      }
      const norm = t.replace(/\\/g, '/').toLowerCase();
      if (norm.includes('pi-durable-bot') || norm.includes('monitor.mjs') || norm === 'pots' || norm.endsWith('/pots')) {
        return false;
      }
      return PI_SCRIPT_SUFFIXES.some(suffix => norm === suffix.slice(1) || norm.endsWith(suffix));
    }
  }
  return false;
}

export function parsePiArgs(tokens) {
  const list = Array.isArray(tokens) ? tokens : tokenizeArgs(tokens);
  const out = {
    session: null,
    sessionDir: null,
    sessionId: null,
    name: null,
    model: null,
    printMode: false,
    mode: null,
    noSession: false,
    prompt: null
  };
  const valueFlags = new Map([
    ['--session', 'session'],
    ['--session-dir', 'sessionDir'],
    ['--session-id', 'sessionId'],
    ['--name', 'name'],
    ['-n', 'name'],
    ['--model', 'model'],
    ['--mode', 'mode']
  ]);
  const skipValueFlags = new Set(['--provider', '--thinking', '--system-prompt', '--append-system-prompt', '--tools', '--extension', '-e', '--skill', '--export', '--prompt-template', '--theme', '--api-key']);

  // Advance past executable (and JS runtime script path if applicable)
  let start = 1;
  const bin = cleanBinName(list[0]);
  if (JS_RUNTIMES.has(bin)) {
    for (let i = 1; i < list.length; i++) {
      if (list[i].startsWith('-')) {
        if (list[i] === '-r' || list[i] === '--require' || list[i] === '--loader' || list[i] === '--import') i += 1;
        continue;
      }
      start = i + 1;
      break;
    }
  }

  for (let i = start; i < list.length; i++) {
    const t = list[i];
    if (t === '--') {
      const rest = list.slice(i + 1).join(' ').trim();
      if (rest && !out.prompt) out.prompt = rest.slice(0, 64);
      break;
    }
    if (t === '-p' || t === '--print') {
      out.printMode = true;
      continue;
    }
    if (t === '--no-session') {
      out.noSession = true;
      continue;
    }
    const eq = t.indexOf('=');
    if (eq > 0 && t.startsWith('-')) {
      const flag = t.slice(0, eq);
      const val = t.slice(eq + 1);
      if (valueFlags.has(flag)) out[valueFlags.get(flag)] = val;
      continue;
    }
    if (valueFlags.has(t) && i + 1 < list.length) {
      out[valueFlags.get(t)] = list[++i];
      continue;
    }
    if (skipValueFlags.has(t) && i + 1 < list.length) {
      i += 1;
      continue;
    }
    if (!t.startsWith('-') && !out.prompt && !t.startsWith('@')) {
      const trimmed = t.trim().split('\n')[0];
      if (trimmed) out.prompt = trimmed.length > 64 ? trimmed.slice(0, 64) + '…' : trimmed;
    }
  }
  return out;
}

async function defaultScanProcesses() {
  if (process.platform === 'win32') return [];
  try {
    const { stdout } = await execFileAsync('ps', ['-eo', 'pid=,ppid=,args='], {
      timeout: 2500,
      maxBuffer: 4 * 1024 * 1024
    });
    const procs = [];
    for (const line of stdout.split('\n')) {
      const m = line.match(/^\s*(\d+)\s+(\d+)\s+(.+?)\s*$/);
      if (!m) continue;
      procs.push({ pid: Number(m[1]), ppid: Number(m[2]), args: m[3] });
    }
    return procs;
  } catch {
    return null;
  }
}

async function defaultReadCwds(pids) {
  const out = new Map();
  if (!pids.length) return out;
  if (process.platform === 'linux') {
    for (const pid of pids) {
      try {
        out.set(pid, readlinkSync(`/proc/${pid}/cwd`));
      } catch {}
    }
    return out;
  }
  if (process.platform === 'darwin') {
    try {
      const { stdout } = await execFileAsync('lsof', ['-a', '-d', 'cwd', '-p', pids.join(','), '-Fn'], {
        timeout: 2500,
        maxBuffer: 2 * 1024 * 1024
      });
      let curPid = null;
      for (const line of stdout.split('\n')) {
        if (line.startsWith('p')) {
          const n = Number(line.slice(1));
          curPid = Number.isInteger(n) ? n : null;
        } else if (line.startsWith('n') && curPid != null) {
          out.set(curPid, line.slice(1));
        }
      }
    } catch {}
  }
  return out;
}

async function defaultReadOpenSessions(pids, sessionsDir) {
  const out = new Map();
  if (process.platform !== 'linux' || !pids.length || !sessionsDir) return out;
  const normBase = resolve(sessionsDir);
  for (const pid of pids) {
    const fdDir = `/proc/${pid}/fd`;
    let entries;
    try {
      entries = readdirSync(fdDir);
    } catch {
      continue;
    }
    let best = null;
    let bestMtime = -1;
    for (const fd of entries) {
      let target;
      try {
        target = readlinkSync(join(fdDir, fd));
      } catch {
        continue;
      }
      if (!target.endsWith('.jsonl')) continue;
      if (!resolve(target).startsWith(normBase)) continue;
      try {
        const st = statSync(target);
        if (st.isFile() && st.mtimeMs > bestMtime) {
          bestMtime = st.mtimeMs;
          best = target;
        }
      } catch {}
    }
    if (best) out.set(pid, best);
  }
  return out;
}

async function defaultReadPotsChildren(pids) {
  const out = new Map();
  if (!pids.length) return out;
  if (process.platform === 'linux') {
    for (const pid of pids) {
      try {
        const raw = readFileSync(`/proc/${pid}/environ`, 'utf8');
        for (const entry of raw.split('\0')) {
          if (entry.startsWith('POTS_CHILD=')) {
            const val = entry.slice('POTS_CHILD='.length).trim();
            if (val) out.set(pid, val);
            break;
          }
        }
      } catch {}
    }
    return out;
  }
  if (process.platform === 'darwin') {
    try {
      const { stdout } = await execFileAsync('ps', ['eww', '-o', 'pid=,command=', '-p', pids.join(',')], {
        timeout: 2500,
        maxBuffer: 4 * 1024 * 1024
      });
      for (const line of stdout.split('\n')) {
        const m = line.match(/^\s*(\d+)\s+(.+)$/);
        if (!m) continue;
        const pid = Number(m[1]);
        const envMatch = m[2].match(/\bPOTS_CHILD=([^\s]+)/);
        if (envMatch && envMatch[1]) out.set(pid, envMatch[1]);
      }
    } catch {}
  }
  return out;
}

function listJsonlFiles(dir) {
  try {
    return readdirSync(dir)
      .filter(f => f.endsWith('.jsonl'))
      .map(f => {
        const full = join(dir, f);
        try {
          const st = statSync(full);
          return st.isFile() ? { name: f, path: full, mtimeMs: st.mtimeMs } : null;
        } catch {
          return null;
        }
      })
      .filter(Boolean)
      .sort((a, b) => b.mtimeMs - a.mtimeMs);
  } catch {
    return [];
  }
}

function resolveSessionFolder(proc, cwd, sessionsDir, home) {
  if (proc.flags.sessionDir) {
    return resolve(cwd || process.cwd(), expandHome(proc.flags.sessionDir, home));
  }
  return sessionsDir && cwd ? join(sessionsDir, encodePiCwd(cwd)) : null;
}

function findExplicitSession(proc, cwd, openMap, sessionsDir, home) {
  if (proc.flags.noSession) return null;
  if (proc.flags.session) {
    const candidate = resolve(cwd || process.cwd(), expandHome(proc.flags.session, home));
    if (existsSync(candidate)) return candidate;
  }
  const opened = openMap.get(proc.pid);
  if (opened && existsSync(opened)) return opened;
  if (proc.flags.sessionId) {
    const folder = resolveSessionFolder(proc, cwd, sessionsDir, home);
    if (folder) {
      const files = listJsonlFiles(folder);
      const suffix = `_${proc.flags.sessionId}.jsonl`;
      const exact = files.find(f => f.name.endsWith(suffix) || f.name === `${proc.flags.sessionId}.jsonl`);
      if (exact) return exact.path;
    }
  }
  return null;
}

function findFuzzySession(proc, cwd, sessionsDir, assignedFiles, home) {
  if (proc.flags.noSession || proc.flags.session || proc.flags.sessionId) return null;
  const folder = resolveSessionFolder(proc, cwd, sessionsDir, home);
  if (!folder) return null;
  const files = listJsonlFiles(folder);
  const unassigned = files.find(f => !assignedFiles.has(f.path));
  return unassigned ? unassigned.path : null;
}

export function createPiProvider(opts = {}) {
  const {
    enabled = true,
    sessionsDir: customSessionsDir,
    recentMinutes = 0,
    scanProcesses = defaultScanProcesses,
    readCwds = defaultReadCwds,
    readOpenSessions = defaultReadOpenSessions,
    readPotsChildren = defaultReadPotsChildren,
    now = () => Date.now()
  } = opts;

  const isCustomScan = opts.scanProcesses != null;
  let lastScanAt = 0;
  let cachedProcs = [];
  let hasSuccessfulScan = false;
  const seenProcs = new Map();
  const exitedProcs = [];
  const MAX_EXITED = 10;

  return {
    name: 'pi',
    async discover(ctx = {}) {
      if (!enabled) return [];
      const currentNow = now();
      const home = ctx.home;
      const sessionsDir = customSessionsDir
        ? expandHome(customSessionsDir, home)
        : (home ? join(home, '.pi', 'agent', 'sessions') : null);

      if (isCustomScan || currentNow - lastScanAt >= 1200) {
        let scanned = null;
        try {
          const raw = await scanProcesses();
          if (Array.isArray(raw)) scanned = raw;
        } catch {
          scanned = null;
        }
        if (scanned !== null) {
          cachedProcs = scanned;
          hasSuccessfulScan = true;
          lastScanAt = currentNow;
        } else if (!hasSuccessfulScan) {
          return [];
        }
      }

      let liveProcs = [];
      for (const p of cachedProcs) {
        if (!p || typeof p.pid !== 'number' || p.pid === process.pid) continue;
        if (!isPiProcess(p.args, process.pid)) continue;
        const tokens = tokenizeArgs(p.args);
        liveProcs.push({
          pid: p.pid,
          ppid: p.ppid,
          args: p.args,
          tokens,
          flags: parsePiArgs(tokens)
        });
      }

      const rawPidList = liveProcs.map(p => p.pid);
      const [cwds, openMap, potsChildren] = await Promise.all([
        readCwds(rawPidList).catch(() => new Map()),
        readOpenSessions(rawPidList, sessionsDir).catch(() => new Map()),
        readPotsChildren(rawPidList).catch(() => new Map())
      ]);

      // Collapse thin wrapper/shim parent pi processes that have no explicit session
      let collapsed = true;
      while (collapsed) {
        collapsed = false;
        const byPid = new Map(liveProcs.map(p => [p.pid, p]));
        const parentsWithKids = new Set();
        for (const p of liveProcs) {
          if (byPid.has(p.ppid) && p.ppid !== p.pid) parentsWithKids.add(p.ppid);
        }
        const dropMap = new Map();
        for (const p of liveProcs) {
          if (parentsWithKids.has(p.pid) && !p.flags.session && !p.flags.sessionId && !openMap.has(p.pid)) {
            dropMap.set(p.pid, p.ppid);
          }
        }
        if (dropMap.size > 0) {
          collapsed = true;
          for (const pid of dropMap.keys()) seenProcs.delete(pid);
          liveProcs = liveProcs
            .filter(p => !dropMap.has(p.pid))
            .map(p => (dropMap.has(p.ppid) ? { ...p, ppid: dropMap.get(p.ppid) } : p));
        }
      }

      const livePids = new Set(liveProcs.map(p => p.pid));
      // Remove stale exited entries for PIDs that are live again
      for (let i = exitedProcs.length - 1; i >= 0; i--) {
        if (livePids.has(exitedProcs[i].pid)) exitedProcs.splice(i, 1);
      }
      // Move disappeared processes into exitedProcs BEFORE session matching (deduplicated by pid)
      for (const [pid, prev] of [...seenProcs.entries()]) {
        if (livePids.has(pid)) continue;
        seenProcs.delete(pid);
        for (let i = exitedProcs.length - 1; i >= 0; i--) {
          if (exitedProcs[i].pid === pid) exitedProcs.splice(i, 1);
        }
        exitedProcs.unshift({
          ...prev,
          endedAt: currentNow
        });
      }
      if (exitedProcs.length > MAX_EXITED) exitedProcs.length = MAX_EXITED;

      const procCwds = new Map();
      for (const proc of liveProcs) {
        const prev = seenProcs.get(proc.pid);
        procCwds.set(proc.pid, cwds.get(proc.pid) || prev?.cwd || null);
      }

      const sessionByPid = new Map();
      const assignedFiles = new Set();

      // Pass 1: reserve explicit bindings (--session, open FD, --session-id)
      // If a live process explicitly claims an exited process's session, drop the stale exited entry.
      for (const proc of liveProcs) {
        const explicit = findExplicitSession(proc, procCwds.get(proc.pid), openMap, sessionsDir, home);
        if (explicit) {
          const normExplicit = resolve(explicit);
          for (let i = exitedProcs.length - 1; i >= 0; i--) {
            if (exitedProcs[i].sessionFile && resolve(exitedProcs[i].sessionFile) === normExplicit) {
              exitedProcs.splice(i, 1);
            }
          }
          sessionByPid.set(proc.pid, explicit);
          assignedFiles.add(explicit);
        }
      }

      // Pass 2: retain sticky previous bindings before guessing by mtime
      for (const proc of liveProcs) {
        if (sessionByPid.has(proc.pid)) continue;
        if (proc.flags.noSession || proc.flags.session || proc.flags.sessionId) continue;
        const prev = seenProcs.get(proc.pid);
        if (prev?.sessionFile && existsSync(prev.sessionFile) && !assignedFiles.has(prev.sessionFile)) {
          sessionByPid.set(proc.pid, prev.sessionFile);
          assignedFiles.add(prev.sessionFile);
        }
      }

      // Reserve remaining exited session files before Pass 3 so new processes don't fuzzy-steal them
      for (const ex of exitedProcs) {
        if (ex.sessionFile) assignedFiles.add(ex.sessionFile);
      }

      // Pass 3: fuzzy mtime fallback for remaining unmatched processes
      for (const proc of liveProcs) {
        if (sessionByPid.has(proc.pid)) continue;
        const fuzzy = findFuzzySession(proc, procCwds.get(proc.pid), sessionsDir, assignedFiles, home);
        if (fuzzy) {
          sessionByPid.set(proc.pid, fuzzy);
          assignedFiles.add(fuzzy);
        }
      }

      const agents = [];

      for (const proc of liveProcs) {
        const prev = seenProcs.get(proc.pid);
        const cwd = procCwds.get(proc.pid) || null;
        const sessionFile = sessionByPid.get(proc.pid) || null;

        const parsed = sessionFile
          ? parsePiSessionFile(sessionFile, {
              home,
              defaultWorkspace: cwd || ctx.defaultWorkspace,
              lookupContextWindow: ctx.lookupContextWindow
            })
          : null;

        const startedAt = parsed?.startedAt ?? prev?.startedAt ?? currentNow;
        const parent = potsChildren.get(proc.pid)
          || ((livePids.has(proc.ppid) || seenProcs.has(proc.ppid)) && proc.ppid !== proc.pid ? `pi-${proc.ppid}` : 'Main');
        const title = parsed?.sessionName || parsed?.firstUserText || proc.flags.name || proc.flags.prompt || (cwd ? basename(cwd) : '') || `pi #${proc.pid}`;
        const model = parsed?.model || proc.flags.model || null;

        seenProcs.set(proc.pid, {
          pid: proc.pid,
          ppid: proc.ppid,
          parent,
          cwd,
          sessionFile,
          flags: proc.flags,
          startedAt,
          model: model || prev?.model || null,
          title
        });

        let state;
        if (parsed?.lastStopReason === 'error') state = 3;
        else if (!parsed || parsed.hasPendingToolCall || parsed.lastEntryRole === 'user' || (currentNow - parsed.mtimeMs < 12000)) state = 0;
        else state = 5;

        agents.push({
          id: `pi-${proc.pid}`,
          conversationId: `pi:${parsed?.sessionId || proc.pid}`,
          kind: 'pi',
          source: 'pi-local',
          controllable: false,
          pid: proc.pid,
          parent,
          title,
          model,
          state,
          pwd: parsed?.pwd || cwd || null,
          startedAt,
          ...(state === 0 ? { since: parsed?.lastEntryAt || startedAt } : {}),
          usage: parsed?.usage,
          context: parsed?.context,
          getMessages: () => parsed?.messages || []
        });
      }

      for (const ex of exitedProcs) {
        const parsed = ex.sessionFile
          ? parsePiSessionFile(ex.sessionFile, {
              home,
              defaultWorkspace: ex.cwd || ctx.defaultWorkspace,
              lookupContextWindow: ctx.lookupContextWindow
            })
          : null;
        if (ex.sessionFile) assignedFiles.add(ex.sessionFile);
        const state = parsed?.lastStopReason === 'error' ? 3 : 1;
        agents.push({
          id: `pi-${ex.pid}`,
          conversationId: `pi:${parsed?.sessionId || ex.pid}`,
          kind: 'pi',
          source: 'pi-local',
          controllable: false,
          pid: ex.pid,
          parent: ex.parent || 'Main',
          title: parsed?.sessionName || parsed?.firstUserText || ex.title || `pi #${ex.pid}`,
          model: parsed?.model || ex.model || null,
          state,
          pwd: parsed?.pwd || ex.cwd || null,
          startedAt: parsed?.startedAt ?? ex.startedAt,
          endedAt: ex.endedAt,
          usage: parsed?.usage,
          context: parsed?.context,
          getMessages: () => parsed?.messages || []
        });
      }

      // Optional recent finished sessions scan
      if (recentMinutes > 0 && sessionsDir && existsSync(sessionsDir)) {
        const cutoff = currentNow - recentMinutes * 60000;
        let subdirs = [];
        try {
          subdirs = readdirSync(sessionsDir, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => join(sessionsDir, d.name));
        } catch {}
        const recentCandidates = [];
        for (const sub of subdirs) {
          for (const f of listJsonlFiles(sub)) {
            if (assignedFiles.has(f.path)) continue;
            if (f.mtimeMs < cutoff) continue;
            recentCandidates.push(f);
          }
        }
        recentCandidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
        for (const f of recentCandidates.slice(0, 20)) {
          const parsed = parsePiSessionFile(f.path, {
            home,
            defaultWorkspace: ctx.defaultWorkspace,
            lookupContextWindow: ctx.lookupContextWindow
          });
          if (!parsed) continue;
          const rawId = parsed.sessionId || basename(f.name, '.jsonl');
          const shortId = rawId.replace(/[^a-zA-Z0-9_-]/g, '').slice(-8) || 'session';
          agents.push({
            id: `pi-s-${shortId}`,
            conversationId: `pi:session:${rawId}`,
            kind: 'pi',
            source: 'pi-session',
            controllable: false,
            parent: 'Main',
            title: parsed.sessionName || parsed.firstUserText || basename(f.name, '.jsonl'),
            model: parsed.model || null,
            state: parsed.lastStopReason === 'error' ? 3 : 1,
            pwd: parsed.pwd || parsed.cwd || null,
            startedAt: parsed.startedAt ?? f.mtimeMs,
            endedAt: parsed.lastEntryAt ?? f.mtimeMs,
            usage: parsed.usage,
            context: parsed.context,
            getMessages: () => parsed.messages || []
          });
        }
      }

      return agents;
    }
  };
}
