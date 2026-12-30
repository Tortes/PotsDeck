import { createHash } from "node:crypto";
import { createServer, request } from "node:http";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { parseArgs } from "node:util";
import {
  MAX_RATE_SAMPLES,
  computeContext,
  computeOutputRate,
  expandHome,
  normalizeContentParts,
  normalizeModelMessages,
  pwdFromCommand,
  pwdFromToolCall,
  toTimestampMs
} from "./providers/shared.mjs";
import { createPiProvider } from "./providers/pi.mjs";
import {
  collectProviderAgents,
  createExternalDirProvider,
  loadCustomProviders,
  withTimeout
} from "./providers/registry.mjs";

const windows = process.platform === "win32";

function controlSocket(botFolder) {
  const socket = join(botFolder, "control.sock");
  const name = `pots-${createHash("sha256").update(windows ? botFolder.toLowerCase() : botFolder).digest("hex").slice(0, 16)}`;
  if (windows) return `\\\\.\\pipe\\${name}`;
  return Buffer.byteLength(socket) < 100 ? socket : join(tmpdir(), `${name}.sock`);
}

const {
  values: {
    control,
    bot,
    port,
    "no-pi": noPi,
    "pi-sessions-dir": piSessionsDir,
    "pi-recent": piRecent,
    "external-dir": externalDir,
    provider: providerPaths
  }
} = parseArgs({
  options: {
    control: { type: "boolean" },
    bot: { type: "string" },
    port: { type: "string", default: "0" },
    "no-pi": { type: "boolean", default: false },
    "pi-sessions-dir": { type: "string" },
    "pi-recent": { type: "string", default: "0" },
    "external-dir": { type: "string", multiple: true },
    provider: { type: "string", multiple: true }
  }
});

const userHome = homedir();
const root = resolve(process.env.POTS_HOME || join(userHome, ".pots"), "bots");
const ids = readdirSync(root, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name);
const id = bot ?? (ids.length === 1 ? ids[0] : null);
if (!ids.includes(id)) throw Error("Choose --bot <id> from " + ids.join(", "));
const folder = join(root, id);
const defaultWorkspace = join(folder, "workspace");
const db = new DatabaseSync(join(folder, "bot.sqlite"), { readOnly: true });

function ask(path, body) {
  return new Promise((done, fail) => {
    const req = request(
      {
        socketPath: controlSocket(folder),
        path,
        method: body ? "POST" : "GET",
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(body ? 30000 : 5000)
      },
      async res => {
        try {
          res.setEncoding("utf8");
          let s = "";
          for await (const chunk of res) s += chunk;
          const r = JSON.parse(s);
          if (!r.ok) throw Error(r.error || "Pots error");
          done(r.result);
        } catch (e) {
          fail(e);
        }
      }
    );
    req.on("error", fail).end(JSON.stringify(body));
  });
}

const customWindows = new Map();
const modelFiles = [...new Set([
  join(userHome, ".pi", "agent", "models.json"),
  ...(process.env.PI_CODING_AGENT_DIR?.trim()
    ? [join(resolve(expandHome(process.env.PI_CODING_AGENT_DIR.trim(), userHome)), "models.json")]
    : [])
])];
const addModel = (provider, m) => {
  if (!m || typeof m !== "object" || typeof m.contextWindow !== "number" || m.contextWindow <= 0) return;
  if (typeof m.id === "string" && m.id) {
    customWindows.set(m.id.toLowerCase(), m.contextWindow);
    if (provider) customWindows.set(`${provider}/${m.id}`.toLowerCase(), m.contextWindow);
  }
};
for (const modelFile of modelFiles) {
  try {
    const parsed = JSON.parse(readFileSync(modelFile, "utf8"));
    if (parsed?.providers && typeof parsed.providers === "object") {
      for (const [provider, cfg] of Object.entries(parsed.providers)) {
        if (Array.isArray(cfg?.models)) for (const m of cfg.models) addModel(provider, m);
      }
    } else if (Array.isArray(parsed)) {
      for (const m of parsed) addModel("", m);
    } else if (Array.isArray(parsed?.models)) {
      for (const m of parsed.models) addModel("", m);
    } else if (parsed && typeof parsed === "object") {
      for (const [k, v] of Object.entries(parsed)) {
        if (typeof v === "number" && v > 0) customWindows.set(k.toLowerCase(), v);
        else if (v && typeof v.contextWindow === "number" && v.contextWindow > 0) customWindows.set(k.toLowerCase(), v.contextWindow);
      }
    }
  } catch {}
}

