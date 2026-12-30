(function () {
  const $ = id => document.getElementById(id);
  const esc = x => String(x ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
  const fmt = x => x == null ? '—' : Number(x).toLocaleString('en-US');
  const fmtCompact = n => {
    if (n == null) return '—';
    const num = Number(n);
    if (!Number.isFinite(num)) return '—';
    if (num >= 1e6) return (num / 1e6).toFixed(2).replace(/\.?0+$/, '') + 'M';
    if (num >= 1e3) return (num / 1e3).toFixed(1).replace(/\.0$/, '') + 'k';
    return String(num);
  };
  const fmtRate = v => {
    if (v == null || !Number.isFinite(v)) return '—';
    if (v >= 100) return String(Math.round(v));
    if (v >= 10) return v.toFixed(1).replace(/\.0$/, '');
    return v.toFixed(1);
  };
  const fmtElapsed = sec => {
    const s = Math.max(0, Math.floor(sec));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const r = s % 60;
    if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
    return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
  };
  const toMs = v => {
    if (v == null || v === '') return null;
    if (typeof v === 'number') return v < 1e12 ? v * 1000 : v;
    const parsed = Date.parse(v);
    return Number.isFinite(parsed) ? parsed : null;
  };
  const storeGet = k => { try { return typeof localStorage !== 'undefined' ? localStorage[k] : undefined; } catch { return undefined; } };
  const storeSet = (k, v) => { try { if (typeof localStorage !== 'undefined') localStorage[k] = v; } catch {} };

  const app = $('app');
  const workspace = $('workspace');
  const leftRail = $('leftRail');
  const inspector = $('inspector');
  const backdrop = $('backdrop');
  const menuBtn = $('menuBtn');
  const botBadge = $('botBadge');
  const liveToggle = $('liveToggle');
  const cmdTrigger = $('cmdTrigger');
  const cmdTriggerLabel = $('cmdTriggerLabel');
  const viewSwitcher = $('viewSwitcher');
  const langBtn = $('langBtn');
  const themeBtn = $('themeBtn');
  const inspectorBtn = $('inspectorBtn');
  const searchInput = $('searchInput');
  const searchClear = $('searchClear');
  const filterChips = $('filterChips');
  const agentList = $('agentList');
  const railFooter = $('railFooter');
  const sessionHeader = $('sessionHeader');
  const feed = $('feed');
  const feedInner = $('feedInner');
  const topologyView = $('topologyView');
  const composerWrap = $('composerWrap');
  const paletteBackdrop = $('paletteBackdrop');
  const paletteInput = $('paletteInput');
  const paletteList = $('paletteList');
  const toastStack = $('toastStack');

  const STATE_KEYS = ['run', 'done', 'wait', 'fail', 'stop', 'idle'];
  const STATE_LABELS = {
    zh: ['进行中', '已完成', '等待中', '失败', '已停止', '空闲'],
    en: ['Running', 'Done', 'Waiting', 'Failed', 'Stopped', 'Idle']
  };

  const I18N = {
    zh: {
      live: 'LIVE',
      readOnlyLive: 'READ ONLY',
      paused: 'Paused',
      retrying: '重连中',
      cmdTrigger: '搜索…',
      cmdPlaceholder: '搜索…',
      cmdAgents: '会话',
      cmdActions: '命令',
      cmdNoResult: '无结果',
      viewTimeline: '时间轴',
      viewTopology: '拓扑图',
      searchPlaceholder: '筛选…',
      inspector: '遥测',
      filterAll: '全部',
      filterRun: '运行',
      filterWait: '等待',
      filterDone: '完成',
      filterFail: '失败',
      noMatches: '无匹配',
      childrenCount: n => `${n} 子任务`,
      localCount: n => `${n} 个外部`,
      mixedCount: (c, e) => `${c} 子任务 · ${e} 外部`,
      control: '接管',
      exitControl: '退出',
      interrupt: '中断',
      confirmInterrupt: '确认?',
      stop: '停止',
      confirmStop: '确认?',
      lockedPlaceholder: '接管后输入…',
      composerPlaceholder: id => `发送给 ${id}…`,
      send: '发送',
      you: '你',
      callArgs: '参数',
      output: '输出',
      liveExec: 'LIVE',
      cacheHit: '缓存',
      contextTitle: '上下文',
      compactAt: '压缩',
      throughput: '输出速率',
      tokPerSec: 'tok/s',
      tokenUsage: 'Tokens',
      input: '输入',
      outputTok: '输出',
      cacheRead: '缓存读',
      cacheWrite: '缓存写',
      lastCall: '最近调用',
      cost: '记录费用',
      sessionDetails: '会话',
      status: '状态',
      model: '模型',
      elapsed: '耗时',
      started: '开始',
      convId: 'ID',
      parent: '上级',
      source: '来源',
      potsVer: 'Pots',
      bot: 'Bot',
      expandAll: '展开全部工具',
      collapseAll: '折叠全部工具',
      copySummaryTitle: '复制摘要',
      copy: '复制',
      copiedShort: '已复制',
      copied: '已复制',
      copyFailed: '复制失败',
      openTimeline: '时间轴 →',
      emptyFeed: '无消息',
      toastControlOn: id => `已接管 ${id}`,
      toastControlOff: id => `已退出 ${id}`,
      toastSent: id => id ? `已发送至 ${id}` : '已发送',
      toastInterrupted: id => `已中断 ${id}`,
      toastStopped: id => `已停止 ${id}`,
      toastLiveOn: '实时流已开启',
      toastLiveOff: '实时流已暂停',
      toastPausedSwitch: '实时流已暂停，恢复后可切换会话',
      frozenBadge: '已冻结',
      toastErrPrefix: '请核对状态：',
      lightLabel: '浅色',
      darkLabel: '深色',
      langToggle: 'EN',
      done: 'ok',
      toolError: 'error'
    },
    en: {
      live: 'LIVE',
      readOnlyLive: 'READ ONLY',
      paused: 'Paused',
      retrying: 'Retrying',
      cmdTrigger: 'Search…',
      cmdPlaceholder: 'Search…',
      cmdAgents: 'Agents',
      cmdActions: 'Actions',
      cmdNoResult: 'No matches',
      viewTimeline: 'Timeline',
      viewTopology: 'Topology',
      searchPlaceholder: 'Filter…',
      inspector: 'Telemetry',
      filterAll: 'All',
      filterRun: 'Run',
      filterWait: 'Wait',
      filterDone: 'Done',
      filterFail: 'Fail',
      noMatches: 'No matches',
      childrenCount: n => `${n} children`,
      localCount: n => `${n} external`,
      mixedCount: (c, e) => `${c} children · ${e} ext`,
      control: 'Control',
      exitControl: 'Exit',
      interrupt: 'Interrupt',
      confirmInterrupt: 'Confirm?',
      stop: 'Stop',
      confirmStop: 'Confirm?',
      lockedPlaceholder: 'Control to message…',
      composerPlaceholder: id => `Message ${id}…`,
      send: 'Send',
      you: 'You',
      callArgs: 'Args',
      output: 'Output',
      liveExec: 'LIVE',
      cacheHit: 'cache',
      contextTitle: 'Context',
      compactAt: 'compact @',
      throughput: 'Output rate',
      tokPerSec: 'tok/s',
      tokenUsage: 'Tokens',
      input: 'Input',
      outputTok: 'Output',
      cacheRead: 'Cache read',
      cacheWrite: 'Cache write',
      lastCall: 'Last call',
      cost: 'Cost',
      sessionDetails: 'Session',
      status: 'Status',
      model: 'Model',
      elapsed: 'Elapsed',
      started: 'Started',
      convId: 'ID',
      parent: 'Parent',
      source: 'Source',
      potsVer: 'Pots',
      bot: 'Bot',
      expandAll: 'Expand all tools',
      collapseAll: 'Collapse all tools',
      copySummaryTitle: 'Copy summary',
      copy: 'Copy',
      copiedShort: 'Copied',
      copied: 'Copied',
      copyFailed: 'Copy failed',
      openTimeline: 'Timeline →',
      emptyFeed: 'No messages',
      toastControlOn: id => `Controlled ${id}`,
      toastControlOff: id => `Released ${id}`,
      toastSent: id => id ? `Sent to ${id}` : 'Sent',
      toastInterrupted: id => `Interrupted ${id}`,
      toastStopped: id => `Stopped ${id}`,
      toastLiveOn: 'Live on',
      toastLiveOff: 'Live paused',
      toastPausedSwitch: 'Live paused — resume to switch agents',
      frozenBadge: 'Frozen',
      toastErrPrefix: 'Verify status: ',
      lightLabel: 'Light',
      darkLabel: 'Dark',
      langToggle: '中文',
      done: 'ok',
      toolError: 'error'
    }
  };

  const TOOL_ICONS = {
    bash: '<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M3 4.5 6.8 8 3 11.5M8.2 11.5H13"/></svg>',
    shell: '<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M3 4.5 6.8 8 3 11.5M8.2 11.5H13"/></svg>',
    edit: '<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M11.2 2.6a1.4 1.4 0 0 1 2 2L5.6 12.2 2.5 13l.8-3.1 7.9-7.3Z"/></svg>',
    write: '<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M11.2 2.6a1.4 1.4 0 0 1 2 2L5.6 12.2 2.5 13l.8-3.1 7.9-7.3Z"/></svg>',
    grep: '<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><circle cx="7" cy="7" r="4.3"/><path d="M10.4 10.4 13.5 13.5"/></svg>',
    read: '<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 2.5h5.5L12.5 5.5V13.5H4z"/><path d="M9.5 2.5v3h3"/></svg>',
    task: '<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M3 8h10M9 4l4 4-4 4"/></svg>'
  };

  let data = null;
  let stream = null;
  let retryTimer = null;
  let lang = storeGet('lang') === 'en' ? 'en' : 'zh';
  let theme = storeGet('theme') === 'light' ? 'light' : 'dark';
  let viewMode = 'timeline';
  let liveEnabled = true;
  let connState = 'live'; // 'live' | 'retrying' | 'paused'
  let activeChild = 'Main';
  let statusFilter = 'all';
  let searchQuery = '';
  let inspectorOpen = true;
  let pendingTasks = new Set();
  let manual = false;
  let drafts = new Map();
  let confirmAction = null;
  let openToolIds = new Set();
  let sparkMap = new Map(); // id -> { lastTotal, lastAt, samples: number[] }
  let lastFeedKey = '';
  let lastFeedSignature = '';
  let hoveredTopoId = null;
  let topoParentOf = new Map();
  let paletteOpen = false;
  let paletteIndex = 0;
  let paletteItems = [];

  const tr = key => I18N[lang][key];
  const stateLabel = idx => STATE_LABELS[lang][idx] ?? '';
  const current = () => data ? (data.agents.find(a => a.id === data.selected) || data.agents[0]) : null;
  const matchesStatusFilter = a => {
    if (statusFilter === 'all') return true;
    if (statusFilter === 'run') return a.state === 0;
    if (statusFilter === 'wait') return a.state === 2;
    if (statusFilter === 'done') return a.state === 1;
    if (statusFilter === 'fail') return a.state === 3;
    return true;
  };
  const matchesSearch = (a, q) => !q || [a.id, a.title, a.model, a.pwd, a.kind, a.pid].join(' ').toLowerCase().includes(q);
  const draftKey = a => a ? String(a.conversationId ?? a.id) : '';
  const isBusyFor = a => Boolean(a && pendingTasks.has(draftKey(a)));
  const canControl = a => Boolean(data && data.writable && a && (a.controllable ?? (a.id !== 'Main' && a.state !== 4)) && a.state !== 4);
  const kindPillHtml = a => (a?.kind && a.kind !== 'pots') ? `<span class="kind-pill">${esc(a.kind)}</span>` : '';
  const elapsedFor = a => {
    const start = toMs(a?.startedAt ?? a?.since);
    if (start == null) return null;
    const end = a?.endedAt ? toMs(a.endedAt) : a?.stoppedAt ? toMs(a.stoppedAt) : Date.now();
    return Math.max(0, Math.floor(((end ?? Date.now()) - start) / 1000));
  };
  const shortPath = p => {
    if (!p) return '—';
    const home = data?.home;
    if (home && p === home) return '~';
    if (home && (p.startsWith(home + '/') || p.startsWith(home + '\\'))) return '~' + p.slice(home.length);
    return p;
  };
  const fmtPct = pct => {
    if (pct == null || !Number.isFinite(pct)) return '—';
    if (pct > 0 && pct < 1) return pct.toFixed(1) + '%';
    return Math.round(pct) + '%';
  };
  const ctxTone = pct => (pct != null && pct >= 85 ? 'fail' : pct != null && pct >= 65 ? 'wait' : 'ok');
  const ctxCompactText = ctx => {
    if (!ctx) return '';
    if (ctx.window) return `${fmtCompact(ctx.used)}/${fmtCompact(ctx.window)} · ${fmtPct(ctx.pct)}`;
    if (ctx.used) return fmtCompact(ctx.used);
    return '';
  };
  const ctxTitle = ctx => {
    if (!ctx) return '';
    const base = ctx.window
      ? `${fmt(ctx.used)} / ${fmt(ctx.window)} (${fmtPct(ctx.pct)})`
      : `${fmt(ctx.used)}`;
    return ctx.compactAt ? `${base} · ${tr('compactAt')} ${fmt(ctx.compactAt)}` : base;
  };

  function eqHtml(paused = false) {
    return `<span class="eq ${paused ? 'paused' : ''}" aria-hidden="true"><i></i><i></i><i></i></span>`;
  }

  function highlightCode(raw, langTag) {
    const clean = (langTag || '').toLowerCase();
    if (clean === 'diff') {
      return raw.split('\n').map(line => {
        let cls = 'diff-line';
        if (line.startsWith('+') && !line.startsWith('+++')) cls += ' diff-add';
        else if (line.startsWith('-') && !line.startsWith('---')) cls += ' diff-del';
        else if (line.startsWith('@@')) cls += ' diff-hunk';
        return `<span class="${cls}">${esc(line)}</span>`;
      }).join('');
    }
    const re = clean === 'sql'
      ? /(--[^\n]*)|('(?:\\'|[^'])*')|\b(CREATE|INDEX|ON|SELECT|FROM|WHERE|ORDER|BY|DESC|ASC|AND|OR|AS|INSERT|INTO|VALUES|TABLE|UPDATE|SET|JOIN|LEFT|RIGHT|LIMIT|GROUP|HAVING|DELETE|DROP|ALTER)\b|\b(\d+(?:\.\d+)?)\b/gi
      : clean === 'json'
        ? /("(?:\\.|[^"\\])*")|\b(true|false|null)\b|\b(\d+(?:\.\d+)?)\b/g
        : /(\/\/[^\n]*|\/\*[\s\S]*?\*\/)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)|\b(export|import|from|function|const|let|var|return|if|else|for|of|in|while|try|catch|throw|await|async|new|true|false|null|undefined|class|extends)\b|\b(\d+(?:\.\d+)?)\b/g;

    let out = '';
    let last = 0;
    let m;
    while ((m = re.exec(raw)) !== null) {
      out += esc(raw.slice(last, m.index));
      if (clean === 'sql') {
        if (m[1]) out += `<span class="syn-com">${esc(m[1])}</span>`;
        else if (m[2]) out += `<span class="syn-str">${esc(m[2])}</span>`;
        else if (m[3]) out += `<span class="syn-kw">${esc(m[3])}</span>`;
        else if (m[4]) out += `<span class="syn-num">${esc(m[4])}</span>`;
      } else if (clean === 'json') {
        if (m[1]) out += `<span class="syn-str">${esc(m[1])}</span>`;
        else if (m[2]) out += `<span class="syn-kw">${esc(m[2])}</span>`;
        else if (m[3]) out += `<span class="syn-num">${esc(m[3])}</span>`;
      } else {
        if (m[1]) out += `<span class="syn-com">${esc(m[1])}</span>`;
        else if (m[2]) out += `<span class="syn-str">${esc(m[2])}</span>`;
        else if (m[3]) out += `<span class="syn-kw">${esc(m[3])}</span>`;
        else if (m[4]) out += `<span class="syn-num">${esc(m[4])}</span>`;
      }
      last = m.index + m[0].length;
    }
    out += esc(raw.slice(last));
    return out;
  }

  function renderInline(raw) {
    const tokens = [];
    let s = raw.replace(/`([^`\n]+)`/g, (_, code) => {
      const i = tokens.push(`<code class="inline">${esc(code)}</code>`) - 1;
      return `\u0000${i}\u0000`;
    });
    s = esc(s);
    s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
    s = s.replace(/\u0000(\d+)\u0000/g, (_, idx) => tokens[Number(idx)]);
    return s;
  }

  function renderCodeBlock(code, langTag) {
    const cleanLang = (langTag || 'text').trim().toLowerCase();
    const trimmed = code.replace(/\n$/, '');
    return `<div class="code-block"><div class="code-header"><span class="code-lang">${esc(cleanLang)}</span><button class="copy-btn" data-copy="${esc(trimmed)}" type="button">${esc(tr('copy'))}</button></div><pre><code>${highlightCode(trimmed, cleanLang)}</code></pre></div>`;
  }

  function renderMarkdown(text) {
    const parts = String(text ?? '').split(/```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g);
    let html = '';
    for (let i = 0; i < parts.length; i += 3) {
      const prose = parts[i];
      if (prose) {
        for (const block of prose.split(/\n{2,}/)) {
          const trimmed = block.trim();
          if (!trimmed) continue;
          const lines = trimmed.split('\n');
          if (lines.length === 1 && /^#{1,4}\s+/.test(lines[0])) {
            html += `<h3>${renderInline(lines[0].replace(/^#{1,4}\s+/, ''))}</h3>`;
          } else if (lines.every(l => /^\s*[-*]\s+/.test(l))) {
            html += `<ul>${lines.map(l => `<li>${renderInline(l.replace(/^\s*[-*]\s+/, ''))}</li>`).join('')}</ul>`;
          } else {
            html += `<p>${lines.map(l => renderInline(l)).join('<br>')}</p>`;
          }
        }
      }
      if (i + 2 < parts.length) {
        html += renderCodeBlock(parts[i + 2], parts[i + 1]);
      }
    }
    return html;
  }

  function showToast(message, tone = 'ok') {
    if (!toastStack || typeof document.createElement !== 'function') return;
    const el = document.createElement('div');
    el.className = `toast t-${tone}`;
    el.textContent = message;
    toastStack.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity 180ms ease';
      setTimeout(() => el.remove?.(), 200);
    }, 2400);
  }

  function copyText(text, msg, btn) {
    const finish = () => {
      showToast(msg || tr('copied'), 'ok');
      if (btn) {
        const prev = btn.textContent;
        btn.classList?.add('done');
        btn.textContent = tr('copiedShort');
        setTimeout(() => {
          btn.classList?.remove('done');
          btn.textContent = prev;
        }, 1200);
      }
    };
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).then(finish, () => fallbackCopy(text, finish));
    } else {
      fallbackCopy(text, finish);
    }
  }

  function fallbackCopy(text, onDone) {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      onDone();
    } catch {
      showToast(tr('copyFailed'), 'warn');
    }
  }

  function clearConfirm() {
    if (confirmAction?.timer) clearTimeout(confirmAction.timer);
    confirmAction = null;
  }

  function recordSparkline(nextData) {
    const now = Date.now();
    for (const a of nextData.agents) {
      const serverSamples = Array.isArray(a.usage?.rateSamples)
        ? a.usage.rateSamples.filter(v => typeof v === 'number' && Number.isFinite(v) && v >= 0)
        : null;
      const singleServerRate = (serverSamples == null || serverSamples.length === 0)
        && typeof a.usage?.outputRate === 'number'
        && Number.isFinite(a.usage.outputRate)
        && a.usage.outputRate >= 0
        ? [a.usage.outputRate]
        : null;
      const authoritativeSamples = serverSamples && serverSamples.length > 0
        ? serverSamples
        : singleServerRate;
      if (authoritativeSamples) {
        sparkMap.set(a.id, {
          cid: a.conversationId,
          hasUsage: true,
          lastOutput: Number(a.usage?.output) || 0,
          lastAt: now,
          samples: authoritativeSamples.slice(-14),
          estimated: false
        });
        continue;
      }

      const hasUsage = Boolean(a.usage && typeof a.usage === 'object');
      const output = hasUsage ? (Number(a.usage.output) || 0) : 0;
      const entry = sparkMap.get(a.id);
      if (!entry || entry.cid !== a.conversationId) {
        sparkMap.set(a.id, {
          cid: a.conversationId,
          hasUsage,
          lastOutput: output,
          lastAt: now,
          samples: [],
          estimated: true
        });
        continue;
      }
      if (!entry.hasUsage) {
        if (hasUsage) {
          entry.hasUsage = true;
          entry.lastOutput = output;
        }
        entry.lastAt = now;
        continue;
      }
      if (output < entry.lastOutput) {
        entry.lastOutput = output;
        entry.lastAt = now;
        continue;
      }
      const delta = output - entry.lastOutput;
      if (delta > 0) {
        const dt = Math.max(1, (now - entry.lastAt) / 1000);
        const rate = Math.round((delta / dt) * 10) / 10;
        entry.samples.push(rate);
        if (entry.samples.length > 14) entry.samples.shift();
        entry.lastOutput = output;
        entry.lastAt = now;
        entry.estimated = true;
      } else if (a.state !== 0) {
        entry.lastAt = now;
      }
    }
  }

  function summarizeToolPreview(name, text) {
    const raw = String(text ?? '').trim();
    if (!raw) return '';
    if (raw.startsWith('{')) {
      try {
        const obj = JSON.parse(raw);
        if (typeof obj.command === 'string') return obj.command;
        if (typeof obj.file === 'string') return obj.file;
        if (typeof obj.path === 'string') return obj.path;
        if (typeof obj.pattern === 'string') return obj.pattern;
        if (typeof obj.child === 'string') return `${obj.action || 'task'} ${obj.child}`;
        if (typeof obj.query === 'string') return obj.query;
      } catch {}
    }
    return raw.split('\n')[0].slice(0, 96);
  }

  function groupMessages(messages) {
    const list = messages || [];
    const grouped = [];
    const byCallId = new Map();
    for (let i = 0; i < list.length; i++) {
      const m = list[i];
      if (m.role === 'toolCall') {
        const entry = {
          id: m.id,
          toolCallId: m.toolCallId || null,
          role: 'tool',
          name: m.name || 'tool',
          cmd: summarizeToolPreview(m.name, m.text),
          args: m.text,
          output: null,
          isError: false,
          time: m.time
        };
        if (m.toolCallId) {
          byCallId.set(m.toolCallId, entry);
          grouped.push(entry);
        } else {
          const next = list[i + 1];
          if (next && next.role === 'toolResult' && !next.toolCallId && (!m.name || !next.name || m.name === next.name)) {
            entry.name = m.name || next.name || 'tool';
            entry.output = next.text;
            entry.isError = Boolean(next.isError);
            entry.time = m.time || next.time;
            i += 1;
          }
          grouped.push(entry);
        }
      } else if (m.role === 'toolResult') {
        const matched = m.toolCallId ? byCallId.get(m.toolCallId) : null;
        if (matched) {
          matched.name = matched.name || m.name || 'tool';
          matched.output = matched.output == null ? m.text : (m.text ? matched.output + '\n' + m.text : matched.output);
          matched.isError = matched.isError || Boolean(m.isError);
          if (!matched.time) matched.time = m.time;
        } else {
          grouped.push({
            id: m.id,
            toolCallId: m.toolCallId || null,
            role: 'tool',
            name: m.name || 'tool',
            cmd: summarizeToolPreview(m.name, m.text),
            args: null,
            output: m.text,
            isError: Boolean(m.isError),
            time: m.time
          });
        }
      } else {
        grouped.push(m);
      }
    }
    return grouped;
  }

  function renderTopbar() {
    if (app.dataset) app.dataset.theme = theme;
    document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
    document.documentElement.classList.toggle('dark', theme === 'dark');
    document.documentElement.classList.toggle('light', theme === 'light');
    if (botBadge) botBadge.textContent = data ? data.id : '';

    if (liveToggle) {
      const isPaused = !liveEnabled;
      const isRetry = connState === 'retrying';
      liveToggle.classList.toggle('paused', isPaused);
      liveToggle.classList.toggle('retrying', isRetry);
      if (isRetry) {
        liveToggle.innerHTML = `<span class="dot dot-wait"></span><span>${esc(tr('retrying'))}</span>`;
      } else if (isPaused) {
        liveToggle.innerHTML = `<span class="dot dot-idle"></span><span>${esc(tr('paused'))}</span>`;
      } else {
        const label = data && !data.writable ? tr('readOnlyLive') : tr('live');
        liveToggle.innerHTML = `<span class="dot dot-run pulse"></span><span>${esc(label)}</span>`;
      }
    }

    if (cmdTriggerLabel) cmdTriggerLabel.textContent = tr('cmdTrigger');
    if (viewSwitcher) {
      viewSwitcher.innerHTML = `
        <button class="seg-btn ${viewMode === 'timeline' ? 'active' : ''}" data-view="timeline" type="button">${esc(tr('viewTimeline'))}</button>
        <button class="seg-btn ${viewMode === 'topology' ? 'active' : ''}" data-view="topology" type="button">${esc(tr('viewTopology'))}</button>
      `;
    }
    if (langBtn) langBtn.textContent = tr('langToggle');
    if (themeBtn) {
      const sunSvg = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><circle cx="8" cy="8" r="3"/><path d="M8 1.5v1.6M8 12.9v1.6M1.5 8h1.6M12.9 8h1.6M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M12.6 3.4l-1.1 1.1M4.5 11.5l-1.1 1.1"/></svg>';
      const moonSvg = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M13.2 9.8A5.5 5.5 0 0 1 6.2 2.8a5.5 5.5 0 1 0 7 7z"/></svg>';
      themeBtn.innerHTML = theme === 'dark' ? sunSvg : moonSvg;
      themeBtn.title = theme === 'dark' ? tr('lightLabel') : tr('darkLabel');
    }
    if (inspectorBtn) {
      inspectorBtn.textContent = tr('inspector');
      inspectorBtn.classList.toggle('active', inspectorOpen || Boolean(inspector?.classList?.contains?.('drawer-open')));
    }
    workspace?.classList?.toggle('inspector-hidden', !inspectorOpen);
    if (searchInput) searchInput.placeholder = tr('searchPlaceholder');
    searchClear?.classList?.toggle('visible', searchQuery.length > 0);
  }

  function renderSidebar() {
    if (!data) {
      if (filterChips) filterChips.innerHTML = '';
      if (agentList) agentList.innerHTML = '';
      if (railFooter) railFooter.innerHTML = '';
      return;
    }

    const agents = data.agents;
    const children = agents.slice(1);
    const maxTok = Math.max(1, ...agents.map(a => a.usage?.total || 0));
    const counts = {
      all: children.length,
      run: children.filter(a => a.state === 0).length,
      wait: children.filter(a => a.state === 2).length,
      done: children.filter(a => a.state === 1).length,
      fail: children.filter(a => a.state === 3).length
    };

    const chips = [
      { key: 'all', label: tr('filterAll'), count: counts.all },
      { key: 'run', label: tr('filterRun'), count: counts.run },
      { key: 'wait', label: tr('filterWait'), count: counts.wait },
      { key: 'done', label: tr('filterDone'), count: counts.done },
      { key: 'fail', label: tr('filterFail'), count: counts.fail }
    ];

    if (filterChips) {
      filterChips.innerHTML = chips.map(c =>
        `<button class="chip ${statusFilter === c.key ? 'active' : ''}" data-filter="${c.key}" type="button">${esc(c.label)} <span class="chip-count">${c.count}</span></button>`
      ).join('');
    }

    const q = searchQuery.trim().toLowerCase();
    const filtered = agents.filter(a => {
      if (statusFilter !== 'all' && a.id !== 'Main' && !matchesStatusFilter(a)) return false;
      return matchesSearch(a, q);
    });

    if (agentList) {
      if (!filtered.length) {
        agentList.innerHTML = `<div class="empty-list">${esc(tr('noMatches'))}</div>`;
      } else {
        agentList.innerHTML = filtered.map(a => {
          const sk = STATE_KEYS[a.state] || 'idle';
          const isActive = a.id === data.selected;
          const indicator = a.state === 0 ? eqHtml(!liveEnabled) : `<span class="dot dot-${sk}"></span>`;
          const elSec = a.state === 0 ? elapsedFor(a) : null;
          const rightStat = elSec != null
            ? `<span class="agent-timer">${fmtElapsed(elSec)}</span>`
            : `<span class="agent-tok">${fmtCompact(a.usage?.total)}</span>`;
          const hasCtxPct = a.context?.pct != null;
          const tone = hasCtxPct ? ctxTone(a.context.pct) : '';
          const pct = hasCtxPct
            ? Math.max(a.context.used > 0 ? 3 : 0, Math.min(100, a.context.pct))
            : (a.usage?.total ? Math.max(5, Math.round(100 * a.usage.total / maxTok)) : 0);
          const ctxLabel = hasCtxPct
            ? `${fmtCompact(a.context.used)}/${fmtCompact(a.context.window)} · ${fmtPct(a.context.pct)}`
            : fmtCompact(a.usage?.total);
          const trackHtml = hasCtxPct
            ? `<div class="ctx-track" title="${esc(ctxTitle(a.context))}"><div class="ctx-fill tone-${tone}" style="width:${pct}%"></div></div>`
            : `<div class="weight-track"><div class="weight-fill" style="width:${pct}%"></div></div>`;
          const pwdLine = a.pwd ? `<div class="agent-pwd" title="${esc(a.pwd)}">${esc(shortPath(a.pwd))}</div>` : '';
          const frozenOther = !liveEnabled && !isActive;
          return `<button class="agent-item state-${sk} ${isActive ? 'active' : ''} ${frozenOther ? 'is-frozen' : ''}" data-agent="${esc(a.id)}" ${frozenOther ? `aria-disabled="true" title="${esc(tr('toastPausedSwitch'))}"` : ''} type="button">
            <div class="agent-top">
              <div class="agent-id-group">
                ${indicator}
                <span class="id-tag">${esc(a.id)}</span>
                ${kindPillHtml(a)}
              </div>
              ${rightStat}
            </div>
            <div class="agent-title">${esc(a.title || a.id)}</div>
            <div class="agent-meta">
              <span class="agent-model">${esc(a.model || '—')}</span>
              <span class="agent-ctx ${tone ? 'tone-' + tone : ''}" title="${esc(ctxTitle(a.context))}">${esc(ctxLabel)}</span>
            </div>
            ${pwdLine}
            ${trackHtml}
          </button>`;
        }).join('');
      }
    }

    if (railFooter) {
      const seenConv = new Set();
      let hasTok = false;
      let totalTokens = 0;
      let hasCost = false;
      let totalCost = 0;
      for (const a of agents) {
        const cid = a.conversationId ? String(a.conversationId) : '';
        if (cid) {
          if (seenConv.has(cid)) continue;
          seenConv.add(cid);
        }
        if (a.usage?.total != null) {
          hasTok = true;
          totalTokens += a.usage.total || 0;
        }
        if (a.usage?.cost != null) {
          hasCost = true;
          totalCost += a.usage.cost || 0;
        }
      }
      const summaryRight = hasTok
        ? `${fmtCompact(totalTokens)}${hasCost ? ` · $${totalCost.toFixed(2)}` : ''}`
        : '—';
      const potsChildren = children.filter(c => !c.kind || c.kind === 'pots');
      const extAgents = children.filter(c => c.kind && c.kind !== 'pots');
      const footerLeft = extAgents.length === 0
        ? tr('childrenCount')(children.length)
        : (potsChildren.length > 0 ? tr('mixedCount')(potsChildren.length, extAgents.length) : tr('localCount')(extAgents.length));
      railFooter.innerHTML = `<span>${esc(footerLeft)}</span><span class="mono">${esc(summaryRight)}</span>`;
    }
  }

  function renderSessionHeader() {
    if (!sessionHeader) return;
    if (!data) {
      sessionHeader.classList?.toggle('control-engaged', false);
      sessionHeader.replaceChildren?.();
      return;
    }

    const a = current();
    const can = canControl(a);
    if (!can) manual = false;

    sessionHeader.classList?.toggle('control-engaged', manual);

    const grouped = groupMessages(data.messages);
    const toolItems = grouped.filter(m => m.role === 'tool');
    const allOpen = toolItems.length > 0 && toolItems.every(m => openToolIds.has(m.id));
    const foldIcon = allOpen
      ? '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="m4.5 6 3.5-3 3.5 3M4.5 10 8 13l3.5-3"/></svg>'
      : '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="m4.5 3.5 3.5 3 3.5-3M4.5 12.5 8 9.5l3.5 3"/></svg>';
    const foldBtn = (viewMode === 'timeline' && toolItems.length > 0)
      ? `<button id="toggleToolsBtn" class="icon-btn" type="button" title="${esc(allOpen ? tr('collapseAll') : tr('expandAll'))}" aria-label="${esc(allOpen ? tr('collapseAll') : tr('expandAll'))}">${foldIcon}</button>`
      : '';

    const sending = isBusyFor(a);
    let actionsHtml = '';
    if (can && !manual) {
      actionsHtml = `<button id="takeControlBtn" class="btn-primary" type="button">${esc(tr('control'))}</button>`;
    } else if (manual) {
      const intConfirm = confirmAction && confirmAction.id === a.id && confirmAction.action === 'interrupt';
      const stopConfirm = confirmAction && confirmAction.id === a.id && confirmAction.action === 'stop';
      actionsHtml = `
        ${a.state === 0 ? `<button id="interruptBtn" class="btn-warn ${intConfirm ? 'confirming' : ''}" type="button" ${sending ? 'disabled' : ''}>${esc(intConfirm ? tr('confirmInterrupt') : tr('interrupt'))}</button>` : ''}
        <button id="stopBtn" class="btn-danger ${stopConfirm ? 'confirming' : ''}" type="button" ${sending ? 'disabled' : ''}>${esc(stopConfirm ? tr('confirmStop') : tr('stop'))}</button>
        <button id="exitControlBtn" class="btn-ghost" type="button">${esc(tr('exitControl'))}</button>
      `;
    }

    const sk = STATE_KEYS[a.state] || 'idle';
    const pillDot = a.state === 0 ? eqHtml(!liveEnabled) : `<span class="dot dot-${sk}"></span>`;
    const frozenPill = !liveEnabled ? `<span class="frozen-pill" title="${esc(tr('toastPausedSwitch'))}">${esc(tr('frozenBadge'))}</span>` : '';
    const ctxText = ctxCompactText(a.context);
    const ctxBadge = ctxText
      ? `<span class="session-ctx ${a.context?.pct != null ? 'tone-' + ctxTone(a.context.pct) : ''}" title="${esc(ctxTitle(a.context))}">${esc(ctxText)}</span>`
      : '';
    const pwdPill = a.pwd ? `<button id="sessionPwdBtn" class="session-pwd" type="button" title="${esc(a.pwd)}">${esc(shortPath(a.pwd))}</button>` : '';
    sessionHeader.innerHTML = `
      <div class="energy-beam"></div>
      <div class="session-title-wrap">
        <span class="session-id-chip">${esc(a.id)}</span>
        ${kindPillHtml(a)}
        <span class="session-title">${esc(a.title || a.id)}</span>
        <span class="status-pill s-${a.state}">${pillDot}${esc(stateLabel(a.state))}</span>
        ${frozenPill}
        <span class="session-model mono">${esc(a.model || '')}</span>
        ${ctxBadge}
        ${pwdPill}
      </div>
      <div class="session-actions">${foldBtn}${actionsHtml}</div>
    `;
  }

  function renderToolCardHtml(a, m) {
    const isOpen = openToolIds.has(m.id);
    const key = String(m.name || 'bash').toLowerCase();
    const icon = TOOL_ICONS[key] || TOOL_ICONS.bash;
    const chevron = '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3.5l4.5 4.5L6 12.5"/></svg>';
    const statusLabel = m.output != null ? (m.isError ? tr('toolError') : tr('done')) : '';
    const statusClass = m.isError ? 'err' : 'ok';
    const argsSection = m.args != null
      ? `<div class="tool-section"><div class="tool-section-head"><span>${esc(tr('callArgs'))}</span><button class="copy-btn" data-copy="${esc(m.args)}" type="button">${esc(tr('copy'))}</button></div><pre class="tool-pre">${esc(m.args)}</pre></div>`
      : '';
    const outSection = m.output != null
      ? `<div class="tool-section"><div class="tool-section-head"><span>${esc(tr('output'))}</span><button class="copy-btn" data-copy="${esc(m.output)}" type="button">${esc(tr('copy'))}</button></div><pre class="tool-pre">${esc(m.output)}</pre></div>`
      : '';

    return `<div class="entry entry-tool-wrap" data-entry-id="${esc(m.id)}">
      <details id="m${esc(m.id)}" class="tool-card ${m.isError ? 'is-error' : ''}" data-tool-id="${esc(m.id)}" ${isOpen ? 'open' : ''}>
        <summary>
          <span class="tool-chevron" aria-hidden="true">${chevron}</span>
          <span class="tool-icon" aria-hidden="true">${icon}</span>
          <span class="tool-badge">${esc(m.name || 'tool')}</span>
          <span class="tool-cmd">${esc(m.cmd)}</span>
          ${statusLabel ? `<span class="tool-status ${statusClass}">${esc(statusLabel)}</span>` : ''}
        </summary>
        <div class="tool-body">${argsSection}${outSection}</div>
      </details>
    </div>`;
  }

  function renderEntryHtml(a, m) {
    if (m.role === 'user') {
      const timeStr = m.time ? new Date(m.time).toLocaleTimeString([], { hour12: false }) : '';
      return `<div class="entry" data-entry-id="${esc(m.id)}">
        <div class="entry-user">
          <div class="entry-head">
            <span class="entry-author">${esc(tr('you'))}</span>
            ${timeStr ? `<span class="entry-time">${esc(timeStr)}</span>` : ''}
          </div>
          <div class="entry-user-text">${esc(m.text)}</div>
        </div>
      </div>`;
    }
    if (m.role === 'assistant') {
      const timeStr = m.time ? new Date(m.time).toLocaleTimeString([], { hour12: false }) : '';
      return `<div class="entry" data-entry-id="${esc(m.id)}">
        <div class="entry-assistant">
          <div class="entry-head">
            <span class="entry-author mono">${esc(a.id)}</span>
            ${timeStr ? `<span class="entry-time">${esc(timeStr)}</span>` : ''}
          </div>
          <div class="md-body">${renderMarkdown(m.text)}</div>
        </div>
      </div>`;
    }
    return renderToolCardHtml(a, m);
  }

  function renderFeed() {
    if (!feed || !feedInner) return;
    const isTimeline = viewMode === 'timeline';
    feed.classList.toggle('hidden', !isTimeline);
    if (!isTimeline || !data) return;

    const a = current();
    const grouped = groupMessages(data.messages);
    const bodyHtml = grouped.map(m => renderEntryHtml(a, m)).join('')
      + (a.activity?.calls || []).map(c => `
        <div class="activity-card">
          <div class="activity-head">
            ${eqHtml(!liveEnabled)}
            <span class="activity-label">${esc(tr('liveExec'))}</span>
            <span class="tool-badge">${esc(c.tool || 'bash')}</span>
            <span class="activity-cmd">${esc(c.command || '')}</span>
          </div>
          ${c.output?.line ? `<div class="activity-line">${esc(c.output.line)}</div>` : ''}
        </div>`).join('')
      + (a.failed ? `<div class="error-banner">${esc(a.failed)}</div>` : '');

    const key = `${a.id}:${lang}`;
    const sig = bodyHtml;
    if (key === lastFeedKey && sig === lastFeedSignature) return;

    const follow = lastFeedKey !== key || (feed.scrollHeight - feed.scrollTop - feed.clientHeight < 96);
    const openBefore = [...(feedInner.querySelectorAll?.('details[open]') || [])].map(d => d.dataset?.toolId).filter(Boolean);
    for (const tid of openBefore) openToolIds.add(tid);

    feedInner.innerHTML = bodyHtml || `<div class="empty-list">${esc(tr('emptyFeed'))}</div>`;

    if (follow) feed.scrollTop = feed.scrollHeight;
    lastFeedKey = key;
    lastFeedSignature = sig;
  }

  function computeAncestorEdges(parentMap) {
    const ancestorEdges = new Set();
    const markAncestors = id => {
      let cur = id;
      const seen = new Set();
      while (cur && parentMap.has(cur) && !seen.has(cur)) {
        seen.add(cur);
        const p = parentMap.get(cur);
        ancestorEdges.add(`${p}->${cur}`);
        cur = p;
      }
    };
    if (hoveredTopoId) markAncestors(hoveredTopoId);
    if (data?.selected) markAncestors(data.selected);
    return ancestorEdges;
  }

  function updateTopologyHighlight() {
    if (!topologyView || !data) return;
    const edges = topologyView.querySelectorAll?.('.topo-edge');
    if (!edges || !edges.length) return;
    const ancestorEdges = computeAncestorEdges(topoParentOf);
    for (const edge of edges) {
      const from = edge.dataset?.edgeFrom;
      const to = edge.dataset?.edgeTo;
      if (!from || !to) continue;
      const hi = ancestorEdges.has(`${from}->${to}`) || hoveredTopoId === from;
      edge.classList?.toggle('active-path', hi);
    }
  }

  function renderTopology() {
    if (!topologyView) return;
    const isTopo = viewMode === 'topology';
    topologyView.classList.toggle('active', isTopo);
    if (!isTopo || !data) return;

    const agents = data.agents;
    if (!agents.length) {
      topoParentOf = new Map();
      topologyView.innerHTML = '';
      return;
    }

    const byId = new Map(agents.map(a => [a.id, a]));
    const root = byId.get('Main') || agents[0];
    const fullParentOf = new Map();
    for (const a of agents) {
      if (a.id === root.id) continue;
      const candidate = a.parent && byId.has(a.parent) && a.parent !== a.id ? a.parent : root.id;
      fullParentOf.set(a.id, candidate);
    }
    for (const a of agents) {
      if (a.id === root.id) continue;
      const seen = new Set([a.id]);
      let cur = fullParentOf.get(a.id);
      while (cur && cur !== root.id) {
        if (seen.has(cur)) {
          fullParentOf.set(a.id, root.id);
          break;
        }
        seen.add(cur);
        cur = fullParentOf.get(cur);
      }
    }

    const q = searchQuery.trim().toLowerCase();
    const visibleAgents = (statusFilter === 'all' && !q)
      ? agents
      : agents.filter(a => matchesStatusFilter(a) && matchesSearch(a, q));

    if (!visibleAgents.length) {
      topoParentOf = new Map();
      topologyView.innerHTML = `
        <div class="topo-scroll">
          <div class="empty-list" style="margin:auto">${esc(tr('noMatches'))}</div>
        </div>
        <button id="openTimelineBtn" class="btn-outline topo-float-btn" type="button">${esc(tr('openTimeline'))}</button>
      `;
      return;
    }

    const visibleIds = new Set(visibleAgents.map(a => a.id));
    const visibleParentOf = new Map();
    const childrenOf = new Map(visibleAgents.map(a => [a.id, []]));
    const roots = [];

    for (const a of visibleAgents) {
      let cur = fullParentOf.get(a.id);
      let foundParent = null;
      const seen = new Set([a.id]);
      while (cur && !seen.has(cur)) {
        seen.add(cur);
        if (visibleIds.has(cur)) {
          foundParent = cur;
          break;
        }
        cur = fullParentOf.get(cur);
      }
      if (foundParent) {
        visibleParentOf.set(a.id, foundParent);
        childrenOf.get(foundParent).push(a);
      } else {
        roots.push(a);
      }
    }
    topoParentOf = visibleParentOf;

    const nodeW = 300;
    const baseLeft = 36;
    const indent = 56;
    const padRight = 36;
    const topPad = 24;
    const bottomPad = 64;
    const gapY = 18;
    const estH = a => 88 + (a.context && (a.context.window || a.context.used) ? 26 : 0) + (a.pwd ? 24 : 0);

    const positions = {};
    let maxDepth = 0;
    let cursorY = topPad;
    const placed = new Set();
    const visit = (a, depth) => {
      if (placed.has(a.id)) return;
      placed.add(a.id);
      if (depth > maxDepth) maxDepth = depth;
      const h = estH(a);
      const left = baseLeft + depth * indent;
      positions[a.id] = { left, x: left + nodeW / 2, y: cursorY + h / 2, h, depth };
      cursorY += h + gapY;
      for (const kid of childrenOf.get(a.id) || []) visit(kid, depth + 1);
    };
    for (const r of roots) visit(r, 0);
    for (const a of visibleAgents) visit(a, 0);

    const W = Math.max(560, baseLeft + maxDepth * indent + nodeW + padRight);
    const H = Math.max(360, cursorY - gapY + bottomPad);

    const ancestorEdges = computeAncestorEdges(visibleParentOf);
    let edgesSvg = '';
    for (const a of visibleAgents) {
      const pId = visibleParentOf.get(a.id);
      if (!pId) continue;
      const src = positions[pId];
      const dst = positions[a.id];
      if (!src || !dst) continue;
      const trunkX = src.left + 26;
      const endX = dst.left + 4;
      const turnR = Math.min(14, Math.max(0, (dst.y - src.y) / 2), Math.max(0, (endX - trunkX) / 2));
      const d = turnR > 0
        ? `M ${trunkX.toFixed(1)} ${src.y.toFixed(1)} L ${trunkX.toFixed(1)} ${(dst.y - turnR).toFixed(1)} Q ${trunkX.toFixed(1)} ${dst.y.toFixed(1)} ${(trunkX + turnR).toFixed(1)} ${dst.y.toFixed(1)} L ${endX.toFixed(1)} ${dst.y.toFixed(1)}`
        : `M ${trunkX.toFixed(1)} ${src.y.toFixed(1)} L ${trunkX.toFixed(1)} ${dst.y.toFixed(1)} L ${endX.toFixed(1)} ${dst.y.toFixed(1)}`;
      const hi = ancestorEdges.has(`${pId}->${a.id}`) || hoveredTopoId === pId;
      edgesSvg += `<path class="topo-edge ${hi ? 'active-path' : ''}" data-edge-from="${esc(pId)}" data-edge-to="${esc(a.id)}" d="${d}"/>`;
      if (a.state === 0) {
        edgesSvg += `<path class="topo-edge-flow ${liveEnabled ? '' : 'paused'}" data-edge-from="${esc(pId)}" data-edge-to="${esc(a.id)}" d="${d}"/>`;
      }
    }

    const nodeHtml = a => {
      const p = positions[a.id];
      const isRoot = !visibleParentOf.has(a.id);
      const isSel = a.id === data.selected;
      const frozenOther = !liveEnabled && !isSel;
      const sk = STATE_KEYS[a.state] || 'idle';
      const indicator = a.state === 0 ? eqHtml(!liveEnabled) : `<span class="dot dot-${sk}"></span>`;
      const elSec = a.state === 0 ? elapsedFor(a) : null;
      const right = elSec != null
        ? `<span class="agent-timer">${fmtElapsed(elSec)}</span>`
        : `<span class="mono">${fmtCompact(a.usage?.total)}</span>`;
      const hasCtxPct = a.context?.pct != null;
      const tone = hasCtxPct ? ctxTone(a.context.pct) : '';
      const barPct = hasCtxPct ? Math.max(a.context.used > 0 ? 3 : 0, Math.min(100, a.context.pct)) : 0;
      const ctxRow = a.context && (a.context.window || a.context.used)
        ? `<div class="topo-node-ctx" title="${esc(ctxTitle(a.context))}">
            <div class="topo-node-ctx-row ${tone ? 'tone-' + tone : ''}">
              <span>${esc(a.context.window ? `${fmtCompact(a.context.used)}/${fmtCompact(a.context.window)}` : fmtCompact(a.context.used))}</span>
              <span>${esc(hasCtxPct ? fmtPct(a.context.pct) : '')}</span>
            </div>
            ${hasCtxPct ? `<div class="ctx-track"><div class="ctx-fill tone-${tone}" style="width:${barPct}%"></div></div>` : ''}
          </div>`
        : '';
      const pwdRow = a.pwd ? `<div class="topo-node-pwd" title="${esc(a.pwd)}">${esc(shortPath(a.pwd))}</div>` : '';
      return `<button class="topo-node ${isRoot ? 'is-root' : ''} ${isSel ? 'selected' : ''} ${frozenOther ? 'is-frozen' : ''}" data-topo-id="${esc(a.id)}" ${frozenOther ? `aria-disabled="true" title="${esc(tr('toastPausedSwitch'))}"` : ''} style="left:${(p.x / W * 100).toFixed(2)}%;top:${(p.y / H * 100).toFixed(2)}%" type="button">
        <div class="topo-node-top">
          <div class="agent-id-group">${indicator}<span class="id-tag">${esc(a.id)}</span>${kindPillHtml(a)}</div>
          ${right}
        </div>
        <div class="topo-node-title">${esc(a.title || a.id)}</div>
        <div class="topo-node-meta">
          <span>${esc(a.model || '—')}</span>
          <span>${esc(stateLabel(a.state))}</span>
        </div>
        ${ctxRow}
        ${pwdRow}
      </button>`;
    };

    const canvasStyle = `width:${W}px;min-width:${W}px;height:${H}px`;
    const canvasInner = `<svg class="topo-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">${edgesSvg}</svg>${visibleAgents.map(nodeHtml).join('')}`;
    const existingCanvas = topologyView.querySelector?.('.topo-canvas');
    if (existingCanvas && existingCanvas.tagName) {
      existingCanvas.setAttribute?.('style', canvasStyle);
      existingCanvas.innerHTML = canvasInner;
      const btn = topologyView.querySelector?.('#openTimelineBtn');
      if (btn) btn.textContent = tr('openTimeline');
      return;
    }

    topologyView.innerHTML = `
      <div class="topo-scroll">
        <div class="topo-canvas" style="${canvasStyle}">${canvasInner}</div>
      </div>
      <button id="openTimelineBtn" class="btn-outline topo-float-btn" type="button">${esc(tr('openTimeline'))}</button>
    `;
  }

  function renderComposer() {
    if (!composerWrap) return;
    const a = current();
    const can = canControl(a);
    const show = viewMode === 'timeline' && can;

    composerWrap.classList.toggle('hidden', !show);
    if (!show) return;

    if (!manual) {
      composerWrap.innerHTML = `
        <div class="composer-inner">
          <div class="composer-box locked">
            <span class="composer-locked-hint">${esc(tr('lockedPlaceholder'))}</span>
            <button id="composerTakeBtn" class="btn-outline" type="button">${esc(tr('control'))}</button>
          </div>
        </div>`;
      return;
    }

    const existingTa = $('composerTextarea');
    const mountedTa = existingTa && (typeof composerWrap.contains === 'function'
      ? composerWrap.contains(existingTa)
      : String(composerWrap.innerHTML || '').includes('composerTextarea'))
      ? existingTa
      : null;
    const wasFocused = typeof document !== 'undefined' && document.activeElement === mountedTa;
    const cid = draftKey(a);
    const sending = pendingTasks.has(cid);
    const draftVal = drafts.get(cid) || '';

    if (!mountedTa || mountedTa.dataset?.cid !== cid || mountedTa.dataset?.agentId !== a.id) {
      composerWrap.innerHTML = `
        <div class="composer-inner">
          <div class="composer-box control-engaged">
            <div class="energy-beam"></div>
            <textarea id="composerTextarea" class="composer-textarea" data-agent-id="${esc(a.id)}" data-cid="${esc(cid)}" placeholder="${esc(tr('composerPlaceholder')(a.id))}" ${sending ? 'disabled' : ''}></textarea>
            <div class="composer-footer">
              <button id="sendBtn" class="btn-primary" type="button" ${sending ? 'disabled' : ''}>${esc(tr('send'))} <span class="btn-key">⌘↵</span></button>
            </div>
          </div>
        </div>`;
      const ta = $('composerTextarea');
      if (ta) {
        if (ta.dataset) {
          ta.dataset.agentId = a.id;
          ta.dataset.cid = cid;
        }
        ta.value = draftVal;
        ta.disabled = sending;
        if (ta.style) {
          ta.style.height = 'auto';
          if (ta.scrollHeight) ta.style.height = Math.min(ta.scrollHeight, 160) + 'px';
        }
        if (wasFocused) ta.focus?.();
      }
    } else {
      mountedTa.placeholder = tr('composerPlaceholder')(a.id);
      mountedTa.disabled = sending;
      const sendEl = $('sendBtn');
      if (sendEl) {
        sendEl.disabled = sending;
        sendEl.innerHTML = `${esc(tr('send'))} <span class="btn-key">⌘↵</span>`;
      }
    }
  }

  function buildSparklineSvg(samples) {
    const raw = Array.isArray(samples) ? samples : [];
    const pts = raw.length === 0 ? [0, 0, 0, 0, 0, 0] : (raw.length === 1 ? [raw[0], raw[0]] : raw);
    const w = 236, h = 40, pad = 3;
    const max = Math.max(10, ...pts) * 1.15;
    const step = (w - pad * 2) / Math.max(1, pts.length - 1);
    const coords = pts.map((v, i) => [pad + i * step, h - pad - ((v / max) * (h - pad * 2))]);
    const line = coords.map((p, i) => `${i === 0 ? 'M' : 'L'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
    const area = `${line} L${(pad + (pts.length - 1) * step).toFixed(1)},${h} L${pad},${h} Z`;
    const last = coords[coords.length - 1];
    return `<svg viewBox="0 0 ${w} ${h}" width="100%" height="${h}" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id="pdSparkGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="var(--pd-run)" stop-opacity="0.28"/>
          <stop offset="100%" stop-color="var(--pd-run)" stop-opacity="0"/>
        </linearGradient>
      </defs>
      <path d="${area}" fill="url(#pdSparkGrad)"/>
      <path d="${line}" fill="none" stroke="var(--pd-run)" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round"/>
      <circle cx="${last[0].toFixed(1)}" cy="${last[1].toFixed(1)}" r="2.4" fill="var(--pd-run)"/>
    </svg>`;
  }

  function buildContextRingSvg(pct) {
    const R = 25;
    const C = 2 * Math.PI * R;
    if (pct == null || !Number.isFinite(pct)) {
      return `<svg width="64" height="64" viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="${R}" fill="none" stroke="var(--pd-border)" stroke-width="6"/></svg>`;
    }
    const clamped = Math.max(0, Math.min(100, pct));
    const dashOffset = (C * (1 - clamped / 100)).toFixed(2);
    const tone = ctxTone(clamped);
    const color = tone === 'fail' ? 'var(--pd-fail)' : tone === 'wait' ? 'var(--pd-wait)' : 'var(--pd-run)';
    return `<svg width="64" height="64" viewBox="0 0 64 64" aria-hidden="true">
      <circle cx="32" cy="32" r="${R}" fill="none" stroke="var(--pd-elevated)" stroke-width="6"/>
      <circle cx="32" cy="32" r="${R}" fill="none" stroke="${color}" stroke-width="6" stroke-linecap="round"
        stroke-dasharray="${C.toFixed(2)}" stroke-dashoffset="${dashOffset}" transform="rotate(-90 32 32)" style="transition:stroke-dashoffset 280ms ease"/>
    </svg>`;
  }

  function renderInspector() {
    if (!inspector) return;
    if (!data) {
      inspector.innerHTML = '';
      return;
    }

    const a = current();
    const u = a.usage || {};
    const ctx = a.context || { used: u.latest ?? 0, window: null, compactAt: null, pct: null };
    const sum = (u.input || 0) + (u.output || 0) + (u.cacheRead || 0) + (u.cacheWrite || 0);
    const denom = Math.max(1, sum);
    const sparkEntry = sparkMap.get(a.id);
    const sparkSamples = sparkEntry?.samples || [];
    const latestRateLabel = sparkSamples.length > 0
      ? `${sparkEntry?.estimated ? '~' : ''}${fmtRate(sparkSamples[sparkSamples.length - 1])} ${esc(tr('tokPerSec'))}`
      : '—';

    const segments = [
      { label: tr('input'), val: u.input || 0, color: 'var(--pd-tok-in)' },
      { label: tr('outputTok'), val: u.output || 0, color: 'var(--pd-tok-out)' },
      { label: tr('cacheRead'), val: u.cacheRead || 0, color: 'var(--pd-tok-cr)' },
      { label: tr('cacheWrite'), val: u.cacheWrite || 0, color: 'var(--pd-tok-cw)' }
    ];

    const elSec = elapsedFor(a);
    const startedStr = a.startedAt ? new Date(toMs(a.startedAt)).toLocaleString(lang === 'zh' ? 'zh-CN' : 'en-US', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—';
    const copySvg = '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="5.5" y="5.5" width="7.5" height="7.5" rx="1.4"/><path d="M10.5 5.5V4.2A1.2 1.2 0 0 0 9.3 3H4.2A1.2 1.2 0 0 0 3 4.2v5.1a1.2 1.2 0 0 0 1.2 1.2h1.3"/></svg>';
    const ctxCompactSub = ctx.compactAt ? `<div class="ring-sub mono">${esc(tr('compactAt'))} ${fmtCompact(ctx.compactAt)}</div>` : '';
    const ctxRingMain = ctx.window ? fmtCompact(ctx.used) : fmt(ctx.used);
    const ctxRingSub = ctx.window ? `/ ${fmtCompact(ctx.window)}` : '';

    inspector.innerHTML = `
      <div class="inspector-section">
        <div class="inspector-head">
          <span class="inspector-title">${esc(tr('contextTitle'))}</span>
          <button id="inspectorClose" class="inspector-close" type="button" aria-label="Close">×</button>
        </div>
        <div class="ring-card" title="${esc(ctxTitle(ctx))}">
          <div class="ring-wrap">
            ${buildContextRingSvg(ctx.pct)}
            <div class="ring-center">${esc(fmtPct(ctx.pct))}</div>
          </div>
          <div class="ring-meta">
            <div class="ring-total">${esc(ctxRingMain)}</div>
            ${ctxRingSub ? `<div class="ring-sub mono">${esc(ctxRingSub)}</div>` : ''}
            ${ctxCompactSub}
          </div>
        </div>

        <div class="inspector-head" style="margin-bottom:6px">
          <span class="inspector-title">${esc(tr('tokenUsage'))}</span>
        </div>
        <div class="tok-summary-row">
          <span class="tok-summary-total">${fmt(u.total)}</span>
          <span class="tok-summary-cost">${u.cost == null ? '—' : '$' + Number(u.cost).toFixed(4)}</span>
        </div>

        <div class="spark-card">
          <div class="spark-head">
            <span>${esc(tr('throughput'))}</span>
            <span class="spark-val">${latestRateLabel}</span>
          </div>
          ${buildSparklineSvg(sparkSamples)}
        </div>

        <div class="tok-bar">${segments.map(s => `<div class="tok-seg" style="width:${(100 * s.val / denom).toFixed(2)}%;background:${s.color}"></div>`).join('')}</div>
        <div class="tok-legend">
          ${segments.map(s => `
            <div class="tok-row">
              <span class="swatch" style="background:${s.color}"></span>
              <span class="tok-name">${esc(s.label)}</span>
              <span class="tok-pct">${sum > 0 ? Math.round(100 * s.val / sum) + '%' : '—'}</span>
              <span class="tok-val">${u.total == null && !s.val ? '—' : fmt(s.val)}</span>
            </div>`).join('')}
        </div>
      </div>

      <div class="inspector-section">
        <div class="inspector-head">
          <span class="inspector-title">${esc(tr('sessionDetails'))}</span>
          <div class="inspector-head-actions">
            <button id="copySummaryBtn" class="icon-btn" type="button" title="${esc(tr('copySummaryTitle'))}" aria-label="${esc(tr('copySummaryTitle'))}">${copySvg}</button>
          </div>
        </div>
        <div class="kv-list">
          <div class="kv-row"><span class="kv-key">${esc(tr('status'))}</span><span class="kv-val">${esc(stateLabel(a.state))}</span></div>
          <div class="kv-row"><span class="kv-key">${esc(tr('model'))}</span><span class="kv-val mono">${esc(a.model || '—')}</span></div>
          <div class="kv-row"><span class="kv-key">${esc(tr('elapsed'))}</span><span class="kv-val mono tnum">${elSec != null ? fmtElapsed(elSec) : '—'}</span></div>
          <div class="kv-row"><span class="kv-key">${esc(tr('lastCall'))}</span><span class="kv-val mono tnum">${fmt(u.latest)}</span></div>
          <div class="kv-row"><span class="kv-key">${esc(tr('started'))}</span><span class="kv-val mono">${esc(startedStr)}</span></div>
          <div class="kv-row"><span class="kv-key">${esc(tr('convId'))}</span><span class="kv-val mono">${esc(a.conversationId)}</span></div>
          <div class="kv-row"><span class="kv-key">${esc(tr('parent'))}</span><span class="kv-val mono">${esc(a.parent || (a.id === 'Main' ? '—' : 'Main'))}</span></div>
          ${a.kind && a.kind !== 'pots' ? `<div class="kv-row"><span class="kv-key">${esc(tr('source'))}</span><span class="kv-val mono">${esc(a.kind)}</span></div>` : ''}
          ${a.pid != null ? `<div class="kv-row"><span class="kv-key">PID</span><span class="kv-val mono tnum">${esc(a.pid)}</span></div>` : ''}
          <div class="kv-row"><span class="kv-key">PWD</span><span class="kv-val mono" title="${esc(a.pwd || '')}">${esc(shortPath(a.pwd))}</span></div>
          <div class="kv-row"><span class="kv-key">${esc(tr('potsVer'))}</span><span class="kv-val mono">${esc(data.version || '—')}</span></div>
          <div class="kv-row"><span class="kv-key">${esc(tr('bot'))}</span><span class="kv-val mono">${esc(data.id || '—')}</span></div>
        </div>
      </div>
    `;
  }

  function draw() {
    renderTopbar();
    renderSidebar();
    renderSessionHeader();
    renderFeed();
    renderTopology();
    renderComposer();
    renderInspector();
  }

  function closeDrawers() {
    leftRail?.classList?.remove('drawer-open');
    inspector?.classList?.remove('drawer-open');
    backdrop?.classList?.remove('show');
    renderTopbar();
  }

  function selectAgent(targetId, { silent = false } = {}) {
    if (!targetId) return false;
    const currentId = data?.selected || activeChild;
    if (targetId === currentId) return true;
    if (!liveEnabled) {
      if (!silent) showToast(tr('toastPausedSwitch'), 'warn');
      return false;
    }
    connect(targetId);
    return true;
  }

  async function connect(child = 'Main') {
    if (!liveEnabled) {
      connState = 'paused';
      if (data?.selected && child !== data.selected) {
        showToast(tr('toastPausedSwitch'), 'warn');
      }
      draw();
      return;
    }
    activeChild = child;
    clearTimeout(retryTimer);
    stream?.abort();

    const controller = stream = new AbortController();
    const switching = !data || data.selected !== child;
    if (switching) {
      clearConfirm();
      manual = false;
      lastFeedKey = '';
      lastFeedSignature = '';
      data = null;
    }
    connState = 'live';
    draw();

    try {
      const r = await fetch('/events?child=' + encodeURIComponent(child), {
        signal: controller.signal
      });
      if (!r.ok) throw Error('HTTP ' + r.status);
      let buffer = '';
      for await (const chunk of r.body.pipeThrough(new TextDecoderStream())) {
        if (controller.signal.aborted) return;
        buffer += chunk;
        const parts = buffer.split('\n\n');
        buffer = parts.pop();
        for (const line of parts) {
          if (!line.startsWith('data: ')) continue;
          const next = JSON.parse(line.slice(6));
          if (next.error) throw Error(next.error);
          if (next.selected !== child) return connect(next.selected);
          if (!data || current()?.conversationId !== next.agents.find(a => a.id === child)?.conversationId) {
            manual = false;
          }
          data = next;
          connState = 'live';
          recordSparkline(next);
          draw();
        }
      }
      throw Error('EOF');
    } catch (e) {
      if (controller.signal.aborted) return;
      connState = 'retrying';
      renderTopbar();
      showToast(String(e.message || e), 'warn');
      retryTimer = setTimeout(() => {
        if (!controller.signal.aborted && liveEnabled) connect(child);
      }, 3000);
    }
  }

  async function sendTask(action) {
    const a = current();
    if (!manual || !data || !a) return;
    const targetId = a.id;
    const targetCid = draftKey(a);
    if (pendingTasks.has(targetCid)) return;
    const ta = $('composerTextarea');
    const message = (ta && ta.dataset?.cid === targetCid) ? ta.value : (drafts.get(targetCid) || '');
    if (action === 'send' && !message.trim()) return;

    pendingTasks.add(targetCid);
    draw();
    try {
      const r = await fetch('/task', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ child: targetId, cid: a.conversationId, action, message })
      });
      const text = await r.text();
      if (!r.ok) throw Error(text || ('HTTP ' + r.status));
      if (action === 'send') {
        drafts.delete(targetCid);
        const curTa = $('composerTextarea');
        const stillSame = draftKey(current()) === targetCid;
        if (stillSame && curTa && curTa.dataset?.cid === targetCid) {
          curTa.value = '';
          if (curTa.style) curTa.style.height = 'auto';
        }
        showToast(tr('toastSent')(targetId), 'ok');
      } else if (action === 'interrupt') {
        showToast(tr('toastInterrupted')(targetId), 'warn');
      } else if (action === 'stop') {
        if (draftKey(current()) === targetCid) manual = false;
        showToast(tr('toastStopped')(targetId), 'err');
      }
    } catch (e) {
      showToast(tr('toastErrPrefix') + (e.message || e), 'err');
    } finally {
      pendingTasks.delete(targetCid);
      draw();
    }
  }

  function armOrRunDestructive(action) {
    const a = current();
    if (!a || !manual || isBusyFor(a)) return;
    if (confirmAction && confirmAction.id === a.id && confirmAction.action === action) {
      clearConfirm();
      sendTask(action);
      return;
    }
    clearConfirm();
    const timer = setTimeout(() => {
      confirmAction = null;
      renderSessionHeader();
    }, 3000);
    confirmAction = { id: a.id, action, timer };
    renderSessionHeader();
  }

  function toggleControl() {
    const a = current();
    if (!canControl(a)) return;
    clearConfirm();
    manual = !manual;
    if (manual) viewMode = 'timeline';
    draw();
    showToast(manual ? tr('toastControlOn')(a.id) : tr('toastControlOff')(a.id), 'ok');
    if (manual) $('composerTextarea')?.focus?.();
  }

  function buildPaletteCommands() {
    if (!paletteList || !paletteInput) return;
    const q = (paletteInput.value || '').trim().toLowerCase();
    const agents = data ? data.agents : [];
    const currentId = data?.selected || activeChild;
    const agentEntries = agents
      .filter(a => !q || [a.id, a.title, a.model, a.pwd, a.kind, a.pid].join(' ').toLowerCase().includes(q))
      .map(a => {
        const frozenOther = !liveEnabled && a.id !== currentId;
        return {
          group: 'agents',
          title: `${a.id} · ${a.title || a.id}`,
          tag: frozenOther ? tr('frozenBadge') : stateLabel(a.state),
          dot: STATE_KEYS[a.state] || 'idle',
          frozen: frozenOther,
          run: () => {
            closePalette();
            selectAgent(a.id);
          }
        };
      });

    const a = current();
    const can = canControl(a);
    const actionDefs = [
      {
        title: viewMode === 'topology' ? tr('viewTimeline') : tr('viewTopology'),
        tag: '',
        run: () => { viewMode = viewMode === 'topology' ? 'timeline' : 'topology'; closePalette(); draw(); }
      },
      ...(can ? [{
        title: manual ? `${tr('exitControl')} ${a.id}` : `${tr('control')} ${a.id}`,
        tag: '',
        run: () => { closePalette(); toggleControl(); }
      }] : []),
      {
        title: liveEnabled ? tr('paused') : tr('live'),
        tag: '',
        run: () => { toggleLive(); closePalette(); }
      },
      {
        title: theme === 'dark' ? tr('lightLabel') : tr('darkLabel'),
        tag: '',
        run: () => { toggleTheme(); closePalette(); }
      },
      {
        title: lang === 'zh' ? 'English' : '中文',
        tag: 'ZH · EN',
        run: () => { toggleLang(); closePalette(); }
      }
    ];

    const actionEntries = actionDefs
      .filter(x => !q || x.title.toLowerCase().includes(q))
      .map(x => ({ group: 'actions', ...x }));

    paletteItems = [...agentEntries, ...actionEntries];
    if (paletteIndex >= paletteItems.length) paletteIndex = 0;

    if (!paletteItems.length) {
      paletteList.innerHTML = `<div class="empty-list">${esc(tr('cmdNoResult'))}</div>`;
    } else {
      let html = '';
      let lastGroup = '';
      paletteItems.forEach((item, idx) => {
        if (item.group !== lastGroup) {
          lastGroup = item.group;
          html += `<div class="palette-group-label">${esc(item.group === 'agents' ? tr('cmdAgents') : tr('cmdActions'))}</div>`;
        }
        const dot = item.dot ? `<span class="dot dot-${item.dot}"></span>` : '';
        html += `<button class="palette-item ${idx === paletteIndex ? 'active' : ''} ${item.frozen ? 'is-frozen' : ''}" data-pidx="${idx}" ${item.frozen ? 'aria-disabled="true"' : ''} type="button">
          <span class="palette-item-left">${dot}<span>${esc(item.title)}</span></span>
          ${item.tag ? `<span class="palette-item-tag">${esc(item.tag)}</span>` : ''}
        </button>`;
      });
      paletteList.innerHTML = html;
    }
  }

  function openPalette() {
    if (!paletteBackdrop || !paletteInput) return;
    paletteOpen = true;
    paletteIndex = 0;
    paletteInput.value = '';
    paletteInput.placeholder = tr('cmdPlaceholder');
    paletteBackdrop.classList.add('show');
    buildPaletteCommands();
    setTimeout(() => paletteInput.focus?.(), 20);
  }

  function closePalette() {
    paletteOpen = false;
    paletteBackdrop?.classList?.remove('show');
  }

  function toggleLive() {
    liveEnabled = !liveEnabled;
    if (liveEnabled) {
      showToast(tr('toastLiveOn'), 'ok');
      connect(activeChild);
    } else {
      clearTimeout(retryTimer);
      stream?.abort();
      connState = 'paused';
      if (data?.selected) activeChild = data.selected;
      showToast(tr('toastLiveOff'), 'warn');
      draw();
    }
  }

  function toggleLang() {
    lang = lang === 'zh' ? 'en' : 'zh';
    storeSet('lang', lang);
    lastFeedKey = '';
    draw();
  }

  function toggleTheme() {
    theme = theme === 'dark' ? 'light' : 'dark';
    storeSet('theme', theme);
    renderTopbar();
  }

  // Event bindings
  if (app.addEventListener) {
    app.addEventListener('pointermove', e => {
      const target = e.target?.closest?.('.tool-card > summary, .topo-node');
      if (!target || !target.getBoundingClientRect) return;
      const rect = target.getBoundingClientRect();
      target.style.setProperty('--mx', `${(e.clientX - rect.left).toFixed(1)}px`);
      target.style.setProperty('--my', `${(e.clientY - rect.top).toFixed(1)}px`);
    }, { passive: true });
  }

  if (liveToggle) liveToggle.onclick = toggleLive;
  if (cmdTrigger) cmdTrigger.onclick = openPalette;
  if (paletteBackdrop) {
    paletteBackdrop.onclick = e => {
      if (e.target === paletteBackdrop) closePalette();
    };
  }
  if (paletteInput) {
    paletteInput.oninput = () => { paletteIndex = 0; buildPaletteCommands(); };
  }
  if (paletteList) {
    paletteList.onclick = e => {
      const btn = e.target?.closest?.('[data-pidx]');
      if (!btn) return;
      const item = paletteItems[Number(btn.dataset.pidx)];
      if (item) item.run();
    };
  }

  if (document.addEventListener) {
    document.addEventListener('keydown', e => {
      if ((e.metaKey || e.ctrlKey) && e.key?.toLowerCase() === 'k') {
        e.preventDefault();
        paletteOpen ? closePalette() : openPalette();
        return;
      }
      if (!paletteOpen) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        closePalette();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (paletteItems.length) {
          paletteIndex = (paletteIndex + 1) % paletteItems.length;
          buildPaletteCommands();
        }
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (paletteItems.length) {
          paletteIndex = (paletteIndex - 1 + paletteItems.length) % paletteItems.length;
          buildPaletteCommands();
        }
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const item = paletteItems[paletteIndex];
        if (item) item.run();
      }
    });
  }

  if (viewSwitcher) {
    viewSwitcher.onclick = e => {
      const btn = e.target?.closest?.('[data-view]');
      if (!btn) return;
      viewMode = btn.dataset.view;
      lastFeedKey = '';
      draw();
    };
  }

  if (langBtn) langBtn.onclick = toggleLang;
  if (themeBtn) themeBtn.onclick = toggleTheme;

  if (menuBtn) {
    menuBtn.onclick = () => {
      inspector?.classList?.remove('drawer-open');
      const open = leftRail?.classList?.toggle('drawer-open');
      backdrop?.classList?.toggle('show', Boolean(open));
    };
  }

  if (inspectorBtn) {
    inspectorBtn.onclick = () => {
      const narrow = typeof window !== 'undefined' && window.innerWidth <= 1140;
      if (narrow) {
        leftRail?.classList?.remove('drawer-open');
        const open = inspector?.classList?.toggle('drawer-open');
        backdrop?.classList?.toggle('show', Boolean(open));
      } else {
        inspectorOpen = !inspectorOpen;
      }
      renderTopbar();
    };
  }

  if (backdrop) backdrop.onclick = closeDrawers;

  if (searchInput) {
    searchInput.oninput = e => {
      searchQuery = e.target?.value ?? searchInput.value ?? '';
      searchClear?.classList?.toggle('visible', searchQuery.length > 0);
      renderSidebar();
      if (viewMode === 'topology') renderTopology();
    };
  }

  if (searchClear) {
    searchClear.onclick = () => {
      searchQuery = '';
      if (searchInput) {
        searchInput.value = '';
        searchInput.focus?.();
      }
      searchClear.classList?.remove('visible');
      renderSidebar();
      if (viewMode === 'topology') renderTopology();
    };
  }

  if (filterChips) {
    filterChips.onclick = e => {
      const btn = e.target?.closest?.('[data-filter]');
      if (!btn) return;
      statusFilter = btn.dataset.filter;
      renderSidebar();
      if (viewMode === 'topology') renderTopology();
    };
  }

  if (agentList) {
    agentList.onclick = e => {
      const btn = e.target?.closest?.('[data-agent]');
      if (!btn) return;
      closeDrawers();
      selectAgent(btn.dataset.agent);
    };
  }

  if (topologyView) {
    topologyView.onclick = e => {
      if (e.target?.closest?.('#openTimelineBtn')) {
        viewMode = 'timeline';
        lastFeedKey = '';
        draw();
        return;
      }
      const node = e.target?.closest?.('[data-topo-id]');
      if (!node) return;
      selectAgent(node.dataset.topoId, { silent: e.detail > 1 });
    };
    if (topologyView.addEventListener) {
      topologyView.addEventListener('dblclick', e => {
        const node = e.target?.closest?.('[data-topo-id]');
        if (!node) return;
        const targetId = node.dataset.topoId;
        if (!selectAgent(targetId, { silent: true })) return;
        viewMode = 'timeline';
        lastFeedKey = '';
        draw();
      });
      topologyView.addEventListener('pointerover', e => {
        const node = e.target?.closest?.('[data-topo-id]');
        const next = node ? node.dataset.topoId : null;
        if (next !== hoveredTopoId) {
          hoveredTopoId = next;
          updateTopologyHighlight();
        }
      });
      topologyView.addEventListener('pointerleave', () => {
        if (hoveredTopoId !== null) {
          hoveredTopoId = null;
          updateTopologyHighlight();
        }
      });
    }
  }

  if (sessionHeader) {
    sessionHeader.onclick = e => {
      const btn = e.target?.closest ? e.target.closest('button') : e.target;
      const id = btn?.id;
      if (!id) return;
      if (id === 'toggleToolsBtn') {
        const tools = groupMessages(data?.messages).filter(m => m.role === 'tool');
        const allOpen = tools.length > 0 && tools.every(m => openToolIds.has(m.id));
        tools.forEach(m => allOpen ? openToolIds.delete(m.id) : openToolIds.add(m.id));
        feedInner?.querySelectorAll?.('details.tool-card').forEach(d => { d.open = !allOpen; });
        renderSessionHeader();
      } else if (id === 'sessionPwdBtn') {
        const a = current();
        if (a?.pwd) copyText(a.pwd, tr('copied'));
      } else if (id === 'takeControlBtn' || id === 'exitControlBtn') {
        toggleControl();
      } else if (id === 'interruptBtn') {
        armOrRunDestructive('interrupt');
      } else if (id === 'stopBtn') {
        armOrRunDestructive('stop');
      }
    };
  }

  if (composerWrap) {
    composerWrap.onclick = e => {
      const btn = e.target?.closest ? e.target.closest('button') : e.target;
      const id = btn?.id;
      if (id === 'composerTakeBtn') toggleControl();
      else if (id === 'sendBtn') sendTask('send');
    };
    composerWrap.oninput = e => {
      const ta = e.target;
      if (!ta || ta.id !== 'composerTextarea' || !data) return;
      const cid = ta.dataset?.cid || draftKey(current());
      if (cid) drafts.set(cid, ta.value);
      if (ta.style) {
        ta.style.height = 'auto';
        if (ta.scrollHeight) ta.style.height = Math.min(ta.scrollHeight, 160) + 'px';
      }
    };
    composerWrap.onkeydown = e => {
      if (e.target?.id === 'composerTextarea' && (e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        sendTask('send');
      }
    };
  }

  if (feedInner) {
    feedInner.onclick = e => {
      const copyBtn = e.target?.closest?.('[data-copy]');
      if (copyBtn) {
        e.preventDefault();
        copyText(copyBtn.dataset.copy, tr('copied'), copyBtn);
      }
    };
    if (feedInner.addEventListener) {
      feedInner.addEventListener('toggle', e => {
        const det = e.target;
        if (det?.tagName === 'DETAILS' && det.dataset?.toolId) {
          if (det.open) openToolIds.add(det.dataset.toolId);
          else openToolIds.delete(det.dataset.toolId);
          renderSessionHeader();
        }
      }, true);
    }
  }

  if (inspector) {
    inspector.onclick = e => {
      const btn = e.target?.closest ? e.target.closest('button') : e.target;
      const id = btn?.id;
      if (!id) return;
      if (id === 'inspectorClose') closeDrawers();
      else if (id === 'copySummaryBtn' && data) {
        const a = current();
        const u = a.usage || {};
        const elSec = elapsedFor(a);
        const summary = [
          `${a.id} · ${a.title || a.id}`,
          `${stateLabel(a.state)} | ${a.model || '—'}${elSec != null ? ` | ${fmtElapsed(elSec)}` : ''}`,
          ...(a.kind && a.kind !== 'pots' ? [`source ${a.kind}${a.pid != null ? ` | pid ${a.pid}` : ''}`] : (a.pid != null ? [`pid ${a.pid}`] : [])),
          ...(a.pwd ? [`pwd ${a.pwd}`] : []),
          ...(a.context && (a.context.window || a.context.used) ? [`context ${ctxTitle(a.context)}`] : []),
          `tokens ${fmt(u.total)} (in ${fmt(u.input)}, out ${fmt(u.output)}, cacheR ${fmt(u.cacheRead)}, cacheW ${fmt(u.cacheWrite)}) | ${u.cost == null ? '—' : '$' + Number(u.cost).toFixed(4)}`
        ].join('\n');
        copyText(summary, tr('copied'));
      }
    };
  }

  // Keep running elapsed timers ticking smoothly every second without rebuilding feed
  if (typeof window !== 'undefined' && typeof setInterval === 'function') {
    const ticker = setInterval(() => {
      if (!data || !liveEnabled) return;
      if (!data.agents.some(a => a.state === 0 && (a.startedAt || a.since))) return;
      renderSidebar();
      if (viewMode === 'topology') renderTopology();
      renderInspector();
    }, 1000);
    ticker.unref?.();
  }

  connect();
})();
