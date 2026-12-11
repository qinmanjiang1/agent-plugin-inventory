#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { runFullScan } from './analyzers/index.js';
import { startStdioMcpServer } from './mcp/server.js';
import { renderShareableSvgCard, renderShareableTextCard } from './reporters/card.js';
import {
  renderConsoleScanReport,
  renderConsoleUnifyPlan,
  sanitizeReportForJson,
} from './reporters/console.js';
import { renderMarkdownReport } from './reporters/markdown.js';
import type { AgentId, ScanOptions, UnifyPlan } from './types.js';
import { renderOfflineHtmlReport, startDashboardServer } from './ui/server.js';
import { applyUnifyPlan } from './unify/executor.js';
import { buildUnifyPlan, renderUnifyPlanMarkdown } from './unify/planner.js';
import { previewBackupRestore, restoreFromBackup } from './unify/restore.js';
import { applySkillSyncPlan, buildSkillSyncPlan } from './unify/sync.js';

interface ParsedArgs {
  command: string;
  positionals: string[];
  flags: Record<string, string | boolean>;
}

function parseCliArgs(argv: string[]): ParsedArgs {
  const [command = 'help', ...rest] = argv;
  const positionals: string[] = [];
  const flags: Record<string, string | boolean> = {};

  for (let i = 0; i < rest.length; i++) {
    const token = rest[i];
    if (token.startsWith('--')) {
      const eq = token.indexOf('=');
      if (eq > 2) {
        flags[token.slice(2, eq)] = token.slice(eq + 1);
      } else {
        const key = token.slice(2);
        const next = rest[i + 1];
        if (next && !next.startsWith('--')) {
          flags[key] = next;
          i++;
        } else {
          flags[key] = true;
        }
      }
    } else if (token === '-h') {
      flags.help = true;
    } else if (token === '-y') {
      flags.yes = true;
    } else {
      positionals.push(token);
    }
  }

  return { command, positionals, flags };
}

function printHelp(): void {
  console.log(`agent-plugin-inventory - AI 编程 Agent 插件全家桶盘点与安全统一工具

用法:
  agent-plugin-inventory scan [选项]
      只读扫描本机 5 个 Agent (Claude Code / Codex / DSH / Antigravity / Cursor) 及共享池，
      输出分组总表、重复清单、MCP 冲突与健康检查。
      选项:
        --project <dir>     叠加扫描指定项目目录的配置（默认仅扫用户全局）
        --include-builtin   包含 Agent 系统内置插件与 Skill
        --json              输出脱敏后的 JSON 格式

  agent-plugin-inventory ui [选项]
      启动本机可视化 Web 看板（仅监听 127.0.0.1，自动打开浏览器），支持筛选搜索、
      重复对比、MCP 冲突红绿 Diff、勾选执行统一（需输入 YES 确认）与备份时光机一键恢复。
      选项:
        --port <n>          指定本机监听端口（默认 4318，占用时自动选可用端口）
        --no-open           启动服务但不自动打开浏览器
        --project <dir>     叠加扫描指定项目目录
        --include-builtin   包含系统内置项

  agent-plugin-inventory report [选项]
      生成人类可读的盘点报告（默认 Markdown：./agent-plugin-report.md；加 --html 生成离线交互网页）。
      选项:
        --html              生成零外链离线交互单文件 HTML 报告（默认 ./agent-plugin-report.html）
        --out <file>        自定义报告输出路径
        --project <dir>     叠加扫描指定项目目录
        --include-builtin   包含系统内置项

  agent-plugin-inventory mcp [选项]
      以标准 stdio JSON-RPC 2.0 启动只读 MCP Server，供 Claude Code / Codex / Cursor /
      Antigravity / DSH 等任意支持 MCP 的 Harness 直接查询盘点与冲突。
      选项:
        --project <dir>     默认叠加扫描指定项目目录
        --include-builtin   包含系统内置项

  agent-plugin-inventory unify --dry-run [选项]
      仅在终端预览一键统一方案与脱敏 Diff，磁盘上不改动、不创建任何文件。
      选项:
        --save-plan <dir>   将方案保存为 <dir>/unify-plan.json 与 <dir>/unify-plan.md
        --mode <link|delete> 重复 Skill 统一策略（默认 link：保留主副本并替换软链接/Junction）
        --project <dir>     叠加扫描指定项目目录
        --json              以 JSON 格式打印统一方案

  agent-plugin-inventory unify --apply [选项]
      在用户明确确认后执行统一方案；任何删改前自动备份到 ~/.agent-plugin-inventory/backups/<时间戳>/
      并记录审计日志到 ~/.agent-plugin-inventory/history.jsonl。
      选项:
        --plan <file>       从已审阅/编辑的 unify-plan.json 读取方案执行
        --mode <link|delete> 实时生成方案时指定重复 Skill 策略（默认 link）
        --project <dir>     叠加扫描指定项目目录
        --yes               跳过交互确认（仅在已核对 --dry-run 后使用）

  agent-plugin-inventory sync <skill名> --to <agent1,agent2> [--dry-run | --apply]
      跨 Agent 一键同步 Skill：通过软链接/Junction 把已安装的 Skill 共享给其他 Agent（已有同名目录先备份）。
      选项:
        --to <agents>       目标 Agent 列表（逗号分隔，如 codex,cursor,windsurf,antigravity）
        --from <agent>      指定源 Agent（默认自动优选共享池/主副本）
        --dry-run           仅预览同步计划，不改动磁盘（默认）
        --apply             确认后执行同步并记录日志/备份
        --yes               跳过交互确认

  agent-plugin-inventory card [选项]
      生成不含路径/用户名/密钥的匿名体检摘要卡（适合分享到 X / GitHub / 即刻 / V2EX）。
      选项:
        --svg               导出为高清 SVG 卡片（默认 ./agent-audit-card.svg）
        --out <file>        自定义 SVG 输出路径

  agent-plugin-inventory restore <时间戳> [选项]
      从 ~/.agent-plugin-inventory/backups/<时间戳>/ 一键还原备份文件与目录。
      选项:
        --dry-run           仅预览将要恢复的文件列表，不改动磁盘
        --yes               跳过交互确认
`);
}