function lookupContextWindow(model) {
  if (!model) return null;
  const raw = String(model).trim().toLowerCase();
  if (!raw) return null;
  if (customWindows.has(raw)) return customWindows.get(raw);
  const short = raw.includes("/") ? raw.slice(raw.lastIndexOf("/") + 1) : raw;
  if (customWindows.has(short)) return customWindows.get(short);
  if (/\b1m\b|\[1m\]/.test(raw)) return 1_000_000;
  if (raw.includes("gemini")) return 1_000_000;
  if (raw.includes("gpt-6") || /gpt-5\.[456]/.test(raw)) return 1_050_000;
  if (/gpt-5\.[123]/.test(raw)) return 400_000;
  if (/gpt-4\.1/.test(raw)) return 1_000_000;
  if (raw.includes("gpt-5") || /\bo[134]\b/.test(raw) || /o[134]-/.test(raw)) return 200_000;
  if (raw.includes("gpt-4o") || raw.includes("gpt-4-turbo")) return 128_000;
  if (raw.includes("claude")) return 200_000;
  if (raw.includes("grok-4")) return 256_000;
  if (raw.includes("grok")) return 131_072;
  if (raw.includes("qwen")) return 131_072;
  if (raw.includes("deepseek") || raw.includes("kimi") || raw.includes("glm") || raw.includes("minimax")) return 128_000;
  return null;
}

const providerCtx = {
  home: userHome,
  botId: id,
  botFolder: folder,
  defaultWorkspace,
  lookupContextWindow
};

const externalDirs = [
  join(folder, "external-agents"),
  ...(process.env.POTSDECK_EXTERNAL_DIR ? [process.env.POTSDECK_EXTERNAL_DIR] : []),
  ...(externalDir || [])
];
const customProviders = await loadCustomProviders(providerPaths || [], providerCtx);
const providers = [
  createPiProvider({
    enabled: !noPi,
    sessionsDir: piSessionsDir,
    recentMinutes: Number(piRecent) || 0
  }),
  createExternalDirProvider({ dirs: externalDirs }),
  ...customProviders
];

const usage = new Map();
const turnStarts = new Map();
const pwds = new Map();
const scan = db.prepare("SELECT id,conversation_id AS cid,record FROM pi_entries WHERE id>? ORDER BY id");
let last = 0;

function parseRecord(record) {
  if (typeof record !== "string") return { msgs: [], recordTs: null };
  try {
    const parsed = JSON.parse(record);
    if (!Array.isArray(parsed?.model)) return { msgs: [], recordTs: null };
    return {
      msgs: parsed.model.filter(m => m && typeof m === "object"),
      recordTs: toTimestampMs(parsed.timestamp)
    };
  } catch {
    return { msgs: [], recordTs: null };
  }
}

function parseRecordMessages(record) {
  return parseRecord(record).msgs;
}

