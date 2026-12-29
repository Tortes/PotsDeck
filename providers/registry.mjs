import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { computeContext, expandHome, isPidAlive, normalizeState, parsePiSessionFile, truncateText } from './shared.mjs';

const MAX_MANIFEST_BYTES = 512 * 1024;
const MAX_TEXT_TAIL_BYTES = 64 * 1024;

function normalizeExternalMsgItem(item, index) {
  if (!item || typeof item !== 'object') return null;
  const role = typeof item.role === 'string' && item.role ? item.role : 'assistant';
  const rawText = typeof item.text === 'string'
    ? item.text
    : (typeof item.content === 'string' ? item.content : (item.text != null ? JSON.stringify(item.text, null, 2) : ''));
  if (!rawText && !item.toolCallId && typeof item.isError !== 'boolean') return null;
  const out = {
    id: item.id != null ? String(item.id) : `ext-${index}`,
    role,
    text: truncateText(rawText)
  };
  if (item.name) out.name = String(item.name);
  if (item.toolCallId) out.toolCallId = String(item.toolCallId);
  if (typeof item.isError === 'boolean') out.isError = item.isError;
  if (item.time != null) out.time = item.time;
  return out;
}

function readTailUtf8(filePath, maxBytes = MAX_TEXT_TAIL_BYTES) {
  const st = statSync(filePath);
  if (!st.isFile() || st.size === 0) return { text: '', mtimeMs: st.mtimeMs };
  if (st.size <= maxBytes) {
    return { text: readFileSync(filePath, 'utf8'), mtimeMs: st.mtimeMs };
  }
  const fd = openSync(filePath, 'r');
  try {
    const buf = Buffer.allocUnsafe(maxBytes);
    const bytesRead = readSync(fd, buf, 0, maxBytes, st.size - maxBytes);
    return { text: buf.subarray(0, bytesRead).toString('utf8'), mtimeMs: st.mtimeMs };
  } finally {
    closeSync(fd);
  }
}

export function readExternalMessages(raw, ctx = {}) {
  if (!raw || typeof raw !== 'object') return [];
  if (Array.isArray(raw.messages)) {
    return raw.messages
      .slice(-80)
      .map((m, i) => normalizeExternalMsgItem(m, i))
      .filter(Boolean);
  }
  if (typeof raw.messagesFile !== 'string' || !raw.messagesFile.trim()) return [];
  const filePath = resolve(expandHome(raw.messagesFile.trim(), ctx.home));
  if (!existsSync(filePath)) return [];
  const format = raw.messagesFormat || 'potsdeck-jsonl';
  try {
    if (format === 'pi-jsonl') {
      const parsed = parsePiSessionFile(filePath, ctx);
      return parsed?.messages || [];
    }
    if (format === 'text') {
      const { text, mtimeMs } = readTailUtf8(filePath);
      if (!text.trim()) return [];
      return [{ id: 'log-0', role: 'assistant', text: truncateText(text), time: mtimeMs }];
    }
    // Default: potsdeck-jsonl
    const content = readFileSync(filePath, 'utf8');
    const items = [];
    for (const line of content.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const obj = JSON.parse(trimmed);
        if (obj && typeof obj === 'object') items.push(obj);
      } catch {}
    }
    return items
      .slice(-80)
      .map((m, i) => normalizeExternalMsgItem(m, i))
      .filter(Boolean);
  } catch {
    return [];
  }
}

export function createExternalDirProvider({ dirs = [] } = {}) {
  return {
    name: 'external-dir',
    async discover(ctx = {}) {
      const agents = [];
      for (const rawDir of dirs) {
        if (!rawDir) continue;
        const dir = resolve(expandHome(rawDir, ctx.home));
        let entries;
        try {
          entries = readdirSync(dir);
        } catch {
          continue;
        }
        for (const name of entries) {
          if (name.startsWith('.') || !name.endsWith('.json')) continue;
          const filePath = join(dir, name);
          let raw;
          try {
            const st = statSync(filePath);
            if (!st.isFile() || st.size > MAX_MANIFEST_BYTES) continue;
            raw = JSON.parse(readFileSync(filePath, 'utf8'));
          } catch {
            continue;
          }
          if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string' || !raw.id.trim()) continue;

          const id = raw.id.trim();
          const kind = typeof raw.kind === 'string' && raw.kind.trim() ? raw.kind.trim() : 'custom';
          let parsedPi = null;
          if (raw.messagesFormat === 'pi-jsonl' && typeof raw.messagesFile === 'string' && raw.messagesFile.trim()) {
            const piPath = resolve(expandHome(raw.messagesFile.trim(), ctx.home));
            parsedPi = parsePiSessionFile(piPath, ctx);
          }

          let state = normalizeState(raw.state);
          const pid = typeof raw.pid === 'number' && Number.isInteger(raw.pid) && raw.pid > 0 ? raw.pid : null;
          if (pid != null && !isPidAlive(pid) && (state === 0 || state === 2 || state === 5)) {
            state = raw.endedAt ? 1 : 4;
          }

          const model = raw.model || parsedPi?.model || null;
          const usage = raw.usage || parsedPi?.usage || undefined;
          const rawCtx = raw.context || parsedPi?.context || null;
          const context = computeContext(
            rawCtx?.used ?? usage?.latest ?? 0,
            rawCtx?.window ?? null,
            rawCtx?.compactAt ?? null,
            model,
            ctx.lookupContextWindow
          );

          const manifestSnapshot = raw;
          agents.push({
            id,
            conversationId: raw.conversationId ? String(raw.conversationId) : `${kind}:${id}`,
            kind,
            source: 'external-manifest',
            controllable: false,
            title: raw.title || id,
            parent: raw.parent || 'Main',
            ...(pid != null ? { pid } : {}),
            pwd: raw.pwd || parsedPi?.pwd || null,
            model,
            state,
            startedAt: raw.startedAt ?? parsedPi?.startedAt ?? undefined,
            since: raw.since ?? (state === 0 ? raw.startedAt ?? parsedPi?.startedAt : undefined),
            endedAt: raw.endedAt ?? undefined,
            stoppedAt: raw.stoppedAt ?? undefined,
            failed: raw.failed ?? undefined,
            activity: raw.activity ?? undefined,
            usage,
            context,
            getMessages: () => readExternalMessages(manifestSnapshot, ctx)
          });
        }
      }
      return agents;
    }
  };
}

