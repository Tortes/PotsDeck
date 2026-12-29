import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { encodePiCwd, parsePiSessionFile } from './providers/shared.mjs';
import { createPiProvider, isPiProcess, parsePiArgs } from './providers/pi.mjs';
import {
  collectProviderAgents,
  createExternalDirProvider,
  loadCustomProviders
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