function update() {
  for (const r of scan.iterate(last)) {
    const k = String(r.cid);
    const { msgs, recordTs } = parseRecord(r.record);
    for (const msg of msgs) {
      const msgTs = toTimestampMs(msg.timestamp) ?? (msgs.length === 1 ? recordTs : null);
      if ((msg.role === "user" || msg.role === "toolResult") && msgTs != null) {
        turnStarts.set(k, msgTs);
      }
      const u = msg.usage;
      if (u && typeof u === "object") {
        const a = usage.get(k) ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 };
        for (const field of ["input", "output", "cacheRead", "cacheWrite"]) a[field] += u[field] || 0;
        const stepTokens = u.totalTokens ?? ((u.input || 0) + (u.output || 0) + (u.cacheRead || 0) + (u.cacheWrite || 0));
        if (stepTokens > 0) a.latest = stepTokens;
        a.total += stepTokens;
        if (u.cost?.total != null) a.cost = (a.cost || 0) + u.cost.total;
        if (msg.role === "assistant") {
          const rate = computeOutputRate(u.output, turnStarts.get(k), msgTs);
          if (rate != null) {
            if (!Array.isArray(a.rateSamples)) a.rateSamples = [];
            a.rateSamples.push(rate);
            if (a.rateSamples.length > MAX_RATE_SAMPLES) a.rateSamples.shift();
            a.outputRate = rate;
          }
        }
        usage.set(k, a);
      }
      if (msg.role === "assistant") {
        turnStarts.delete(k);
      }
      for (const p of normalizeContentParts(msg.content)) {
        if (!p || typeof p !== "object" || p.type !== "toolCall") continue;
        const nextPwd = pwdFromToolCall(p.name, p.arguments, defaultWorkspace, userHome);
        if (nextPwd) pwds.set(k, nextPwd);
      }
    }
    last = r.id;
  }
}

const history = db.prepare("SELECT id,record FROM pi_entries WHERE conversation_id=? ORDER BY id DESC LIMIT 80");
function messages(cid) {
  return history.all(cid).reverse().flatMap(({ id, record }) =>
    normalizeModelMessages(parseRecordMessages(record), id)
  );
}

let writable = false;
let checkAt = 0;

function resolvePwd(c) {
  if (c.pwd || c.cwd) return c.pwd || c.cwd;
  const calls = c.activity?.calls;
  if (Array.isArray(calls)) {
    for (let i = calls.length - 1; i >= 0; i--) {
      const cmd = calls[i]?.command;
      if (typeof cmd === "string") {
        const livePwd = pwdFromCommand(cmd, defaultWorkspace, userHome);
        if (livePwd) return livePwd;
      }
    }
  }
  return pwds.get(String(c.conversationId)) || defaultWorkspace;
}

function resolveContext(c, isMain, model, u, mainModel, ctx) {
  let used, win, compactAt;
  if (isMain) {
    used = typeof ctx?.used === "number" ? ctx.used : (u?.latest ?? 0);
    win = typeof ctx?.window === "number" ? ctx.window : null;
    compactAt = typeof ctx?.compactAt === "number" ? ctx.compactAt : null;
  } else {
    used = typeof c.context?.used === "number" ? c.context.used : (u?.latest ?? 0);
    win = typeof c.context?.window === "number"
      ? c.context.window
      : (typeof c.contextWindow === "number"
        ? c.contextWindow
        : ((!c.model || c.model === mainModel) && typeof ctx?.window === "number" ? ctx.window : null));
    compactAt = typeof c.context?.compactAt === "number" ? c.context.compactAt : null;
  }
  return computeContext(used, win, compactAt, model, lookupContextWindow);
}