export async function loadCustomProviders(paths = [], ctx = {}) {
  const loaded = [];
  for (const p of paths) {
    if (!p) continue;
    const abs = resolve(expandHome(String(p), ctx.home));
    try {
      const mod = await import(pathToFileURL(abs).href);
      const candidate = mod.default ?? mod.provider ?? mod.createProvider;
      const instance = typeof candidate === 'function' ? await candidate(ctx) : candidate;
      if (instance && typeof instance.discover === 'function') {
        loaded.push({
          name: instance.name || abs,
          discover: instance.discover.bind(instance)
        });
      } else {
        console.error(`[PotsDeck] Custom provider ignored (missing discover): ${abs}`);
      }
    } catch (err) {
      console.error(`[PotsDeck] Failed to load custom provider ${abs}: ${err?.message || err}`);
    }
  }
  return loaded;
}

export function withTimeout(promise, ms, fallback) {
  let timer;
  const guard = new Promise(resolve => {
    timer = setTimeout(() => resolve(fallback), ms);
  });
  return Promise.race([
    Promise.resolve(promise).catch(() => fallback),
    guard
  ]).finally(() => clearTimeout(timer));
}

const inFlightByProvider = new WeakMap();

export async function collectProviderAgents(providers = [], ctx = {}, reservedIds = new Set(), { timeoutMs = 1500 } = {}) {
  const validProviders = (providers || []).filter(p => p && typeof p.discover === 'function');
  const getOrStart = provider => {
    if (inFlightByProvider.has(provider)) return inFlightByProvider.get(provider);
    const task = Promise.resolve()
      .then(() => provider.discover(ctx))
      .catch(() => [])
      .finally(() => {
        if (inFlightByProvider.get(provider) === task) {
          inFlightByProvider.delete(provider);
        }
      });
    inFlightByProvider.set(provider, task);
    return task;
  };

  const batches = await Promise.all(
    validProviders.map(provider => withTimeout(getOrStart(provider), timeoutMs, []))
  );

  const usedIds = new Set(reservedIds);
  const result = [];
  for (let pi = 0; pi < validProviders.length; pi++) {
    const provider = validProviders[pi];
    const items = batches[pi];
    if (!Array.isArray(items)) continue;
    for (const raw of items) {
      if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string' || !raw.id.trim()) continue;
      const kind = typeof raw.kind === 'string' && raw.kind.trim() ? raw.kind.trim() : 'custom';
      let id = raw.id.trim();
      if (usedIds.has(id)) {
        const prefixed = `${kind}-${id}`;
        if (!usedIds.has(prefixed)) {
          id = prefixed;
        } else {
          let n = 2;
          while (usedIds.has(`${prefixed}-${n}`)) n += 1;
          id = `${prefixed}-${n}`;
        }
      }
      usedIds.add(id);

      const getMessages = typeof raw.getMessages === 'function'
        ? raw.getMessages
        : (Array.isArray(raw.messages) ? () => raw.messages : () => []);

      const { messages: _dropMsgs, getMessages: _dropGet, _getMessages: _dropInternal, ...rest } = raw;
      const model = rest.model || null;
      const usage = rest.usage || undefined;
      const context = computeContext(
        rest.context?.used ?? usage?.latest ?? 0,
        rest.context?.window ?? null,
        rest.context?.compactAt ?? null,
        model,
        ctx.lookupContextWindow
      );

      result.push({
        ...rest,
        id,
        kind,
        source: rest.source || `provider:${provider.name || kind}`,
        conversationId: rest.conversationId ? String(rest.conversationId) : `${kind}:${id}`,
        title: rest.title || id,
        parent: rest.parent || 'Main',
        state: normalizeState(rest.state),
        model,
        usage,
        context,
        controllable: false,
        _getMessages: getMessages
      });
    }
  }
  return result;
}
