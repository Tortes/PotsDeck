import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { computeOutputRate, encodePiCwd, parsePiSessionFile } from './providers/shared.mjs';
import {
  createPiProvider,
  isPathUnderDir,
  isPiProcess,
  parseDarwinPsEnv,
  parsePiArgs,
  parseProcEnviron,
  resolveAgentSessionsDir
} from './providers/pi.mjs';
import {
  collectProviderAgents,
  createExternalDirProvider,
  loadCustomProviders,
  withTimeout
} from './providers/registry.mjs';

function makeTmp(t, prefix = 'potsdeck-prov-') {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function writeJsonl(file, items) {
  writeFileSync(file, items.map(x => JSON.stringify(x)).join('\n') + '\n', 'utf8');
}

test('parsePiSessionFile resolves v3 tree active branch, usage, pwd, toolCallId/isError, and pending calls', t => {
  const dir = makeTmp(t);
  const file = join(dir, 'session.jsonl');
  const t0 = '2026-12-28T10:00:00.000Z';
  const t1 = '2026-12-28T10:00:05.000Z';
  const t2 = '2026-12-28T10:00:10.000Z';
  const t3 = '2026-12-28T10:00:15.000Z';
  const t4 = '2026-12-28T10:00:20.000Z';
  const t5 = '2026-12-28T10:00:25.000Z';

  writeJsonl(file, [
    { type: 'session', version: 3, id: 'sess-1234', timestamp: t0, cwd: '/work/app' },
    { type: 'session_info', id: 'info1', parentId: null, timestamp: t0, name: 'Refactor auth' },
    { type: 'model_change', id: 'mc1', parentId: 'info1', timestamp: t0, provider: 'anthropic', modelId: 'claude-sonnet-4-5' },
    { type: 'message', id: 'u1', parentId: 'mc1', timestamp: t0, message: { role: 'user', content: 'Fix login redirect' } },
    // Abandoned side branch (should NOT appear in active messages or usage)
    { type: 'message', id: 'dead1', parentId: 'u1', timestamp: t1, message: { role: 'assistant', model: 'claude-sonnet-4-5', content: [{ type: 'text', text: 'ABANDONED_BRANCH_TEXT' }], usage: { input: 9999, output: 1111, totalTokens: 11110, cost: { total: 9.99 } } } },
    // Active branch from u1
    { type: 'usage', id: 'cw1', parentId: 'u1', timestamp: t1, kind: 'cache_warm', usage: { input: 0, output: 0, cacheRead: 1000, cacheWrite: 0, totalTokens: 1000, cost: { total: 0.01 } } },
    { type: 'compaction', id: 'cp1', parentId: 'cw1', timestamp: t2, summary: 'old', firstKeptEntryId: 'u1', tokensBefore: 5000, usage: { input: 200, output: 50, cacheRead: 0, cacheWrite: 0, totalTokens: 250, cost: { total: 0.02 } } },
    {
      type: 'message',
      id: 'a1',
      parentId: 'cp1',
      timestamp: t3,
      message: {
        role: 'assistant',
        model: 'claude-sonnet-4-5',
        stopReason: 'toolUse',
        content: [
          { type: 'text', text: 'Running checks' },
          { type: 'toolCall', id: 'tc-1', name: 'bash', arguments: { command: 'cd /work/app/api && npm test' } },
          { type: 'toolCall', id: 'tc-2', name: 'bash', arguments: { command: 'echo pending' } }
        ],
        usage: { input: 400, output: 100, cacheRead: 500, cacheWrite: 0, totalTokens: 1000, cost: { total: 0.03 } }
      }
    },
    {
      type: 'message',
      id: 'r1',
      parentId: 'a1',
      timestamp: t4,
      message: {
        role: 'toolResult',
        toolCallId: 'tc-1',
        toolName: 'bash',
        isError: true,
        content: [{ type: 'text', text: 'FAIL auth.test.js' }]
      }
    }
  ]);

  const parsed = parsePiSessionFile(file, {
    home: '/home/demo',
    defaultWorkspace: '/work/fallback',
    lookupContextWindow: () => 200000
  });

  assert.equal(parsed.sessionId, 'sess-1234');
  assert.equal(parsed.sessionName, 'Refactor auth');
  assert.equal(parsed.model, 'claude-sonnet-4-5');
  assert.equal(parsed.pwd, '/work/app/api');
  assert.equal(parsed.hasPendingToolCall, true); // tc-2 still unmatched
  assert.equal(parsed.usage.total, 2250); // 1000 + 250 + 1000 (dead branch excluded)
  assert.equal(parsed.usage.latest, 1000);
  assert.equal(Math.round(parsed.usage.cost * 100), 6);
  assert.equal(parsed.context.used, 1000);
  assert.equal(parsed.context.window, 200000);
  assert.equal(parsed.context.pct, 0.5);
  assert.ok(!parsed.messages.some(m => m.text.includes('ABANDONED_BRANCH_TEXT')));
  const tc1 = parsed.messages.find(m => m.role === 'toolCall' && m.toolCallId === 'tc-1');
  const r1 = parsed.messages.find(m => m.role === 'toolResult' && m.toolCallId === 'tc-1');
  assert.ok(tc1 && r1);
  assert.equal(r1.isError, true);
  assert.equal(r1.text, 'FAIL auth.test.js');

  // Append final result + stop assistant reply; cache should invalidate on mtime/size change
  writeJsonl(file, [
    { type: 'session', version: 3, id: 'sess-1234', timestamp: t0, cwd: '/work/app' },
    { type: 'message', id: 'u1', parentId: null, timestamp: t0, message: { role: 'user', content: 'Fix login redirect' } },
    { type: 'message', id: 'a1', parentId: 'u1', timestamp: t3, message: { role: 'assistant', model: 'claude-sonnet-4-5', stopReason: 'toolUse', content: [{ type: 'toolCall', id: 'tc-1', name: 'bash', arguments: { command: 'npm test' } }] } },
    { type: 'message', id: 'r1', parentId: 'a1', timestamp: t4, message: { role: 'toolResult', toolCallId: 'tc-1', toolName: 'bash', isError: false, content: [{ type: 'text', text: 'ok' }] } },
    { type: 'message', id: 'a2', parentId: 'r1', timestamp: t5, message: { role: 'assistant', model: 'claude-sonnet-4-5', stopReason: 'stop', content: [{ type: 'text', text: 'All green' }] } }
  ]);
  const updated = parsePiSessionFile(file, { home: '/home/demo', lookupContextWindow: () => 200000 });
  assert.equal(updated.hasPendingToolCall, false);
  assert.equal(updated.lastStopReason, 'stop');
});

test('isPiProcess and parsePiArgs distinguish pi processes from unrelated processes', () => {
  assert.equal(isPiProcess('pi --model gpt-5 -n "Auth fix"'), true);
  assert.equal(isPiProcess('/usr/local/bin/pi-coding-agent --session /tmp/s.jsonl'), true);
  assert.equal(isPiProcess('node /home/u/.nvm/versions/node/v22/lib/node_modules/@earendil-works/pi-coding-agent/dist/cli.js --print "hi"'), true);
  assert.equal(isPiProcess('node /app/bin/pi.mjs --mode json'), true);
  assert.equal(isPiProcess('node monitor.mjs --bot ada --control'), false);
  assert.equal(isPiProcess('node /repo/pi-durable-bot/dist/cli.js'), false);
  assert.equal(isPiProcess('pots chat --bot ada -m "hello"'), false);
  assert.equal(isPiProcess('bash -c "pi --help"'), false);
  assert.equal(isPiProcess('grep pi-coding-agent /tmp/log'), false);

  const flags = parsePiArgs(['pi', '--session-id=abc-1', '-n', 'Build UI', '--model', 'claude-sonnet-4-5', '-p', 'ship it']);
  assert.equal(flags.sessionId, 'abc-1');
  assert.equal(flags.name, 'Build UI');
  assert.equal(flags.model, 'claude-sonnet-4-5');
  assert.equal(flags.printMode, true);
  assert.equal(flags.prompt, 'ship it');
});

test('createPiProvider avoids session collision, tracks parent-child pi PIDs, running/idle states, and exited retention', async t => {
  const home = makeTmp(t);
  const sessionsDir = join(home, '.pi', 'agent', 'sessions');
  const cwd = '/work/repo';
  const cwdDir = join(sessionsDir, encodePiCwd(cwd));
  mkdirSync(cwdDir, { recursive: true });

  const oldTs = Date.now() - 60_000;
  const s1 = join(cwdDir, '2026-12-28_sess1.jsonl');
  const s2 = join(cwdDir, '2026-12-28_sess2.jsonl');

  writeJsonl(s1, [
    { type: 'session', version: 3, id: 'sess1', timestamp: oldTs, cwd },
    { type: 'message', id: 'u1', parentId: null, timestamp: oldTs, message: { role: 'user', content: 'Task one' } },
    { type: 'message', id: 'a1', parentId: 'u1', timestamp: oldTs, message: { role: 'assistant', model: 'gpt-5', stopReason: 'stop', content: [{ type: 'text', text: 'Idle now' }] } }
  ]);
  writeJsonl(s2, [
    { type: 'session', version: 3, id: 'sess2', timestamp: oldTs, cwd },
    { type: 'message', id: 'u1', parentId: null, timestamp: oldTs, message: { role: 'user', content: 'Task two' } },
    { type: 'message', id: 'a1', parentId: 'u1', timestamp: oldTs, message: { role: 'assistant', model: 'gpt-5', stopReason: 'toolUse', content: [{ type: 'toolCall', id: 'c1', name: 'bash', arguments: { command: 'npm test' } }] } }
  ]);
  // Force s2 newer than s1 and both older than 12s recency window
  utimesSync(s1, new Date(oldTs - 5000), new Date(oldTs - 5000));
  utimesSync(s2, new Date(oldTs), new Date(oldTs));

  let procs = [
    { pid: 1001, ppid: 1, args: 'pi --session-id sess1' },
    { pid: 1002, ppid: 1001, args: 'pi' }
  ];
  const nowMs = Date.now();
  const provider = createPiProvider({
    sessionsDir,
    scanProcesses: async () => procs,
    readCwds: async () => new Map([[1001, cwd], [1002, cwd]]),
    readOpenSessions: async () => new Map(),
    now: () => nowMs
  });

  const ctx = { home, defaultWorkspace: '/default', lookupContextWindow: () => 200000 };
  const first = await provider.discover(ctx);
  assert.equal(first.length, 2);
  const p1 = first.find(a => a.id === 'pi-1001');
  const p2 = first.find(a => a.id === 'pi-1002');
  assert.equal(p1.parent, 'Main');
  assert.equal(p2.parent, 'pi-1001');
  assert.equal(p1.state, 5); // Idle (completed, mtime old)
  assert.equal(p2.state, 0); // Running (pending toolCall)
  assert.equal(p1.controllable, false);
  assert.equal(p2.controllable, false);
  assert.notEqual(p1.conversationId, p2.conversationId);

  // Simulate pi-1002 exiting
  procs = [{ pid: 1001, ppid: 1, args: 'pi --session-id sess1' }];
  const second = await provider.discover(ctx);
  const ex = second.find(a => a.id === 'pi-1002');
  assert.ok(ex);
  assert.equal(ex.state, 1); // Done
  assert.ok(ex.endedAt);
  assert.equal(ex.controllable, false);
});

test('createExternalDirProvider handles potsdeck-jsonl, pi-jsonl, text, dead PID downgrade, malformed JSON, and forces controllable false', async t => {
  const dir = makeTmp(t);
  const jsonlLog = join(dir, 'codex.jsonl');
  const textLog = join(dir, 'dsh.log');
  const piLog = join(dir, 'pi-ext.jsonl');

  writeJsonl(jsonlLog, [
    { id: 'm1', role: 'user', text: 'Run build' },
    { id: 'm2', role: 'toolCall', toolCallId: 'x1', name: 'bash', text: '{"command":"make"}' },
    { id: 'm3', role: 'toolResult', toolCallId: 'x1', name: 'bash', text: 'ok', isError: false }
  ]);
  writeFileSync(textLog, 'line1\nline2\nfinal output\n', 'utf8');
  writeJsonl(piLog, [
    { type: 'session', version: 3, id: 'ext-pi-1', timestamp: '2026-12-28T10:00:00.000Z', cwd: '/repo/ext' },
    { type: 'message', id: 'u1', parentId: null, timestamp: '2026-12-28T10:00:01.000Z', message: { role: 'user', content: 'Hello from pi-jsonl' } },
    { type: 'message', id: 'a1', parentId: 'u1', timestamp: '2026-12-28T10:00:02.000Z', message: { role: 'assistant', model: 'gpt-5', stopReason: 'stop', content: [{ type: 'text', text: 'Hi!' }], usage: { input: 100, output: 20, totalTokens: 120 } } }
  ]);

  // Malformed file & dotfile should be ignored
  writeFileSync(join(dir, 'broken.json'), '{not json', 'utf8');
  writeFileSync(join(dir, '.hidden.json'), JSON.stringify({ id: 'hidden' }), 'utf8');

  writeFileSync(join(dir, 'codex.json'), JSON.stringify({
    id: 'codex-1',
    kind: 'codex',
    title: 'Codex worker',
    state: 'running',
    pid: 999999, // Dead PID -> should downgrade to stopped (4)
    controllable: true, // Must be ignored
    messagesFile: jsonlLog,
    messagesFormat: 'potsdeck-jsonl'
  }), 'utf8');

  writeFileSync(join(dir, 'dsh.json'), JSON.stringify({
    id: 'dsh-1',
    kind: 'dsh',
    state: 'running',
    pid: process.pid, // Alive PID
    messagesFile: textLog,
    messagesFormat: 'text'
  }), 'utf8');

  writeFileSync(join(dir, 'pi-ext.json'), JSON.stringify({
    id: 'pi-ext-1',
    kind: 'pi',
    state: 'done',
    messagesFile: piLog,
    messagesFormat: 'pi-jsonl'
  }), 'utf8');

  const provider = createExternalDirProvider({ dirs: [dir] });
  const agents = await provider.discover({ home: dir, lookupContextWindow: () => 200000 });
  assert.equal(agents.length, 3);

  const codex = agents.find(a => a.id === 'codex-1');
  assert.equal(codex.state, 4); // Downgraded from running because dead PID & no endedAt
  assert.equal(codex.controllable, false);
  assert.equal(codex.getMessages().length, 3);

  const dsh = agents.find(a => a.id === 'dsh-1');
  assert.equal(dsh.state, 0);
  assert.match(dsh.getMessages()[0].text, /final output/);

  const piExt = agents.find(a => a.id === 'pi-ext-1');
  assert.equal(piExt.pwd, '/repo/ext');
  assert.equal(piExt.model, 'gpt-5');
  assert.equal(piExt.usage.total, 120);
  assert.equal(piExt.context.window, 200000);
  assert.equal(piExt.getMessages().length, 2);
});

test('loadCustomProviders and collectProviderAgents isolate errors and guard ID collisions', async t => {
  const dir = makeTmp(t);
  const pluginFile = join(dir, 'custom.mjs');
  writeFileSync(pluginFile, `
    export default function createCustom() {
      return {
        name: 'custom-demo',
        async discover() {
          return [
            { id: 'Main', kind: 'dsh', state: 'running', controllable: true, title: 'Collides with Main', messages: [{ id: '1', role: 'assistant', text: 'hi' }] },
            { id: 'c1', kind: 'codex', state: 'idle', controllable: true, title: 'Collides with c1' }
          ];
        }
      };
    }
  `, 'utf8');

  const loaded = await loadCustomProviders([pluginFile], { home: dir });
  assert.equal(loaded.length, 1);

  const throwingProvider = {
    name: 'broken',
    async discover() { throw new Error('boom'); }
  };

  const agents = await collectProviderAgents(
    [throwingProvider, ...loaded],
    { home: dir, lookupContextWindow: () => null },
    new Set(['Main', 'c1'])
  );
  assert.equal(agents.length, 2);
  assert.equal(agents[0].id, 'dsh-Main');
  assert.equal(agents[0].controllable, false);
  assert.equal(agents[0]._getMessages()[0].text, 'hi');
  assert.equal(agents[1].id, 'codex-c1');
  assert.equal(agents[1].controllable, false);
});

test('pi provider reserves explicit --session bindings before fuzzy --session-dir in any scan order', async t => {
  const dir = makeTmp(t);
  const oldFile = join(dir, 'old.jsonl');
  const ts = '2026-12-28T10:00:00.000Z';
  writeJsonl(oldFile, [
    { type: 'session', version: 3, id: 'old', timestamp: ts, cwd: dir },
    { type: 'message', id: 'u1', parentId: null, timestamp: ts, message: { role: 'user', content: 'Old session' } }
  ]);

  for (const order of [
    [
      { pid: 101, ppid: 1, args: `pi --session-dir ${dir}` },
      { pid: 102, ppid: 1, args: `pi --session ${oldFile}` }
    ],
    [
      { pid: 102, ppid: 1, args: `pi --session ${oldFile}` },
      { pid: 101, ppid: 1, args: `pi --session-dir ${dir}` }
    ]
  ]) {
    const provider = createPiProvider({
      sessionsDir: dir,
      scanProcesses: async () => order,
      readCwds: async () => new Map([[101, dir], [102, dir]]),
      readOpenSessions: async () => new Map(),
      now: () => Date.now()
    });
    const agents = await provider.discover({ home: dir, lookupContextWindow: () => 200000 });
    const a101 = agents.find(a => a.id === 'pi-101');
    const a102 = agents.find(a => a.id === 'pi-102');
    assert.equal(a102.conversationId, 'pi:old');
    assert.equal(a101.conversationId, 'pi:101');
  }
});

test('pi provider retains sticky session bindings when file mtimeMs reverses', async t => {
  const home = makeTmp(t);
  const sessionsDir = join(home, '.pi', 'agent', 'sessions');
  const cwd = '/work/sticky';
  const cwdDir = join(sessionsDir, encodePiCwd(cwd));
  mkdirSync(cwdDir, { recursive: true });

  const oldTs = Date.now() - 60_000;
  const fileA = join(cwdDir, '2026-12-28_sessA.jsonl');
  const fileB = join(cwdDir, '2026-12-28_sessB.jsonl');
  writeJsonl(fileA, [
    { type: 'session', version: 3, id: 'sessA', timestamp: oldTs, cwd },
    { type: 'message', id: 'u1', parentId: null, timestamp: oldTs, message: { role: 'user', content: 'A' } }
  ]);
  writeJsonl(fileB, [
    { type: 'session', version: 3, id: 'sessB', timestamp: oldTs, cwd },
    { type: 'message', id: 'u1', parentId: null, timestamp: oldTs, message: { role: 'user', content: 'B' } }
  ]);
  utimesSync(fileA, new Date(oldTs), new Date(oldTs));
  utimesSync(fileB, new Date(oldTs - 10_000), new Date(oldTs - 10_000));

  const provider = createPiProvider({
    sessionsDir,
    scanProcesses: async () => [
      { pid: 101, ppid: 1, args: 'pi' },
      { pid: 102, ppid: 1, args: 'pi' }
    ],
    readCwds: async () => new Map([[101, cwd], [102, cwd]]),
    readOpenSessions: async () => new Map(),
    now: () => Date.now()
  });

  const ctx = { home, lookupContextWindow: () => 200000 };
  const first = await provider.discover(ctx);
  const cid101 = first.find(a => a.id === 'pi-101').conversationId;
  const cid102 = first.find(a => a.id === 'pi-102').conversationId;
  assert.notEqual(cid101, cid102);

  // Reverse mtimes so fileB is now newer than fileA
  utimesSync(fileA, new Date(oldTs - 15_000), new Date(oldTs - 15_000));
  utimesSync(fileB, new Date(oldTs + 5_000), new Date(oldTs + 5_000));

  const second = await provider.discover(ctx);
  assert.equal(second.find(a => a.id === 'pi-101').conversationId, cid101);
  assert.equal(second.find(a => a.id === 'pi-102').conversationId, cid102);
});

test('pi provider preserves live processes on scan failure and purges stale exited entries on recovery', async t => {
  const home = makeTmp(t);
  let mode = 'live';
  const provider = createPiProvider({
    sessionsDir: join(home, '.pi', 'agent', 'sessions'),
    scanProcesses: async () => {
      if (mode === 'throw') throw new Error('ps timeout');
      if (mode === 'null') return null;
      if (mode === 'empty') return [];
      return [{ pid: 101, ppid: 1, args: 'pi --no-session' }];
    },
    readCwds: async () => new Map([[101, home]]),
    readOpenSessions: async () => new Map(),
    now: () => Date.now()
  });

  const ctx = { home, lookupContextWindow: () => 200000 };
  // Tick 1: live
  let list = await provider.discover(ctx);
  assert.equal(list.length, 1);
  assert.equal(list[0].id, 'pi-101');
  assert.equal(list[0].state, 0);

  // Tick 2: scan throws -> must keep live pi-101, no exited copy
  mode = 'throw';
  list = await provider.discover(ctx);
  assert.equal(list.filter(a => a.id === 'pi-101').length, 1);
  assert.equal(list[0].state, 0);

  // Tick 3: scan returns null -> must still keep live pi-101
  mode = 'null';
  list = await provider.discover(ctx);
  assert.equal(list.filter(a => a.id === 'pi-101').length, 1);
  assert.equal(list[0].state, 0);

  // Tick 4: genuine empty scan -> transitions pi-101 to exited (done)
  mode = 'empty';
  list = await provider.discover(ctx);
  assert.equal(list.filter(a => a.id === 'pi-101').length, 1);
  assert.equal(list[0].state, 1);

  // Tick 5: pi-101 appears live again -> stale exited record must be purged
  mode = 'live';
  list = await provider.discover(ctx);
  assert.equal(list.filter(a => a.id === 'pi-101').length, 1);
  assert.equal(list[0].state, 0);
});

test('collectProviderAgents times out hung providers, deduplicates in-flight calls, and withTimeout guards getMessages', async () => {
  let hungCalls = 0;
  const hungProvider = {
    name: 'hung',
    discover() {
      hungCalls += 1;
      return new Promise(() => {});
    }
  };
  const okProvider = {
    name: 'ok',
    async discover() {
      return [{ id: 'healthy-1', kind: 'custom', state: 'running', title: 'Healthy' }];
    }
  };

  const first = await collectProviderAgents([hungProvider, okProvider], { lookupContextWindow: () => null }, new Set(), { timeoutMs: 40 });
  const second = await collectProviderAgents([hungProvider, okProvider], { lookupContextWindow: () => null }, new Set(), { timeoutMs: 40 });
  assert.equal(first.length, 1);
  assert.equal(first[0].id, 'healthy-1');
  assert.equal(second.length, 1);
  assert.equal(second[0].id, 'healthy-1');
  assert.equal(hungCalls, 1, 'hung provider discover() should not accumulate while still pending');

  const hungMsgs = await withTimeout(new Promise(() => {}), 30, []);
  assert.deepEqual(hungMsgs, []);
});

test('pi provider reads POTS_CHILD env var and preserves parent after exit', async t => {
  const home = makeTmp(t);
  let procs = [{ pid: 3001, ppid: 99, args: 'pi --no-session' }];
  const provider = createPiProvider({
    sessionsDir: join(home, '.pi', 'agent', 'sessions'),
    scanProcesses: async () => procs,
    readCwds: async () => new Map([[3001, home]]),
    readOpenSessions: async () => new Map(),
    readPotsChildren: async () => new Map([[3001, 'c1']]),
    now: () => Date.now()
  });

  const ctx = { home, lookupContextWindow: () => 200000 };
  const live = await provider.discover(ctx);
  assert.equal(live.length, 1);
  assert.equal(live[0].parent, 'c1');

  procs = [];
  const exited = await provider.discover(ctx);
  assert.equal(exited.length, 1);
  assert.equal(exited[0].state, 1);
  assert.equal(exited[0].parent, 'c1');
});

test('pi provider collapses thin wrapper/shim parent pi process without explicit session', async t => {
  const home = makeTmp(t);
  const provider = createPiProvider({
    sessionsDir: join(home, '.pi', 'agent', 'sessions'),
    scanProcesses: async () => [
      { pid: 4001, ppid: 1, args: 'pi' },
      { pid: 4002, ppid: 4001, args: 'node /usr/lib/node_modules/@earendil-works/pi-coding-agent/dist/cli.js' }
    ],
    readCwds: async () => new Map([[4001, home], [4002, home]]),
    readOpenSessions: async () => new Map(),
    readPotsChildren: async () => new Map([[4002, 'c2']]),
    now: () => Date.now()
  });

  const list = await provider.discover({ home, lookupContextWindow: () => 200000 });
  assert.equal(list.length, 1);
  assert.equal(list[0].id, 'pi-4002');
  assert.equal(list[0].parent, 'c2');
});

test('pi provider protects exited session files from fuzzy stealing and drops stale exited entry on explicit reclaim', async t => {
  const home = makeTmp(t);
  const sessionsDir = join(home, '.pi', 'agent', 'sessions');
  const cwd = '/work/reuse';
  const cwdDir = join(sessionsDir, encodePiCwd(cwd));
  mkdirSync(cwdDir, { recursive: true });
  const s1 = join(cwdDir, '2026-12-28_s1.jsonl');
  const ts = '2026-12-28T10:00:00.000Z';
  writeJsonl(s1, [
    { type: 'session', version: 3, id: 's1', timestamp: ts, cwd },
    { type: 'message', id: 'u1', parentId: null, timestamp: ts, message: { role: 'user', content: 'First run' } }
  ]);

  let procs = [{ pid: 1001, ppid: 1, args: 'pi' }];
  const provider = createPiProvider({
    sessionsDir,
    scanProcesses: async () => procs,
    readCwds: async () => new Map(procs.map(p => [p.pid, cwd])),
    readOpenSessions: async () => new Map(),
    now: () => Date.now()
  });
  const ctx = { home, lookupContextWindow: () => 200000 };

  // Tick 1: 1001 gets s1
  let list = await provider.discover(ctx);
  assert.equal(list.find(a => a.id === 'pi-1001').conversationId, 'pi:s1');

  // Tick 2: 1001 exits, new 2002 starts without explicit flags -> must NOT fuzzy-steal s1
  procs = [{ pid: 2002, ppid: 1, args: 'pi' }];
  list = await provider.discover(ctx);
  assert.equal(list.find(a => a.id === 'pi-1001').conversationId, 'pi:s1');
  assert.equal(list.find(a => a.id === 'pi-1001').state, 1);
  assert.equal(list.find(a => a.id === 'pi-2002').conversationId, 'pi:2002');

  // Tick 3: 2003 explicitly attaches to s1 -> stale exited 1001 must be removed
  procs = [{ pid: 2003, ppid: 1, args: `pi --session ${s1}` }];
  list = await provider.discover(ctx);
  assert.equal(list.filter(a => a.conversationId === 'pi:s1').length, 1);
  assert.equal(list.find(a => a.conversationId === 'pi:s1').id, 'pi-2003');
  assert.equal(list.find(a => a.id === 'pi-1001'), undefined);
});

test('parseProcEnviron, parseDarwinPsEnv, resolveAgentSessionsDir, and isPathUnderDir handle edge cases', () => {
  const buf = Buffer.from('HOME=/home/demo\0POTS_CHILD=c7\0PI_CODING_AGENT_DIR=/opt/my pi agent\0OTHER=1\0', 'utf8');
  assert.deepEqual(parseProcEnviron(buf), {
    potsChild: 'c7',
    agentDir: '/opt/my pi agent'
  });
  assert.deepEqual(parseProcEnviron('FOO=bar\0PI_CODING_AGENT_DIR=   \0'), {});
  assert.deepEqual(parseProcEnviron('MY_POTS_CHILD=x\0MY_PI_CODING_AGENT_DIR=/wrong\0'), {});

  assert.deepEqual(
    parseDarwinPsEnv('  4210 node cli.js POTS_CHILD=c9 PI_CODING_AGENT_DIR=/Users/a/My Agent Dir HOME=/Users/a'),
    { pid: 4210, potsChild: 'c9', agentDir: '/Users/a/My Agent Dir' }
  );
  assert.deepEqual(
    parseDarwinPsEnv('99 node cli.js PI_CODING_AGENT_DIR=/opt/agent-end'),
    { pid: 99, agentDir: '/opt/agent-end' }
  );
  assert.deepEqual(
    parseDarwinPsEnv('100 node cli.js PI_CODING_AGENT_DIR= HOME=/Users/a'),
    { pid: 100 }
  );

  assert.equal(resolveAgentSessionsDir('~/custom-pi', '/home/demo'), '/home/demo/custom-pi/sessions');
  assert.equal(resolveAgentSessionsDir('   ', '/home/demo'), null);

  assert.equal(isPathUnderDir('/a/sessions/cwd/f.jsonl', '/a/sessions'), true);
  assert.equal(isPathUnderDir('/a/sessions', '/a/sessions'), true);
  assert.equal(isPathUnderDir('/a/sessions2/f.jsonl', '/a/sessions'), false);
});

test('pi provider derives default sessions dir from env.PI_CODING_AGENT_DIR with ~/ expansion', async t => {
  const home = makeTmp(t);
  const cwd = '/work/env-default';
  const envSessionsDir = join(home, 'alt-pi', 'sessions');
  const cwdDir = join(envSessionsDir, encodePiCwd(cwd));
  mkdirSync(cwdDir, { recursive: true });

  const ts = '2026-12-29T10:00:00.000Z';
  writeJsonl(join(cwdDir, '2026-12-29_env1.jsonl'), [
    { type: 'session', version: 3, id: 'env1', timestamp: ts, cwd },
    { type: 'message', id: 'u1', parentId: null, timestamp: ts, message: { role: 'user', content: 'From env dir' } }
  ]);

  const provider = createPiProvider({
    env: { PI_CODING_AGENT_DIR: '~/alt-pi' },
    scanProcesses: async () => [{ pid: 5000, ppid: 1, args: 'pi' }],
    readCwds: async () => new Map([[5000, cwd]]),
    readOpenSessions: async () => new Map(),
    readProcEnvs: async () => new Map(),
    now: () => Date.now()
  });

  const list = await provider.discover({ home, lookupContextWindow: () => 200000 });
  assert.equal(list.length, 1);
  assert.equal(list[0].conversationId, 'pi:env1');
  assert.equal(list[0].title, 'From env dir');
});

test('pi provider resolves concurrent pi processes in same cwd with different per-PID PI_CODING_AGENT_DIR values', async t => {
  const home = makeTmp(t);
  const cwd = '/work/shared-repo';
  const dirA = join(home, 'agent-a');
  const dirB = join(home, 'agent-b');
  const dirDefault = join(home, '.pi', 'agent');
  const ts = '2026-12-29T10:00:00.000Z';

  for (const [root, sid, text] of [
    [dirA, 'sess-a', 'Agent A task'],
    [dirB, 'sess-b', 'Agent B task'],
    [dirDefault, 'sess-def', 'Default task']
  ]) {
    const folder = join(root, 'sessions', encodePiCwd(cwd));
    mkdirSync(folder, { recursive: true });
    writeJsonl(join(folder, `2026-12-29_${sid}.jsonl`), [
      { type: 'session', version: 3, id: sid, timestamp: ts, cwd },
      { type: 'message', id: 'u1', parentId: null, timestamp: ts, message: { role: 'user', content: text } }
    ]);
  }

  const provider = createPiProvider({
    env: {},
    scanProcesses: async () => [
      { pid: 5001, ppid: 1, args: 'pi' },
      { pid: 5002, ppid: 1, args: 'pi' },
      { pid: 5003, ppid: 1, args: 'pi' }
    ],
    readCwds: async () => new Map([[5001, cwd], [5002, cwd], [5003, cwd]]),
    readOpenSessions: async () => new Map(),
    readProcEnvs: async () => new Map([
      [5001, { agentDir: dirA, potsChild: 'c1' }],
      [5002, { agentDir: dirB }]
    ]),
    now: () => Date.now()
  });

  const list = await provider.discover({ home, lookupContextWindow: () => 200000 });
  assert.equal(list.length, 3);
  const a1 = list.find(a => a.id === 'pi-5001');
  const a2 = list.find(a => a.id === 'pi-5002');
  const a3 = list.find(a => a.id === 'pi-5003');
  assert.equal(a1.conversationId, 'pi:sess-a');
  assert.equal(a1.parent, 'c1');
  assert.equal(a2.conversationId, 'pi:sess-b');
  assert.equal(a2.parent, 'Main');
  assert.equal(a3.conversationId, 'pi:sess-def');
});

test('pi provider isolates empty custom per-PID PI_CODING_AGENT_DIR from default ~/.pi/agent/sessions', async t => {
  const home = makeTmp(t);
  const cwd = '/work/isolated';
  const emptyAgentDir = join(home, 'empty-agent');
  const defFolder = join(home, '.pi', 'agent', 'sessions', encodePiCwd(cwd));
  mkdirSync(defFolder, { recursive: true });
  mkdirSync(join(emptyAgentDir, 'sessions'), { recursive: true });

  const ts = '2026-12-29T10:00:00.000Z';
  writeJsonl(join(defFolder, '2026-12-29_old-def.jsonl'), [
    { type: 'session', version: 3, id: 'old-def', timestamp: ts, cwd },
    { type: 'message', id: 'u1', parentId: null, timestamp: ts, message: { role: 'user', content: 'Unrelated default' } }
  ]);

  const provider = createPiProvider({
    env: {},
    scanProcesses: async () => [{ pid: 6001, ppid: 1, args: 'pi' }],
    readCwds: async () => new Map([[6001, cwd]]),
    readOpenSessions: async () => new Map(),
    readAgentDirs: async () => new Map([[6001, emptyAgentDir]]),
    now: () => Date.now()
  });

  const list = await provider.discover({ home, lookupContextWindow: () => 200000 });
  assert.equal(list.length, 1);
  assert.equal(list[0].id, 'pi-6001');
  assert.equal(list[0].conversationId, 'pi:6001');
});

test('pi provider merges default and per-PID dirs for readOpenSessions and --pi-recent even after exit', async t => {
  const home = makeTmp(t);
  const cwd = '/work/merged';
  const customAgentDir = join(home, 'custom-agent');
  const defaultSessionsDir = join(home, '.pi', 'agent', 'sessions');
  const customSessionsDir = join(customAgentDir, 'sessions');
  const defFolder = join(defaultSessionsDir, encodePiCwd(cwd));
  const customFolder = join(customSessionsDir, encodePiCwd(cwd));
  mkdirSync(defFolder, { recursive: true });
  mkdirSync(customFolder, { recursive: true });

  const nowMs = Date.now();
  const recentIso = new Date(nowMs - 60_000).toISOString();
  const defRecent = join(defFolder, '2026-12-29_def-rec.jsonl');
  const customRecent = join(customFolder, '2026-12-29_cus-rec.jsonl');

  writeJsonl(defRecent, [
    { type: 'session', version: 3, id: 'def-rec', timestamp: recentIso, cwd },
    { type: 'message', id: 'u1', parentId: null, timestamp: recentIso, message: { role: 'user', content: 'Default recent' } },
    { type: 'message', id: 'a1', parentId: 'u1', timestamp: recentIso, message: { role: 'assistant', stopReason: 'stop', content: [{ type: 'text', text: 'done' }] } }
  ]);
  writeJsonl(customRecent, [
    { type: 'session', version: 3, id: 'cus-rec', timestamp: recentIso, cwd },
    { type: 'message', id: 'u1', parentId: null, timestamp: recentIso, message: { role: 'user', content: 'Custom recent' } },
    { type: 'message', id: 'a1', parentId: 'u1', timestamp: recentIso, message: { role: 'assistant', stopReason: 'stop', content: [{ type: 'text', text: 'done' }] } }
  ]);

  let lastOpenDirs = [];
  let procs = [{ pid: 7001, ppid: 1, args: 'pi --no-session' }];
  const provider = createPiProvider({
    env: {},
    recentMinutes: 60,
    scanProcesses: async () => procs,
    readCwds: async () => new Map(procs.map(p => [p.pid, cwd])),
    readOpenSessions: async (_pids, dirs) => {
      lastOpenDirs = dirs;
      return new Map();
    },
    readProcEnvs: async () => new Map([[7001, { agentDir: customAgentDir }]]),
    now: () => nowMs
  });

  const ctx = { home, lookupContextWindow: () => 200000 };
  const first = await provider.discover(ctx);
  assert.ok(lastOpenDirs.includes(defaultSessionsDir));
  assert.ok(lastOpenDirs.includes(customSessionsDir));
  assert.equal(first.filter(a => a.conversationId === 'pi:session:def-rec').length, 1);
  assert.equal(first.filter(a => a.conversationId === 'pi:session:cus-rec').length, 1);

  // Even after PID 7001 exits, customSessionsDir stays in knownSessionDirs for merged --pi-recent scanning
  procs = [];
  const second = await provider.discover(ctx);
  assert.equal(second.filter(a => a.conversationId === 'pi:session:def-rec').length, 1);
  assert.equal(second.filter(a => a.conversationId === 'pi:session:cus-rec').length, 1);
});

test('computeOutputRate validates turn bounds and parsePiSessionFile computes outputRate from turn timestamps', t => {
  assert.equal(computeOutputRate(0, 1000, 3000), null);
  assert.equal(computeOutputRate(-5, 1000, 3000), null);
  assert.equal(computeOutputRate(100, 1000, 1150), null); // < 200ms
  assert.equal(computeOutputRate(100, 0, 31 * 60 * 1000), null); // > 30min
  assert.equal(computeOutputRate(100, 5000, 2000), null); // negative dt
  assert.equal(computeOutputRate(100, 1000, 3750), 36.4); // 100 / 2.75 = 36.363... -> 36.4

  const dir = makeTmp(t);
  const file = join(dir, 'rate.jsonl');
  const base = Date.parse('2026-12-29T12:00:00.000Z');
  const iso = offset => new Date(base + offset).toISOString();

  writeJsonl(file, [
    { type: 'session', version: 3, id: 'rate-1', timestamp: iso(0), cwd: '/work/rate' },
    // Turn 1: user -> assistant in 2s, 50 output tokens -> 25 tok/s (huge input/cacheRead must be ignored)
    { type: 'message', id: 'u1', parentId: null, timestamp: iso(0), message: { role: 'user', content: 'Run check' } },
    {
      type: 'message',
      id: 'a1',
      parentId: 'u1',
      timestamp: iso(2000),
      message: {
        role: 'assistant',
        model: 'local/qwen3',
        stopReason: 'toolUse',
        content: [
          { type: 'toolCall', id: 'tc1', name: 'bash', arguments: { command: 'echo 1' } },
          { type: 'toolCall', id: 'tc2', name: 'bash', arguments: { command: 'echo 2' } }
        ],
        usage: { input: 60000, output: 50, cacheRead: 30000, cacheWrite: 0, totalTokens: 90050 }
      }
    },
    // Tool execution takes 15s (excluded because turnStartAt resets on last parallel toolResult)
    { type: 'message', id: 'r1', parentId: 'a1', timestamp: iso(17000), message: { role: 'toolResult', toolCallId: 'tc1', toolName: 'bash', content: [{ type: 'text', text: '1' }] } },
    { type: 'message', id: 'r2', parentId: 'r1', timestamp: iso(18000), message: { role: 'toolResult', toolCallId: 'tc2', toolName: 'bash', content: [{ type: 'text', text: '2' }] } },
    // Turn 2: 2.5s after last toolResult, 100 output tokens -> 40 tok/s
    {
      type: 'message',
      id: 'a2',
      parentId: 'r2',
      timestamp: iso(20500),
      message: {
        role: 'assistant',
        model: 'local/qwen3',
        stopReason: 'stop',
        content: [{ type: 'text', text: 'Done' }],
        usage: { input: 80000, output: 100, cacheRead: 40000, cacheWrite: 0, totalTokens: 120100 }
      }
    },
    // Compaction anchors turnStartAt for Turn 3
    { type: 'compaction', id: 'cp1', parentId: 'a2', timestamp: iso(30000), summary: 'compacted', usage: { input: 1000, output: 200, totalTokens: 1200 } },
    // Turn 3: 4s after compaction, 120 output tokens -> 30 tok/s
    {
      type: 'message',
      id: 'a3',
      parentId: 'cp1',
      timestamp: iso(34000),
      message: {
        role: 'assistant',
        model: 'local/qwen3',
        stopReason: 'stop',
        content: [{ type: 'text', text: 'After compact' }],
        usage: { input: 5000, output: 120, cacheRead: 0, cacheWrite: 0, totalTokens: 5120 }
      }
    }
  ]);

  const parsed = parsePiSessionFile(file, { home: '/home/demo', lookupContextWindow: () => 131072 });
  assert.deepEqual(parsed.usage.rateSamples, [25, 40, 30]);
  assert.equal(parsed.usage.outputRate, 30);
});