async function snapshot(child) {
  const [s, { children }, ctx] = await Promise.all([
    ask("/status"),
    ask("/children"),
    ask("/context").catch(() => null)
  ]);
  if (control && Date.now() > checkAt) {
    writable = await ask("/tools").then(r => r.tools.some(t => t.name === "task")).catch(() => false);
    checkAt = Date.now() + 30000;
  }
  update();

  const potsAgents = [
    {
      id: "Main",
      title: s.name || id,
      conversationId: "1",
      state: s.waiting ? 2 : s.busy ? 0 : 5,
      kind: "pots",
      source: "pots-main",
      controllable: false
    },
    ...children.reverse().map(c => {
      const state = c.stoppedAt ? 4 : c.since ? 0 : c.failed ? 3 : c.endedAt ? 1 : 2;
      return {
        ...c,
        state,
        kind: "pots",
        source: "pots-child",
        controllable: Boolean(writable && !c.stoppedAt)
      };
    })
  ].map(c => {
    const isMain = c.id === "Main";
    const model = c.model || s.model;
    const u = usage.get(String(c.conversationId));
    return {
      ...c,
      model,
      usage: u,
      pwd: resolvePwd(c),
      context: resolveContext(c, isMain, model, u, s.model, ctx)
    };
  });

  const reservedIds = new Set(potsAgents.map(a => a.id));
  const externalAgents = await collectProviderAgents(providers, providerCtx, reservedIds);
  const agents = [...potsAgents, ...externalAgents];
  const a = agents.find(c => c.id === child) || agents[0];

  let msgs = [];
  if (a.source === "pots-main" || a.source === "pots-child") {
    msgs = messages(a.conversationId);
  } else if (typeof a._getMessages === "function") {
    const loaded = await withTimeout(Promise.resolve().then(() => a._getMessages()), 1500, []);
    if (Array.isArray(loaded)) msgs = loaded;
  }

  const cleanAgents = agents.map(({ _getMessages, ...rest }) => rest);
  return {
    id,
    version: s.version,
    home: userHome,
    writable,
    agents: cleanAgents,
    selected: a.id,
    messages: msgs
  };
}

const assets = new Map(["index.html", "app.js"].map(f => ["/" + f, readFileSync(new URL(f, import.meta.url))]));
const server = createServer(async (req, res) => {
  const host = "127.0.0.1:" + server.address().port;
  const reject = (code, msg = "Denied") => {
    res.writeHead(code);
    res.end(msg);
  };
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Content-Security-Policy", "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
  res.setHeader("Referrer-Policy", "no-referrer");
  if (req.headers.host !== host) return reject(403);
  const url = new URL(req.url, "http://" + host);
  const path = url.pathname === "/" ? "/index.html" : url.pathname;
  if (assets.has(path)) {
    res.writeHead(200, { "Content-Type": (path.endsWith("js") ? "text/javascript" : "text/html") + "; charset=utf-8" });
    return res.end(assets.get(path));
  }
  if (req.headers["sec-fetch-site"] === "cross-site") return reject(403);
  if (path === "/events" && req.method === "GET") {
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    let prev = "";
    let timer;
    res.on("close", () => clearTimeout(timer));
    async function tick() {
      let data;
      try {
        data = JSON.stringify(await snapshot(url.searchParams.get("child")));
      } catch (e) {
        data = JSON.stringify({ error: e.message });
      }
      if (res.destroyed) return;
      const ok = res.write(data === prev ? ": ping\n\n" : "data: " + data + "\n\n");
      prev = data;
      const schedule = () => {
        timer = setTimeout(tick, 1500);
      };
      if (ok) schedule();
      else res.once("drain", schedule);
    }
    return tick();
  }
  if (path !== "/task" || req.method !== "POST" || !control || !writable || req.headers.origin !== "http://" + host) {
    return reject(403);
  }
  try {
    let body = "";
    req.setEncoding("utf8");
    for await (const part of req) {
      body += part;
      if (body.length > 32000) return reject(413);
    }
    const { child, action, message, cid } = JSON.parse(body);
    if (!["send", "interrupt", "stop"].includes(action)) return reject(400);
    const c = (await ask("/children")).children.find(x => x.id === child && x.conversationId === cid);
    if (!c || c.stoppedAt || (action === "interrupt" && !c.since)) return reject(409, "Child changed");
    const args = { action, child };
    if (action === "send") {
      if (typeof message !== "string" || !message.trim()) return reject(400);
      args.message = message;
    }
    const result = await ask("/tools/call", { name: "task", arguments: args });
    res.end(JSON.stringify(result));
  } catch (e) {
    reject(502, e.message);
  }
});
server.listen(Number(port), "127.0.0.1", () => console.log("http://127.0.0.1:" + server.address().port + "/"));
