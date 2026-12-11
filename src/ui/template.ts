import type { BackupManifest, HistoryEntry, ScanReport, UnifyPlan } from '../types.js';
import { sanitizeReportForJson } from '../reporters/console.js';

export interface DashboardPayload {
  mode: 'live' | 'static';
  report: unknown;
  plan: UnifyPlan;
  backups: BackupManifest[];
  history: HistoryEntry[];
  csrfToken?: string;
}

export function createDashboardPayload(params: {
  mode: 'live' | 'static';
  report: ScanReport;
  plan: UnifyPlan;
  backups?: BackupManifest[];
  history?: HistoryEntry[];
  csrfToken?: string;
}): DashboardPayload {
  return {
    mode: params.mode,
    report: sanitizeReportForJson(params.report),
    plan: params.plan,
    backups: params.backups ?? [],
    history: params.history ?? [],
    ...(params.csrfToken ? { csrfToken: params.csrfToken } : {}),
  };
}

/**
 * Safe inline JSON serialization preventing script-tag breakout & HTML injection.
 */
function safeInlineJson(data: unknown): string {
  return JSON.stringify(data)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

export function renderVisualDashboardHtml(payload: DashboardPayload): string {
  const embedded = safeInlineJson(payload);

  return `<!DOCTYPE html>
<html lang="zh-CN" data-theme="light">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Agent Plugin Inventory · Visual Dashboard</title>
<style>
  :root {
    --bg: #f6f7f9;
    --surface: #ffffff;
    --surface-subtle: #f1f3f6;
    --border: #e2e6ec;
    --border-strong: #cbd2dc;
    --text: #111827;
    --text-muted: #526071;
    --text-faint: #7c8b9e;
    --accent: #2563eb;
    --accent-soft: #eff6ff;
    --accent-border: #bfdbfe;
    --green: #0f766e;
    --green-bg: #ecfdf5;
    --green-border: #a7f3d0;
    --amber: #b45309;
    --amber-bg: #fffbeb;
    --amber-border: #fde68a;
    --red: #b91c1c;
    --red-bg: #fef2f2;
    --red-border: #fecaca;
    --purple: #6d28d9;
    --purple-bg: #f5f3ff;
    --purple-border: #ddd6fe;
    --code-bg: #0f172a;
    --code-text: #e2e8f0;
    --shadow-sm: 0 1px 2px rgba(15, 23, 42, 0.05);
    --shadow-md: 0 8px 24px rgba(15, 23, 42, 0.08);
    --radius: 12px;
    --radius-sm: 8px;
    --font-sans: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", Roboto, sans-serif;
    --font-mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  }

  [data-theme="dark"] {
    --bg: #0b0f17;
    --surface: #131a26;
    --surface-subtle: #1a2333;
    --border: #243044;
    --border-strong: #33435d;
    --text: #eef2f7;
    --text-muted: #9aa8bc;
    --text-faint: #6f7f96;
    --accent: #60a5fa;
    --accent-soft: rgba(59, 130, 246, 0.14);
    --accent-border: rgba(96, 165, 250, 0.35);
    --green: #34d399;
    --green-bg: rgba(16, 185, 129, 0.12);
    --green-border: rgba(52, 211, 153, 0.3);
    --amber: #fbbf24;
    --amber-bg: rgba(245, 158, 11, 0.13);
    --amber-border: rgba(251, 191, 36, 0.3);
    --red: #f87171;
    --red-bg: rgba(239, 68, 68, 0.13);
    --red-border: rgba(248, 113, 113, 0.3);
    --purple: #c4b5fd;
    --purple-bg: rgba(139, 92, 246, 0.14);
    --purple-border: rgba(196, 181, 253, 0.3);
    --code-bg: #070a10;
    --code-text: #dbeafe;
    --shadow-sm: 0 1px 2px rgba(0, 0, 0, 0.28);
    --shadow-md: 0 10px 30px rgba(0, 0, 0, 0.45);
  }

  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; background: var(--bg); color: var(--text); font-family: var(--font-sans); line-height: 1.5; }

  .shell { max-width: 1320px; margin: 0 auto; padding: 20px 24px 64px; }

  /* Header */
  .topbar {
    display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
    gap: 16px; margin-bottom: 20px; padding: 16px 20px;
    background: var(--surface); border: 1px solid var(--border);
    border-radius: var(--radius); box-shadow: var(--shadow-sm);
  }
  .brand { display: flex; align-items: center; gap: 12px; }
  .logo {
    width: 40px; height: 40px; border-radius: 10px;
    background: var(--accent); color: #fff;
    display: grid; place-items: center; font-weight: 800; font-size: 16px; letter-spacing: -0.5px;
  }
  .brand h1 { margin: 0; font-size: 18px; font-weight: 700; letter-spacing: -0.02em; }
  .brand .meta { font-size: 12px; color: var(--text-muted); margin-top: 2px; display: flex; gap: 10px; flex-wrap: wrap; }
  .mode-pill {
    display: inline-flex; align-items: center; gap: 5px; font-size: 11px; font-weight: 600;
    padding: 2px 8px; border-radius: 999px;
    background: var(--green-bg); color: var(--green); border: 1px solid var(--green-border);
  }
  .mode-pill.static { background: var(--purple-bg); color: var(--purple); border-color: var(--purple-border); }

  .actions { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
  button, .btn {
    appearance: none; border: 1px solid var(--border); background: var(--surface);
    color: var(--text); font-family: inherit; font-size: 13px; font-weight: 500;
    padding: 7px 12px; border-radius: var(--radius-sm); cursor: pointer;
    display: inline-flex; align-items: center; gap: 6px; transition: all .15s ease;
    text-decoration: none;
  }
  button:hover:not(:disabled), .btn:hover { border-color: var(--border-strong); background: var(--surface-subtle); }
  button:disabled { opacity: 0.45; cursor: not-allowed; }
  .btn-primary { background: var(--accent); color: #fff; border-color: var(--accent); }
  .btn-primary:hover:not(:disabled) { filter: brightness(1.06); background: var(--accent); border-color: var(--accent); }
  .btn-danger { background: var(--red); color: #fff; border-color: var(--red); }
  .btn-danger:hover:not(:disabled) { filter: brightness(1.08); background: var(--red); border-color: var(--red); }

  /* KPI Grid */
  .kpi-grid {
    display: grid; grid-template-columns: repeat(auto-fit, minmax(185px, 1fr));
    gap: 12px; margin-bottom: 18px;
  }
  .kpi {
    background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius);
    padding: 14px 16px; cursor: pointer; transition: all .15s ease; box-shadow: var(--shadow-sm);
  }
  .kpi:hover { border-color: var(--accent-border); transform: translateY(-1px); }
  .kpi .label { font-size: 12px; color: var(--text-muted); font-weight: 500; }
  .kpi .val { font-size: 26px; font-weight: 750; letter-spacing: -0.03em; margin-top: 4px; }
  .kpi .sub { font-size: 11px; color: var(--text-faint); margin-top: 2px; }
  .kpi.ok .val { color: var(--green); }
  .kpi.warn .val { color: var(--amber); }
  .kpi.err .val { color: var(--red); }

  /* Agent Cards Bar */
  .agent-strip {
    display: grid; grid-template-columns: repeat(auto-fit, minmax(175px, 1fr));
    gap: 10px; margin-bottom: 18px;
  }
  .agent-card {
    background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius-sm);
    padding: 11px 13px; cursor: pointer; transition: all .15s ease;
    display: flex; flex-direction: column; gap: 4px;
  }
  .agent-card:hover { border-color: var(--border-strong); }
  .agent-card.active { border-color: var(--accent); background: var(--accent-soft); }
  .agent-card.missing { opacity: 0.65; }
  .agent-card .top { display: flex; justify-content: space-between; align-items: center; gap: 6px; }
  .agent-card .name { font-size: 13px; font-weight: 650; }
  .agent-card .count {
    font-size: 11px; font-weight: 650; padding: 1px 7px; border-radius: 999px;
    background: var(--surface-subtle); color: var(--text-muted);
  }
  .agent-card .status { font-size: 11px; color: var(--text-muted); display: flex; align-items: center; gap: 5px; }
  .dot { width: 7px; height: 7px; border-radius: 50%; display: inline-block; }
  .dot.on { background: var(--green); }
  .dot.off { background: var(--text-faint); }

  /* Tabs */
  .tabs {
    display: flex; gap: 6px; flex-wrap: wrap; border-bottom: 1px solid var(--border);
    margin-bottom: 16px; padding-bottom: 0;
  }
  .tab {
    border: none; background: transparent; color: var(--text-muted); font-weight: 600;
    padding: 10px 14px; border-radius: 8px 8px 0 0; position: relative;
    border-bottom: 2px solid transparent; margin-bottom: -1px;
  }
  .tab:hover { background: var(--surface-subtle); color: var(--text); }
  .tab.active { color: var(--accent); border-bottom-color: var(--accent); background: transparent; }
  .tab .badge {
    font-size: 11px; padding: 1px 6px; border-radius: 999px;
    background: var(--surface-subtle); color: var(--text-muted);
  }
  .tab.active .badge { background: var(--accent-soft); color: var(--accent); }
  .tab .badge.alert { background: var(--red-bg); color: var(--red); }
  .tab .badge.warn { background: var(--amber-bg); color: var(--amber); }

  /* Filter Toolbar */
  .toolbar {
    display: flex; flex-wrap: wrap; gap: 10px; align-items: center; justify-content: space-between;
    margin-bottom: 14px; padding: 12px 14px;
    background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius-sm);
  }
  .search-input {
    flex: 1 1 240px; min-width: 200px; padding: 8px 12px; font-size: 13px;
    border: 1px solid var(--border); border-radius: var(--radius-sm);
    background: var(--bg); color: var(--text); font-family: inherit;
  }
  .search-input:focus { outline: 2px solid var(--accent-border); border-color: var(--accent); }
  .pills { display: flex; gap: 6px; flex-wrap: wrap; }
  .pill {
    font-size: 12px; padding: 5px 10px; border-radius: 999px;
    border: 1px solid var(--border); background: var(--surface); color: var(--text-muted);
  }
  .pill.active { background: var(--accent); color: #fff; border-color: var(--accent); }

  /* Panels & Tables */
  .panel {
    background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius);
    overflow: hidden; box-shadow: var(--shadow-sm); margin-bottom: 16px;
  }
  .panel-header {
    padding: 13px 16px; border-bottom: 1px solid var(--border);
    display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap;
  }
  .panel-header h2 { margin: 0; font-size: 15px; font-weight: 650; }
  .panel-body { padding: 16px; }

  .table-wrap { overflow-x: auto; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th {
    text-align: left; font-size: 11px; text-transform: uppercase; letter-spacing: 0.04em;
    color: var(--text-muted); background: var(--surface-subtle);
    padding: 10px 12px; border-bottom: 1px solid var(--border); white-space: nowrap;
  }
  td { padding: 10px 12px; border-bottom: 1px solid var(--border); vertical-align: top; }
  tr:last-child td { border-bottom: none; }
  tr:hover td { background: var(--surface-subtle); }

  .mono { font-family: var(--font-mono); font-size: 12px; word-break: break-all; }
  .tag {
    display: inline-flex; align-items: center; gap: 4px; font-size: 11px; font-weight: 600;
    padding: 2px 7px; border-radius: 6px; border: 1px solid var(--border);
    background: var(--surface-subtle); color: var(--text-muted); white-space: nowrap;
  }
  .tag.green { background: var(--green-bg); color: var(--green); border-color: var(--green-border); }
  .tag.amber { background: var(--amber-bg); color: var(--amber); border-color: var(--amber-border); }
  .tag.red { background: var(--red-bg); color: var(--red); border-color: var(--red-border); }
  .tag.blue { background: var(--accent-soft); color: var(--accent); border-color: var(--accent-border); }
  .tag.purple { background: var(--purple-bg); color: var(--purple); border-color: var(--purple-border); }

  /* Cards for duplicates, conflicts, actions */
  .stack { display: flex; flex-direction: column; gap: 12px; }
  .card {
    background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius);
    padding: 15px 16px; box-shadow: var(--shadow-sm);
  }
  .card-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 10px; flex-wrap: wrap; margin-bottom: 10px; }
  .card-title { font-size: 15px; font-weight: 700; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }

  .compare-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 10px; margin-top: 8px; }
  .compare-box {
    border: 1px solid var(--border); border-radius: var(--radius-sm); padding: 10px 12px; background: var(--bg);
  }
  .compare-box.keep { border-color: var(--green-border); background: var(--green-bg); }

  /* Diff viewer */
  .diff-box {
    background: var(--code-bg); color: var(--code-text); font-family: var(--font-mono);
    font-size: 12px; border-radius: var(--radius-sm); padding: 10px 12px;
    overflow-x: auto; line-height: 1.55; margin-top: 8px;
  }
  .diff-line { white-space: pre; display: block; padding: 0 4px; border-radius: 3px; }
  .diff-add { background: rgba(16, 185, 129, 0.22); color: #6ee7b7; }
  .diff-del { background: rgba(239, 68, 68, 0.22); color: #fca5a5; }
  .diff-hdr { color: #93c5fd; font-weight: 600; }

  .empty {
    text-align: center; padding: 36px 16px; color: var(--text-muted);
    background: var(--surface); border: 1px dashed var(--border-strong); border-radius: var(--radius);
  }

  .notice {
    padding: 11px 14px; border-radius: var(--radius-sm); font-size: 13px; margin-bottom: 12px;
    border: 1px solid var(--amber-border); background: var(--amber-bg); color: var(--amber);
  }
  .notice.info { border-color: var(--accent-border); background: var(--accent-soft); color: var(--accent); }
  .notice.ok { border-color: var(--green-border); background: var(--green-bg); color: var(--green); }

  /* Modal */
  .modal-backdrop {
    position: fixed; inset: 0; background: rgba(15, 23, 42, 0.6);
    display: none; align-items: center; justify-content: center; padding: 20px; z-index: 50;
  }
  .modal-backdrop.open { display: flex; }
  .modal {
    width: 100%; max-width: 620px; max-height: 85vh; overflow-y: auto;
    background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius);
    box-shadow: var(--shadow-md); padding: 20px;
  }
  .modal h3 { margin: 0 0 8px; font-size: 17px; }
  .modal-list {
    max-height: 220px; overflow-y: auto; background: var(--bg); border: 1px solid var(--border);
    border-radius: var(--radius-sm); padding: 10px 12px; margin: 10px 0; font-size: 12px;
  }
  .confirm-input {
    width: 100%; padding: 9px 12px; font-size: 14px; font-family: var(--font-mono);
    border: 1px solid var(--border-strong); border-radius: var(--radius-sm);
    background: var(--bg); color: var(--text); margin: 10px 0 14px;
  }
  .modal-actions { display: flex; justify-content: flex-end; gap: 8px; }

  .toast {
    position: fixed; right: 20px; bottom: 20px; z-index: 60;
    background: var(--text); color: var(--bg); padding: 10px 14px;
    border-radius: var(--radius-sm); font-size: 13px; box-shadow: var(--shadow-md);
    display: none;
  }
  .toast.show { display: block; }
  .copy-btn { padding: 2px 6px; font-size: 11px; margin-left: 6px; }
</style>
</head>
<body>
<div class="shell">
  <header class="topbar">
    <div class="brand">
      <div class="logo">AI</div>
      <div>
        <h1 id="t-title">Agent 插件全家桶可视化看板</h1>
        <div class="meta">
          <span id="meta-mode" class="mode-pill"></span>
          <span id="meta-time"></span>
          <span id="meta-platform"></span>
        </div>
      </div>
    </div>
    <div class="actions">
      <button id="btn-rescan" style="display:none">↻ <span data-i18n="rescan">重新扫描</span></button>
      <a id="btn-card" class="btn" style="display:none" href="/api/card.svg" download="agent-audit-card.svg">✦ <span data-i18n="exportCard">匿名体检卡</span></a>
      <a id="btn-export" class="btn" style="display:none" href="/api/export.html" download="agent-plugin-report.html">⬇ <span data-i18n="exportHtml">导出离线 HTML</span></a>
      <button id="btn-lang">EN / 中文</button>
      <button id="btn-theme">☀ / ☾</button>
    </div>
  </header>

  <section class="kpi-grid" id="kpi-grid"></section>
  <section class="agent-strip" id="agent-strip"></section>

  <nav class="tabs" id="tabs"></nav>
  <main id="view-root"></main>
</div>

<div class="modal-backdrop" id="modal">
  <div class="modal">
    <h3 id="modal-title"></h3>
    <p id="modal-desc" style="font-size:13px;color:var(--text-muted);margin:0 0 8px;"></p>
    <div class="modal-list mono" id="modal-list"></div>
    <label for="modal-input" style="font-size:13px;font-weight:600;" id="modal-prompt"></label>
    <input id="modal-input" class="confirm-input" placeholder="YES" autocomplete="off" />
    <div class="modal-actions">
      <button id="modal-cancel"></button>
      <button id="modal-confirm" class="btn-danger" disabled></button>
    </div>
  </div>
</div>

<div class="toast" id="toast"></div>

<script id="inventory-data" type="application/json">${embedded}</script>
<script>
(function() {
  const I18N = {
    zh: {
      title: 'Agent 插件全家桶可视化看板',
      liveMode: '本机实时模式 (127.0.0.1)',
      staticMode: '离线只读报告',
      rescan: '重新扫描',
      exportCard: '匿名体检卡',
      exportHtml: '导出离线 HTML',
      syncBtn: '同步到其他 Agent',
      syncModalTitle: '跨 Agent 一键同步 Skill',
      syncModalDesc: '勾选目标 Agent 后，将在目标目录创建指向当前主副本的软链接/Junction（如目标已有同名目录会先完整备份）。',
      kpiAgents: '已探测 Agent',
      kpiTotal: '盘点总条目',
      kpiShared: '已软链共享',
      kpiDupConflict: '重复 / MCP 冲突',
      kpiHealth: '健康告警',
      allAgents: '全部 Agent',
      installed: '已安装',
      notInstalled: '未安装 / 未找到',
      tabInventory: '全景盘点',
      tabDup: '重复与冲突',
      tabHealth: '健康体检',
      tabUnify: '一键统一工作台',
      tabBackups: '备份时光机',
      searchPlaceholder: '搜索名称、路径、来源、版本号...',
      typeAll: '全部类型',
      statusAll: '全部状态',
      statusShared: '已共享',
      statusDup: '重复',
      statusConflict: '冲突',
      statusIssue: '有告警',
      colName: '名称',
      colAgent: 'Agent',
      colType: '类型',
      colVer: '版本',
      colSource: '来源',
      colMod: '最后修改',
      colLoc: '路径 / 配置文件',
      colState: '状态',
      noItems: '当前筛选条件下没有匹配的条目。',
      noDup: '未检测到跨 Agent 独立副本重复或 MCP 冲突，环境非常整洁！',
      noHealth: '所有已扫描配置均通过健康体检。',
      noActions: '当前没有需要自动执行的统一操作。',
      noBackups: '尚无历史备份记录（执行统一操作前会自动创建备份）。',
      keepRecommended: '推荐保留',
      redundantCopy: '冗余副本',
      reason: '建议理由',
      applySelected: '备份并执行选中方案',
      staticApplyTip: '当前为离线只读 HTML 报告，无法直接改写磁盘。请在本机终端运行以下安全命令执行统一：',
      staticRestoreTip: '请在本机终端查看 ~/.agent-plugin-inventory/backups/ 后运行 agent-plugin-inventory restore <时间戳>。',
      backupPreview: '预计备份目录',
      modeLabel: '重复 Skill 策略：',
      modeLink: '软链归口 (推荐，不破坏原 Agent)',
      modeDelete: '直接移除多余副本',
      copy: '复制',
      copied: '已复制',
      restoreBtn: '一键恢复此批次',
      cancel: '取消',
      confirmApplyTitle: '二次安全确认：即将备份并执行统一方案',
      confirmApplyDesc: '执行前将先完整备份以下每个目标到 ~/.agent-plugin-inventory/backups/<时间戳>/，校验成功后才会修改。所有敏感密钥将保留原值。',
      confirmRestoreTitle: '二次安全确认：一键还原历史备份',
      confirmRestoreDesc: '将从所选备份批次原样还原下列文件/目录（覆盖当前状态）。',
      typeYesPrompt: '请输入大写 YES 确认执行：',
      confirmExec: '确认执行',
      recentHistory: '最近操作审计日志 (history.jsonl)',
      itemsUnit: '项',
      copyCmd: '复制命令',
      sharedSection: '已通过软链接/Junction 统一共享（不计入重复）',
      dupSection: '跨 Agent 独立副本重复',
      conflictSection: 'MCP Server 配置冲突（敏感字段已脱敏）'
    },
    en: {
      title: 'Agent Plugin Inventory · Visual Dashboard',
      liveMode: 'Local Live Mode (127.0.0.1)',
      staticMode: 'Offline Read-Only Report',
      rescan: 'Rescan',
      exportCard: 'Share Card (SVG)',
      exportHtml: 'Export Offline HTML',
      syncBtn: 'Sync',
      syncModalTitle: 'Sync Skill Across Agents',
      syncModalDesc: 'Select target agents to create a symlink/junction pointing to this skill (existing target folders are backed up first).',
      kpiAgents: 'Detected Agents',
      kpiTotal: 'Total Items',
      kpiShared: 'Symlink Shared',
      kpiDupConflict: 'Duplicates / Conflicts',
      kpiHealth: 'Health Alerts',
      allAgents: 'All Agents',
      installed: 'Installed',
      notInstalled: 'Not installed',
      tabInventory: 'Inventory',
      tabDup: 'Duplicates & Conflicts',
      tabHealth: 'Health Check',
      tabUnify: 'Unify Studio',
      tabBackups: 'Backup Time Machine',
      searchPlaceholder: 'Search name, path, source, version...',
      typeAll: 'All Types',
      statusAll: 'All Statuses',
      statusShared: 'Shared',
      statusDup: 'Duplicate',
      statusConflict: 'Conflict',
      statusIssue: 'Alert',
      colName: 'Name',
      colAgent: 'Agent',
      colType: 'Type',
      colVer: 'Version',
      colSource: 'Source',
      colMod: 'Modified',
      colLoc: 'Path / Config',
      colState: 'Status',
      noItems: 'No items match the current filters.',
      noDup: 'Zero cross-agent duplicates or MCP conflicts detected!',
      noHealth: 'All scanned configurations passed health checks.',
      noActions: 'No unification actions needed right now.',
      noBackups: 'No backup batches yet (backups are created automatically before apply).',
      keepRecommended: 'Recommended Keep',
      redundantCopy: 'Redundant Copy',
      reason: 'Reason',
      applySelected: 'Backup & Apply Selected',
      staticApplyTip: 'Offline read-only HTML mode cannot modify disk files. Run this command in your terminal:',
      staticRestoreTip: 'Run "agent-plugin-inventory restore <timestamp>" in your terminal to restore any backup.',
      backupPreview: 'Backup destination preview',
      modeLabel: 'Duplicate Skill Mode:',
      modeLink: 'Symlink / Junction (Recommended)',
      modeDelete: 'Delete Redundant Copy',
      copy: 'Copy',
      copied: 'Copied',
      restoreBtn: 'Restore This Batch',
      cancel: 'Cancel',
      confirmApplyTitle: 'Confirm Backup & Unify Execution',
      confirmApplyDesc: 'Every target below will be backed up and verified under ~/.agent-plugin-inventory/backups/<timestamp>/ before any change. Existing secret keys are preserved.',
      confirmRestoreTitle: 'Confirm Backup Restore',
      confirmRestoreDesc: 'The following paths will be restored to their backed-up state:',
      typeYesPrompt: 'Type YES to confirm execution:',
      confirmExec: 'Confirm & Execute',
      recentHistory: 'Recent Audit Log (history.jsonl)',
      itemsUnit: 'items',
      copyCmd: 'Copy Command',
      sharedSection: 'Already Shared via Symlink / Junction (Not Counted as Duplicates)',
      dupSection: 'Cross-Agent Duplicate Physical Copies',
      conflictSection: 'MCP Server Config Conflicts (Secrets Redacted)'
    }
  };

  let state = JSON.parse(document.getElementById('inventory-data').textContent);
  const urlParams = new URLSearchParams(window.location.search || '');
  let lang = urlParams.get('lang') === 'en' || urlParams.get('lang') === 'zh'
    ? urlParams.get('lang')
    : ((navigator.language || '').toLowerCase().startsWith('zh') ? 'zh' : 'en');
  if (urlParams.get('theme') === 'dark' || urlParams.get('theme') === 'light') {
    document.documentElement.setAttribute('data-theme', urlParams.get('theme'));
  }
  const initTab = urlParams.get('tab');
  let activeTab = ['inventory', 'dup', 'health', 'unify', 'backups'].includes(initTab) ? initTab : 'inventory';
  let filterAgent = 'all';
  let filterType = 'all';
  let filterStatus = 'all';
  let searchQuery = '';
  let duplicateMode = 'link';
  let pendingModalAction = null;

  const t = (k) => (I18N[lang] && I18N[lang][k]) || I18N.zh[k] || k;
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

  function showToast(msg) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(showToast._timer);
    showToast._timer = setTimeout(() => el.classList.remove('show'), 2600);
  }

  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(() => showToast(t('copied') + ': ' + text.slice(0, 48)));
    }
  }

  function buildLookups() {
    const r = state.report;
    const sharedSet = new Set(r.sharedGroups.map((g) => g.type + '::' + g.normalizedName));
    const dupSet = new Set(r.duplicates.map((g) => g.type + '::' + g.normalizedName));
    const conflictSet = new Set(r.mcpConflicts.map((g) => 'mcp::' + g.normalizedName));
    const issueByItem = new Map();
    for (const iss of r.healthIssues) {
      if (iss.itemId) {
        const list = issueByItem.get(iss.itemId) || [];
        list.push(iss);
        issueByItem.set(iss.itemId, list);
      }
    }
    return { sharedSet, dupSet, conflictSet, issueByItem };
  }

  function renderDiffHtml(diffText) {
    if (!diffText) return '';
    return '<div class="diff-box">' + diffText.split('\\n').map((line) => {
      let cls = 'diff-line';
      if (line.startsWith('+++') || line.startsWith('---')) cls += ' diff-hdr';
      else if (line.startsWith('+')) cls += ' diff-add';
      else if (line.startsWith('-')) cls += ' diff-del';
      return '<span class="' + cls + '">' + esc(line) + '</span>';
    }).join('') + '</div>';
  }

  function renderHeader() {
    document.getElementById('t-title').textContent = t('title');
    const modePill = document.getElementById('meta-mode');
    modePill.textContent = state.mode === 'live' ? t('liveMode') : t('staticMode');
    modePill.className = 'mode-pill' + (state.mode === 'static' ? ' static' : '');
    document.getElementById('meta-time').textContent = state.report.generatedAt.replace('T', ' ').slice(0, 19) + ' UTC';
    document.getElementById('meta-platform').textContent = state.report.platform + (state.report.projectDir ? ' · ' + state.report.projectDir : '');

    document.getElementById('btn-rescan').style.display = state.mode === 'live' ? 'inline-flex' : 'none';
    document.getElementById('btn-card').style.display = state.mode === 'live' ? 'inline-flex' : 'none';
    document.getElementById('btn-export').style.display = state.mode === 'live' ? 'inline-flex' : 'none';
    document.querySelectorAll('[data-i18n]').forEach((el) => {
      el.textContent = t(el.getAttribute('data-i18n'));
    });
  }

  function renderKpis() {
    const s = state.report.summary;
    const dupAndConf = s.duplicateGroups + s.mcpConflicts;
    const cards = [
      { label: t('kpiAgents'), val: s.installedAgents + ' / ' + s.totalAgentsSupported, sub: state.report.agents.filter((a) => a.installed && a.agent !== 'shared').map((a) => a.agent).join(', ') || '-', cls: '', click: () => { activeTab = 'inventory'; filterAgent = 'all'; filterStatus = 'all'; render(); } },
      { label: t('kpiTotal'), val: String(s.totalItems), sub: Object.entries(s.byType).map(([k,v]) => k + ':' + v).join(' · ') || '-', cls: '', click: () => { activeTab = 'inventory'; filterStatus = 'all'; render(); } },
      { label: t('kpiShared'), val: String(s.sharedGroups), sub: 'realpath symlink', cls: 'ok', click: () => { activeTab = 'dup'; render(); } },
      { label: t('kpiDupConflict'), val: String(dupAndConf), sub: s.duplicateGroups + ' dup · ' + s.mcpConflicts + ' mcp', cls: dupAndConf > 0 ? 'warn' : 'ok', click: () => { activeTab = 'dup'; render(); } },
      { label: t('kpiHealth'), val: String(s.healthIssues), sub: state.report.healthIssues.filter((i) => i.severity === 'error').length + ' err · ' + state.report.healthIssues.filter((i) => i.severity === 'warning').length + ' warn', cls: s.healthIssues > 0 ? 'err' : 'ok', click: () => { activeTab = 'health'; render(); } }
    ];
    const grid = document.getElementById('kpi-grid');
    grid.innerHTML = cards.map((c, idx) =>
      '<div class="kpi ' + c.cls + '" data-kpi="' + idx + '">' +
        '<div class="label">' + esc(c.label) + '</div>' +
        '<div class="val">' + esc(c.val) + '</div>' +
        '<div class="sub">' + esc(c.sub) + '</div>' +
      '</div>'
    ).join('');
    grid.querySelectorAll('[data-kpi]').forEach((el) => {
      el.onclick = () => cards[Number(el.getAttribute('data-kpi'))].click();
    });
  }

  function renderAgentStrip() {
    const strip = document.getElementById('agent-strip');
    const allCard = '<div class="agent-card ' + (filterAgent === 'all' ? 'active' : '') + '" data-agent="all">' +
      '<div class="top"><span class="name">' + esc(t('allAgents')) + '</span><span class="count">' + state.report.summary.totalItems + '</span></div>' +
      '<div class="status"><span class="dot on"></span>' + state.report.summary.installedAgents + ' / ' + state.report.summary.totalAgentsSupported + '</div>' +
    '</div>';

    const agentCards = state.report.agents.map((ag) => {
      const cls = 'agent-card' + (filterAgent === ag.agent ? ' active' : '') + (!ag.installed ? ' missing' : '');
      return '<div class="' + cls + '" data-agent="' + esc(ag.agent) + '">' +
        '<div class="top"><span class="name">' + esc(ag.displayName) + '</span><span class="count">' + ag.items.length + '</span></div>' +
        '<div class="status"><span class="dot ' + (ag.installed ? 'on' : 'off') + '"></span>' + esc(ag.installed ? t('installed') : t('notInstalled')) + '</div>' +
      '</div>';
    }).join('');

    strip.innerHTML = allCard + agentCards;
    strip.querySelectorAll('[data-agent]').forEach((el) => {
      el.onclick = () => {
        filterAgent = el.getAttribute('data-agent');
        if (activeTab !== 'inventory' && activeTab !== 'health') activeTab = 'inventory';
        render();
      };
    });
  }

  function renderTabs() {
    const s = state.report.summary;
    const dupCount = s.duplicateGroups + s.mcpConflicts;
    const execCount = state.plan.actions.filter((a) => a.executable && a.enabled).length;
    const tabs = [
      { id: 'inventory', label: t('tabInventory'), count: s.totalItems, cls: '' },
      { id: 'dup', label: t('tabDup'), count: dupCount, cls: dupCount > 0 ? 'warn' : '' },
      { id: 'health', label: t('tabHealth'), count: s.healthIssues, cls: s.healthIssues > 0 ? 'alert' : '' },
      { id: 'unify', label: t('tabUnify'), count: execCount, cls: execCount > 0 ? 'warn' : '' },
      { id: 'backups', label: t('tabBackups'), count: state.backups.length, cls: '' }
    ];
    const nav = document.getElementById('tabs');
    nav.innerHTML = tabs.map((tb) =>
      '<button class="tab ' + (activeTab === tb.id ? 'active' : '') + '" data-tab="' + tb.id + '">' +
        esc(tb.label) + ' <span class="badge ' + tb.cls + '">' + tb.count + '</span>' +
      '</button>'
    ).join('');
    nav.querySelectorAll('[data-tab]').forEach((el) => {
      el.onclick = () => { activeTab = el.getAttribute('data-tab'); render(); };
    });
  }

  function renderInventoryView(root) {
    const lookups = buildLookups();
    const q = searchQuery.trim().toLowerCase();

    const filtered = state.report.items.filter((item) => {
      if (filterAgent !== 'all' && item.agent !== filterAgent) return false;
      if (filterType !== 'all' && item.type !== filterType) return false;
      const key = item.type + '::' + item.normalizedName;
      const isShared = lookups.sharedSet.has(key);
      const isDup = lookups.dupSet.has(key);
      const isConf = lookups.conflictSet.has(key);
      const hasIss = lookups.issueByItem.has(item.id);
      if (filterStatus === 'shared' && !isShared) return false;
      if (filterStatus === 'dup' && !isDup) return false;
      if (filterStatus === 'conflict' && !isConf) return false;
      if (filterStatus === 'issue' && !hasIss) return false;

      if (q) {
        const hay = [item.name, item.agent, item.type, item.version, item.source, item.installPath, item.configPath, item.ownedBy, (item.profiles || []).join(' ')].filter(Boolean).join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const types = ['all', 'plugin', 'skill', 'mcp', 'command', 'rule'];
    const statuses = [
      ['all', t('statusAll')],
      ['shared', t('statusShared')],
      ['dup', t('statusDup')],
      ['conflict', t('statusConflict')],
      ['issue', t('statusIssue')]
    ];

    let html = '<div class="toolbar">' +
      '<input id="inv-search" class="search-input" value="' + esc(searchQuery) + '" placeholder="' + esc(t('searchPlaceholder')) + '" />' +
      '<div class="pills">' + types.map((tp) => '<button class="pill ' + (filterType === tp ? 'active' : '') + '" data-ftype="' + tp + '">' + esc(tp === 'all' ? t('typeAll') : tp) + '</button>').join('') + '</div>' +
      '<div class="pills">' + statuses.map(([st, lbl]) => '<button class="pill ' + (filterStatus === st ? 'active' : '') + '" data-fstatus="' + st + '">' + esc(lbl) + '</button>').join('') + '</div>' +
    '</div>';

    if (filtered.length === 0) {
      html += '<div class="empty">' + esc(t('noItems')) + '</div>';
    } else {
      html += '<div class="panel"><div class="table-wrap"><table><thead><tr>' +
        '<th>' + esc(t('colName')) + '</th>' +
        '<th>' + esc(t('colAgent')) + '</th>' +
        '<th>' + esc(t('colType')) + '</th>' +
        '<th>' + esc(t('colVer')) + '</th>' +
        '<th>' + esc(t('colSource')) + '</th>' +
        '<th>' + esc(t('colMod')) + '</th>' +
        '<th>' + esc(t('colLoc')) + '</th>' +
        '<th>' + esc(t('colState')) + '</th>' +
      '</tr></thead><tbody>';

      for (const it of filtered) {
        const key = it.type + '::' + it.normalizedName;
        const badges = [];
        if (lookups.conflictSet.has(key)) badges.push('<span class="tag red">MCP 冲突</span>');
        else if (lookups.dupSet.has(key)) badges.push('<span class="tag amber">重复</span>');
        else if (lookups.sharedSet.has(key)) badges.push('<span class="tag green">已共享</span>');
        if (lookups.issueByItem.has(it.id)) {
          for (const iss of lookups.issueByItem.get(it.id)) {
            badges.push('<span class="tag ' + (iss.severity === 'error' ? 'red' : 'amber') + '">' + esc(iss.code) + '</span>');
          }
        }
        if (badges.length === 0) badges.push('<span class="tag green">OK</span>');

        const extras = [];
        if (it.isSymlink) extras.push('<span class="tag blue">symlink</span>');
        if (it.ownedBy) extras.push('<span class="tag purple">' + esc(it.ownedBy) + '</span>');
        if (it.profiles && it.profiles.length) extras.push('<span class="tag">' + esc(it.profiles.join(', ')) + '</span>');
        if (it.bundledSkills && it.bundledSkills.length) extras.push('<span class="tag">+' + it.bundledSkills.length + ' skills</span>');

        const loc = it.installPath || it.configPath || '-';
        const syncActionBtn = state.mode === 'live' && it.type === 'skill' && !it.ownedBy && it.installPath
          ? '<button class="copy-btn" data-sync-skill="' + esc(it.name) + '" data-sync-agent="' + esc(it.agent) + '">' + esc(t('syncBtn')) + '</button>'
          : '';
        html += '<tr>' +
          '<td><strong>' + esc(it.name) + '</strong>' + syncActionBtn + (extras.length ? '<div style="margin-top:4px;display:flex;gap:4px;flex-wrap:wrap">' + extras.join('') + '</div>' : '') + '</td>' +
          '<td><span class="tag">' + esc(it.agent) + '</span></td>' +
          '<td><span class="tag blue">' + esc(it.type) + '</span></td>' +
          '<td class="mono">' + esc(it.version) + '</td>' +
          '<td>' + esc(it.source) + '</td>' +
          '<td class="mono">' + esc(it.lastModified ? it.lastModified.slice(0, 10) : '-') + '</td>' +
          '<td class="mono">' + esc(loc) + (loc !== '-' ? '<button class="copy-btn" data-copy="' + esc(loc) + '">' + esc(t('copy')) + '</button>' : '') + '</td>' +
          '<td><div style="display:flex;gap:4px;flex-wrap:wrap">' + badges.join('') + '</div></td>' +
        '</tr>';
      }
      html += '</tbody></table></div></div>';
    }

    root.innerHTML = html;
    const searchEl = document.getElementById('inv-search');
    searchEl.oninput = (e) => {
      searchQuery = e.target.value;
      renderInventoryView(root);
      const nextEl = document.getElementById('inv-search');
      nextEl.focus();
      nextEl.setSelectionRange(searchQuery.length, searchQuery.length);
    };
    root.querySelectorAll('[data-ftype]').forEach((el) => {
      el.onclick = () => { filterType = el.getAttribute('data-ftype'); renderInventoryView(root); };
    });
    root.querySelectorAll('[data-fstatus]').forEach((el) => {
      el.onclick = () => { filterStatus = el.getAttribute('data-fstatus'); renderInventoryView(root); };
    });
    root.querySelectorAll('[data-copy]').forEach((el) => {
      el.onclick = () => copyText(el.getAttribute('data-copy'));
    });
    root.querySelectorAll('[data-sync-skill]').forEach((el) => {
      el.onclick = () => openConfirmModal('sync', el.getAttribute('data-sync-skill'), el.getAttribute('data-sync-agent'));
    });
  }

  function renderDupAndConflictsView(root) {
    const r = state.report;
    let html = '<div class="stack">';

    if (r.duplicates.length === 0 && r.mcpConflicts.length === 0) {
      html += '<div class="notice ok">' + esc(t('noDup')) + '</div>';
    }

    if (r.duplicates.length > 0) {
      html += '<h3 style="margin:6px 0 0;font-size:15px;">' + esc(t('dupSection')) + ' (' + r.duplicates.length + ')</h3>';
      for (const dup of r.duplicates) {
        html += '<div class="card">' +
          '<div class="card-head">' +
            '<div class="card-title"><span class="tag amber">' + esc(dup.type) + '</span> ' + esc(dup.name) + (dup.heterogeneousPlugin ? ' <span class="tag purple">异构插件·仅建议</span>' : '') + '</div>' +
            '<span class="tag green">' + esc(t('keepRecommended')) + ': ' + esc(dup.recommendedKeepAgent) + '</span>' +
          '</div>' +
          '<div style="font-size:12px;color:var(--text-muted);margin-bottom:8px;">' + esc(t('reason')) + ': ' + esc(dup.reason) + '</div>' +
          '<div class="compare-grid">' +
            dup.items.map((it) => {
              const isKeep = it.id === dup.recommendedKeepId;
              return '<div class="compare-box ' + (isKeep ? 'keep' : '') + '">' +
                '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;">' +
                  '<strong>' + esc(it.agent) + '</strong>' +
                  '<span class="tag ' + (isKeep ? 'green' : 'amber') + '">' + esc(isKeep ? t('keepRecommended') : t('redundantCopy')) + '</span>' +
                '</div>' +
                '<div class="mono" style="font-size:12px;">v=' + esc(it.version) + ' · ' + esc(it.lastModified ? it.lastModified.slice(0,10) : '-') + '</div>' +
                '<div class="mono" style="font-size:11px;color:var(--text-muted);margin-top:4px;">' + esc(it.installPath || it.configPath || '-') + '</div>' +
              '</div>';
            }).join('') +
          '</div>' +
        '</div>';
      }
    }

    if (r.mcpConflicts.length > 0) {
      html += '<h3 style="margin:10px 0 0;font-size:15px;">' + esc(t('conflictSection')) + ' (' + r.mcpConflicts.length + ')</h3>';
      for (const mc of r.mcpConflicts) {
        const matchedActions = state.plan.actions.filter((a) => a.kind === 'update-mcp-config' && a.itemName === mc.name);
        html += '<div class="card">' +
          '<div class="card-head">' +
            '<div class="card-title"><span class="tag red">MCP 冲突</span> ' + esc(mc.name) + '</div>' +
            '<span class="tag blue">Canonical: ' + esc(mc.recommendedSourceAgent) + '</span>' +
          '</div>' +
          '<ul style="margin:0 0 8px 18px;padding:0;font-size:13px;">' +
            mc.differences.map((d) => '<li><strong>' + esc(d.field) + '</strong>: ' + esc(d.detail) + '</li>').join('') +
          '</ul>' +
          matchedActions.map((a) => '<div style="margin-top:8px;"><div class="mono" style="font-size:12px;color:var(--text-muted);">' + esc(a.targetAgent) + ' · ' + esc(a.targetPath) + '</div>' + renderDiffHtml(a.diffPreview) + '</div>').join('') +
        '</div>';
      }
    }

    if (r.sharedGroups.length > 0) {
      html += '<h3 style="margin:10px 0 0;font-size:15px;">' + esc(t('sharedSection')) + ' (' + r.sharedGroups.length + ')</h3>';
      html += '<div class="panel"><div class="table-wrap"><table><thead><tr><th>Name</th><th>Type</th><th>Agents</th><th>Real Physical Path</th></tr></thead><tbody>' +
        r.sharedGroups.map((sg) =>
          '<tr><td><strong>' + esc(sg.name) + '</strong></td><td><span class="tag green">' + esc(sg.type) + '</span></td><td>' + esc(sg.agents.join(', ')) + '</td><td class="mono">' + esc(sg.realPath) + '</td></tr>'
        ).join('') +
      '</tbody></table></div></div>';
    }

    html += '</div>';
    root.innerHTML = html;
  }

  function renderHealthView(root) {
    const issues = state.report.healthIssues.filter((i) => filterAgent === 'all' || i.agent === filterAgent);
    if (issues.length === 0) {
      root.innerHTML = '<div class="notice ok">' + esc(t('noHealth')) + '</div>';
      return;
    }
    root.innerHTML = '<div class="stack">' + issues.map((iss) =>
      '<div class="card">' +
        '<div class="card-head">' +
          '<div class="card-title">' +
            '<span class="tag ' + (iss.severity === 'error' ? 'red' : 'amber') + '">' + esc(iss.severity.toUpperCase()) + '</span>' +
            '<span class="tag">' + esc(iss.code) + '</span>' +
            '<span>' + esc(iss.itemName) + '</span>' +
          '</div>' +
          '<span class="tag blue">' + esc(iss.agent) + '</span>' +
        '</div>' +
        '<div style="font-size:13px;">' + esc(iss.message) + '</div>' +
        (iss.path ? '<div class="mono" style="font-size:12px;color:var(--text-muted);margin-top:6px;">' + esc(iss.path) + '<button class="copy-btn" data-copy="' + esc(iss.path) + '">' + esc(t('copy')) + '</button></div>' : '') +
      '</div>'
    ).join('') + '</div>';
    root.querySelectorAll('[data-copy]').forEach((el) => {
      el.onclick = () => copyText(el.getAttribute('data-copy'));
    });
  }

  function renderUnifyView(root) {
    const p = state.plan;
    const executableSelected = p.actions.filter((a) => a.executable && a.enabled);
    let html = '';

    if (state.mode === 'static') {
      const cmd = 'agent-plugin-inventory unify --apply';
      html += '<div class="notice info">' + esc(t('staticApplyTip')) + ' <code class="mono">' + cmd + '</code> <button class="copy-btn" data-copy="' + cmd + '">' + esc(t('copyCmd')) + '</button></div>';
    }

    if (p.warnings && p.warnings.length > 0) {
      html += '<div class="notice">' + p.warnings.map((w) => '<div>• ' + esc(w) + '</div>').join('') + '</div>';
    }

    html += '<div class="toolbar">' +
      '<div style="font-size:12px;color:var(--text-muted);">' + esc(t('backupPreview')) + ': <span class="mono">' + esc(p.backupRootPreview) + '</span></div>' +
      '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">' +
        (state.mode === 'live'
          ? '<label style="font-size:12px;color:var(--text-muted);">' + esc(t('modeLabel')) +
              ' <select id="dup-mode-sel" style="padding:5px 8px;border-radius:6px;border:1px solid var(--border);background:var(--bg);color:var(--text);font-size:12px;">' +
                '<option value="link"' + (duplicateMode === 'link' ? ' selected' : '') + '>' + esc(t('modeLink')) + '</option>' +
                '<option value="delete"' + (duplicateMode === 'delete' ? ' selected' : '') + '>' + esc(t('modeDelete')) + '</option>' +
              '</select></label>' +
            '<button id="btn-apply" class="btn-primary"' + (executableSelected.length === 0 ? ' disabled' : '') + '>' + esc(t('applySelected')) + ' (' + executableSelected.length + ')</button>'
          : '') +
      '</div>' +
    '</div>';

    if (p.actions.length === 0) {
      html += '<div class="empty">' + esc(t('noActions')) + '</div>';
    } else {
      html += '<div class="stack">' + p.actions.map((act, idx) =>
        '<div class="card">' +
          '<div class="card-head">' +
            '<label style="display:flex;align-items:center;gap:8px;cursor:pointer;">' +
              '<input type="checkbox" data-act-idx="' + idx + '" ' + (act.enabled ? 'checked' : '') + ' ' + (!act.executable || state.mode !== 'live' ? 'disabled' : '') + ' />' +
              '<span class="card-title"><span class="tag ' + (act.executable ? 'blue' : 'purple') + '">' + esc(act.kind) + '</span> ' + esc(act.itemName) + ' @ ' + esc(act.targetAgent) + '</span>' +
            '</label>' +
            '<span class="tag">' + esc(act.id) + '</span>' +
          '</div>' +
          '<div style="font-size:13px;color:var(--text-muted);margin-bottom:6px;">' + esc(act.reason) + '</div>' +
          '<div class="mono" style="font-size:12px;">Target: ' + esc(act.targetPath) + '</div>' +
          (act.canonicalPath ? '<div class="mono" style="font-size:12px;color:var(--green);">Canonical: ' + esc(act.canonicalPath) + '</div>' : '') +
          (act.diffPreview ? renderDiffHtml(act.diffPreview) : '') +
        '</div>'
      ).join('') + '</div>';
    }

    root.innerHTML = html;
    root.querySelectorAll('[data-copy]').forEach((el) => {
      el.onclick = () => copyText(el.getAttribute('data-copy'));
    });
    root.querySelectorAll('[data-act-idx]').forEach((el) => {
      el.onchange = (e) => {
        const idx = Number(el.getAttribute('data-act-idx'));
        state.plan.actions[idx].enabled = e.target.checked;
        renderTabs();
        renderUnifyView(root);
      };
    });
    const modeSel = document.getElementById('dup-mode-sel');
    if (modeSel) {
      modeSel.onchange = async (e) => {
        duplicateMode = e.target.value;
        await reloadLiveData();
      };
    }
    const applyBtn = document.getElementById('btn-apply');
    if (applyBtn) {
      applyBtn.onclick = () => openConfirmModal('apply');
    }
  }

  function renderBackupsView(root) {
    let html = '';
    if (state.mode === 'static') {
      html += '<div class="notice info">' + esc(t('staticRestoreTip')) + '</div>';
    }
    if (!state.backups || state.backups.length === 0) {
      html += '<div class="empty">' + esc(t('noBackups')) + '</div>';
    } else {
      html += '<div class="stack">' + state.backups.map((b) =>
        '<div class="card">' +
          '<div class="card-head">' +
            '<div class="card-title"><span class="tag blue">' + esc(b.timestamp) + '</span> <span style="font-size:13px;color:var(--text-muted);font-weight:400;">' + esc(b.createdAt) + '</span></div>' +
            (state.mode === 'live' ? '<button class="btn-danger" data-restore="' + esc(b.timestamp) + '">' + esc(t('restoreBtn')) + '</button>' : '') +
          '</div>' +
          '<div class="mono" style="font-size:12px;color:var(--text-muted);margin-bottom:8px;">' + esc(b.backupDir) + '</div>' +
          '<div class="table-wrap"><table><thead><tr><th>Operation</th><th>Type</th><th>Original Path</th></tr></thead><tbody>' +
            b.entries.map((e) => '<tr><td><span class="tag">' + esc(e.operation) + '</span></td><td>' + esc(e.entryType) + '</td><td class="mono">' + esc(e.originalPath) + '</td></tr>').join('') +
          '</tbody></table></div>' +
        '</div>'
      ).join('') + '</div>';
    }

    if (state.history && state.history.length > 0) {
      html += '<h3 style="margin:20px 0 10px;font-size:15px;">' + esc(t('recentHistory')) + '</h3>' +
        '<div class="panel"><div class="table-wrap"><table><thead><tr><th>Time</th><th>Action</th><th>Result</th><th>Path</th><th>Detail</th></tr></thead><tbody>' +
        state.history.slice(0, 30).map((h) =>
          '<tr><td class="mono">' + esc(h.timestamp.replace('T', ' ').slice(0, 19)) + '</td><td><span class="tag">' + esc(h.action) + '</span></td><td><span class="tag ' + (h.result === 'ok' ? 'green' : h.result === 'error' ? 'red' : 'amber') + '">' + esc(h.result) + '</span></td><td class="mono">' + esc(h.path) + '</td><td>' + esc(h.detail || '-') + '</td></tr>'
        ).join('') +
        '</tbody></table></div></div>';
    }

    root.innerHTML = html;
    root.querySelectorAll('[data-restore]').forEach((el) => {
      el.onclick = () => openConfirmModal('restore', el.getAttribute('data-restore'));
    });
  }

  function openConfirmModal(kind, param1, param2) {
    pendingModalAction = { kind, param1, param2 };
    const modal = document.getElementById('modal');
    const title = document.getElementById('modal-title');
    const desc = document.getElementById('modal-desc');
    const list = document.getElementById('modal-list');
    const promptEl = document.getElementById('modal-prompt');
    const input = document.getElementById('modal-input');
    const cancelBtn = document.getElementById('modal-cancel');
    const confirmBtn = document.getElementById('modal-confirm');

    input.value = '';
    confirmBtn.disabled = true;
    cancelBtn.textContent = t('cancel');
    confirmBtn.textContent = t('confirmExec');
    promptEl.textContent = t('typeYesPrompt');

    if (kind === 'apply') {
      const selected = state.plan.actions.filter((a) => a.executable && a.enabled);
      title.textContent = t('confirmApplyTitle');
      desc.textContent = t('confirmApplyDesc');
      list.innerHTML = selected.map((a) => '<div>[' + esc(a.kind) + '] ' + esc(a.targetPath) + '</div>').join('');
    } else if (kind === 'sync') {
      const skillName = param1;
      const sourceAgent = param2;
      title.textContent = t('syncModalTitle') + ': ' + skillName;
      desc.textContent = t('syncModalDesc');
      const targetCandidates = state.report.agents.filter((a) => a.agent !== sourceAgent);
      list.innerHTML = targetCandidates.map((a) =>
        '<label style="display:flex;align-items:center;gap:8px;margin:4px 0;cursor:pointer;font-family:var(--font-sans);">' +
          '<input type="checkbox" class="sync-target-cb" value="' + esc(a.agent) + '"' + (a.installed ? ' checked' : '') + ' />' +
          '<span><strong>' + esc(a.displayName) + '</strong> (' + esc(a.agent) + ') ' + (a.installed ? '✓' : '— ' + esc(t('notInstalled'))) + '</span>' +
        '</label>'
      ).join('');
    } else {
      const timestamp = param1;
      const b = state.backups.find((x) => x.timestamp === timestamp);
      title.textContent = t('confirmRestoreTitle') + ' (' + timestamp + ')';
      desc.textContent = t('confirmRestoreDesc');
      list.innerHTML = (b ? b.entries : []).map((e) => '<div>[' + esc(e.entryType) + '] ' + esc(e.originalPath) + '</div>').join('');
    }
    modal.classList.add('open');
    input.focus();
  }

  function closeModal() {
    document.getElementById('modal').classList.remove('open');
    pendingModalAction = null;
  }

  async function reloadLiveData() {
    const res = await fetch('/api/rescan?mode=' + encodeURIComponent(duplicateMode), {
      method: 'POST',
      headers: { 'X-Inventory-Token': state.csrfToken || '' }
    });
    if (!res.ok) throw new Error(await res.text());
    state = await res.json();
    render();
    showToast(t('rescan') + ' OK');
  }

  async function executeModalAction() {
    if (!pendingModalAction) return;
    const { kind, param1, param2 } = pendingModalAction;
    try {
      let res;
      if (kind === 'apply') {
        res = await fetch('/api/apply', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Inventory-Token': state.csrfToken || '' },
          body: JSON.stringify({ confirm: 'YES', plan: state.plan })
        });
      } else if (kind === 'sync') {
        const targets = Array.from(document.querySelectorAll('.sync-target-cb:checked')).map((el) => el.value);
        if (targets.length === 0) throw new Error('请至少选择一个目标 Agent');
        res = await fetch('/api/sync-skill', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Inventory-Token': state.csrfToken || '' },
          body: JSON.stringify({ confirm: 'YES', skillName: param1, sourceAgent: param2, targets })
        });
      } else {
        res = await fetch('/api/restore', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Inventory-Token': state.csrfToken || '' },
          body: JSON.stringify({ confirm: 'YES', timestamp: param1 })
        });
      }
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Request failed');
      closeModal();
      await reloadLiveData();
      if (kind === 'apply') showToast('Backup & Apply OK (' + data.backupTimestamp + ')');
      else if (kind === 'sync') showToast('Synced ' + param1 + ' OK');
      else showToast('Restore OK (' + param1 + ')');
    } catch (err) {
      showToast('Error: ' + (err.message || err));
    }
  }

  function render() {
    renderHeader();
    renderKpis();
    renderAgentStrip();
    renderTabs();
    const root = document.getElementById('view-root');
    if (activeTab === 'inventory') renderInventoryView(root);
    else if (activeTab === 'dup') renderDupAndConflictsView(root);
    else if (activeTab === 'health') renderHealthView(root);
    else if (activeTab === 'unify') renderUnifyView(root);
    else renderBackupsView(root);
  }

  document.getElementById('btn-lang').onclick = () => { lang = lang === 'zh' ? 'en' : 'zh'; render(); };
  document.getElementById('btn-theme').onclick = () => {
    const cur = document.documentElement.getAttribute('data-theme');
    document.documentElement.setAttribute('data-theme', cur === 'dark' ? 'light' : 'dark');
  };
  document.getElementById('btn-rescan').onclick = () => reloadLiveData().catch((e) => showToast('Error: ' + e.message));
  document.getElementById('modal-cancel').onclick = closeModal;
  document.getElementById('modal-input').oninput = (e) => {
    document.getElementById('modal-confirm').disabled = e.target.value.trim() !== 'YES';
  };
  document.getElementById('modal-confirm').onclick = executeModalAction;

  render();
})();
</script>
</body>
</html>`;
}