function buildScanOptions(flags: Record<string, string | boolean>): ScanOptions {
  const projectDir =
    typeof flags.project === 'string' ? path.resolve(flags.project) : undefined;
  const includeBuiltin = flags['include-builtin'] === true;
  return { projectDir, includeBuiltin };
}

async function confirmPrompt(question: string): Promise<boolean> {
  if (!input.isTTY) {
    console.error('错误：当前为非交互终端，拒绝静默修改。请先运行 --dry-run 确认，或在交互终端运行（或显式传 --yes）。');
    return false;
  }
  const rl = readline.createInterface({ input, output });
  try {
    const answer = (await rl.question(`${question} 请输入 yes 确认（其他任意键取消）: `)).trim().toLowerCase();
    return answer === 'yes';
  } finally {
    rl.close();
  }
}

async function main(): Promise<void> {
  const parsed = parseCliArgs(process.argv.slice(2));

  if (parsed.command === 'help' || parsed.command === '--help' || parsed.flags.help === true) {
    printHelp();
    return;
  }

  if (parsed.command === 'scan') {
    const report = runFullScan(buildScanOptions(parsed.flags));
    if (parsed.flags.json === true) {
      console.log(JSON.stringify(sanitizeReportForJson(report), null, 2));
    } else {
      console.log(renderConsoleScanReport(report));
    }
    return;
  }

  if (parsed.command === 'ui' || parsed.command === 'serve') {
    const scanOpts = buildScanOptions(parsed.flags);
    const port =
      typeof parsed.flags.port === 'string' && /^\d+$/.test(parsed.flags.port)
        ? Number(parsed.flags.port)
        : undefined;
    const openBrowser = parsed.flags['no-open'] !== true;

    const running = await startDashboardServer({
      port,
      openBrowser,
      scanOptions: scanOpts,
    });
    console.log(`Agent Plugin Inventory 可视化看板已启动: ${running.url}`);
    console.log('安全提示: 仅监听本机回环地址 127.0.0.1，所有修改均需 CSRF 校验 + 输入 YES 确认。按 Ctrl+C 退出。');

    const shutdown = async (): Promise<void> => {
      await running.close().catch(() => undefined);
      process.exit(0);
    };
    process.once('SIGINT', () => {
      void shutdown();
    });
    process.once('SIGTERM', () => {
      void shutdown();
    });
    return;
  }

  if (parsed.command === 'mcp') {
    startStdioMcpServer(buildScanOptions(parsed.flags));
    return;
  }

  if (parsed.command === 'report') {
    const scanOpts = buildScanOptions(parsed.flags);
    const report = runFullScan(scanOpts);
    const plan = buildUnifyPlan(report);
    const isHtml = parsed.flags.html === true;
    const defaultName = isHtml ? 'agent-plugin-report.html' : 'agent-plugin-report.md';
    const outPath = path.resolve(
      typeof parsed.flags.out === 'string' ? parsed.flags.out : defaultName,
    );
    const content = isHtml
      ? renderOfflineHtmlReport(report, plan)
      : renderMarkdownReport(report, plan);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, content, 'utf8');
    console.log(
      isHtml
        ? `已生成离线交互 HTML 报告: ${outPath}`
        : `已生成 Markdown 盘点报告: ${outPath}`,
    );
    return;
  }

  if (parsed.command === 'unify') {
    const isApply = parsed.flags.apply === true;
    const isDryRun = parsed.flags['dry-run'] === true || !isApply;
    const mode = parsed.flags.mode === 'delete' ? 'delete' : 'link';

    let plan: UnifyPlan;
    if (typeof parsed.flags.plan === 'string') {
      const planPath = path.resolve(parsed.flags.plan);
      plan = JSON.parse(fs.readFileSync(planPath, 'utf8')) as UnifyPlan;
    } else {
      const report = runFullScan(buildScanOptions(parsed.flags));
      plan = buildUnifyPlan(report, { duplicateMode: mode });
    }

    if (isDryRun) {
      if (parsed.flags.json === true) {
        console.log(JSON.stringify(plan, null, 2));
      } else {
        console.log(renderConsoleUnifyPlan(plan, true));
      }
      if (typeof parsed.flags['save-plan'] === 'string') {
        const saveDir = path.resolve(parsed.flags['save-plan']);
        fs.mkdirSync(saveDir, { recursive: true });
        const jsonPath = path.join(saveDir, 'unify-plan.json');
        const mdPath = path.join(saveDir, 'unify-plan.md');
        fs.writeFileSync(jsonPath, `${JSON.stringify(plan, null, 2)}\n`, 'utf8');
        fs.writeFileSync(mdPath, renderUnifyPlanMarkdown(plan), 'utf8');
        console.log(`\n已保存统一方案:\n  - JSON: ${jsonPath}\n  - Markdown: ${mdPath}`);
      }
      return;
    }

    // --apply path: always print full dry-run file list before asking confirmation
    console.log(renderConsoleUnifyPlan(plan, false));
    const executableCount = plan.actions.filter((a) => a.executable && a.enabled).length;
    if (executableCount === 0) {
      console.log('\n没有可自动执行的动作，未对磁盘做任何更改。');
      return;
    }

    const confirmed =
      parsed.flags.yes === true
        ? true
        : await confirmPrompt(`\n即将备份并修改上述 ${executableCount} 项，是否继续？`);

    if (!confirmed) {
      console.log('已取消执行，磁盘未做任何更改。');
      process.exitCode = 1;
      return;
    }

    const applyResult = applyUnifyPlan(plan);
    console.log(`\n执行完成。备份目录: ${applyResult.backupDir}`);
    if (applyResult.manifestPath) {
      console.log(`恢复命令: agent-plugin-inventory restore ${applyResult.backupTimestamp}`);
    }
    for (const r of applyResult.results) {
      console.log(`  [${r.status.toUpperCase()}] ${r.actionId} (${r.kind}) ${r.targetPath} -> ${r.message}`);
    }
    return;
  }

  if (parsed.command === 'card' || parsed.command === 'badge') {
    const report = runFullScan(buildScanOptions(parsed.flags));
    if (parsed.flags.svg === true) {
      const outPath = path.resolve(
        typeof parsed.flags.out === 'string' ? parsed.flags.out : 'agent-audit-card.svg',
      );
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      fs.writeFileSync(outPath, renderShareableSvgCard(report), 'utf8');
      console.log(`已生成匿名体检 SVG 卡片: ${outPath}`);
    } else {
      console.log(renderShareableTextCard(report));
    }
    return;
  }

  if (parsed.command === 'sync') {
    const skillName = parsed.positionals[0];
    const toRaw = typeof parsed.flags.to === 'string' ? parsed.flags.to : '';
    if (!skillName || !toRaw) {
      console.error(
        '用法: agent-plugin-inventory sync <skill名> --to <agent1,agent2> [--dry-run | --apply]',
      );
      process.exitCode = 1;
      return;
    }

    const validAgents = new Set<AgentId>([
      'claude-code',
      'codex',
      'dsh',
      'antigravity',
      'cursor',
      'windsurf',
      'gemini-cli',
      'opencode',
      'cline',
      'shared',
    ]);
    const targets = toRaw
      .split(',')
      .map((s) => s.trim() as AgentId)
      .filter(Boolean);
    const invalid = targets.filter((t) => !validAgents.has(t));
    if (invalid.length > 0) {
      console.error(`不支持的目标 Agent: ${invalid.join(', ')}`);
      process.exitCode = 1;
      return;
    }

    const sourceAgent =
      typeof parsed.flags.from === 'string' && validAgents.has(parsed.flags.from as AgentId)
        ? (parsed.flags.from as AgentId)
        : undefined;

    const report = runFullScan(buildScanOptions(parsed.flags));
    const plan = buildSkillSyncPlan(report, skillName, targets, { sourceAgent });

    console.log(`Skill 跨 Agent 同步方案: ${plan.skillName}`);
    console.log(`  主副本源 (${plan.sourceAgent}): ${plan.sourceRealPath}`);
    for (const t of plan.targets) {
      console.log(`  - [${t.status}] ${t.targetAgent}: ${t.targetPath} (${t.reason})`);
    }

    const isApply = parsed.flags.apply === true;
    const isDryRun = parsed.flags['dry-run'] === true || !isApply;
    if (isDryRun) {
      console.log('\n(DRY-RUN 模式：未修改任何文件，确认后请加 --apply 执行)');
      return;
    }

    const actionable = plan.targets.filter((t) => t.status !== 'already-synced');
    if (actionable.length === 0) {
      console.log('\n所有目标 Agent 已同步，无需修改磁盘。');
      return;
    }

    const confirmed =
      parsed.flags.yes === true
        ? true
        : await confirmPrompt(`\n即将同步到以上 ${actionable.length} 个 Agent，是否继续？`);
    if (!confirmed) {
      console.log('已取消同步。');
      process.exitCode = 1;
      return;
    }

    const res = applySkillSyncPlan(plan);
    if (res.backupDir) {
      console.log(`已备份冲突目录至: ${res.backupDir} (恢复命令: agent-plugin-inventory restore ${res.backupTimestamp})`);
    }
    for (const r of res.results) {
      console.log(`  [${r.status.toUpperCase()}] ${r.targetAgent}: ${r.targetPath} -> ${r.message}`);
    }
    return;
  }

  if (parsed.command === 'restore') {
    const timestamp = parsed.positionals[0];
    if (!timestamp) {
      console.error('请提供备份时间戳，例如: agent-plugin-inventory restore 20261211-190500');
      process.exitCode = 1;
      return;
    }

    const manifest = previewBackupRestore(timestamp);
    console.log(`备份批次: ${manifest.timestamp} (创建于 ${manifest.createdAt})`);
    console.log(`备份目录: ${manifest.backupDir}`);
    console.log(`待恢复条目 (${manifest.entries.length}):`);
    for (const e of manifest.entries) {
      console.log(`  - [${e.entryType}] ${e.originalPath} <- ${e.backupPath}`);
    }

    if (parsed.flags['dry-run'] === true) {
      console.log('\n(DRY-RUN 模式：未修改任何文件)');
      return;
    }

    const confirmed =
      parsed.flags.yes === true
        ? true
        : await confirmPrompt(`\n确认恢复以上 ${manifest.entries.length} 项备份？`);
    if (!confirmed) {
      console.log('已取消恢复。');
      process.exitCode = 1;
      return;
    }

    const res = restoreFromBackup(timestamp, { dryRun: false });
    for (const r of res.results) {
      console.log(`  [${r.status.toUpperCase()}] ${r.originalPath} -> ${r.message}`);
    }
    return;
  }

  console.error(`未知命令: ${parsed.command}`);
  printHelp();
  process.exitCode = 1;
}

main().catch((err) => {
  console.error(`运行失败: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
});
