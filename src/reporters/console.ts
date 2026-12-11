import type { InventoryItem, ScanReport, UnifyPlan } from '../types.js';
import { redactMcpSpec } from '../utils/redact.js';

export function sanitizeReportForJson(report: ScanReport): unknown {
  return {
    ...report,
    agents: report.agents.map((a) => ({
      ...a,
      items: a.items.map(sanitizeItem),
    })),
    items: report.items.map(sanitizeItem),
    sharedGroups: report.sharedGroups.map((g) => ({
      ...g,
      items: g.items.map(sanitizeItem),
    })),
    duplicates: report.duplicates.map((d) => ({
      ...d,
      items: d.items.map(sanitizeItem),
    })),
    mcpConflicts: report.mcpConflicts.map((c) => ({
      ...c,
      items: c.items.map(sanitizeItem),
    })),
  };
}

function sanitizeItem(item: InventoryItem): Record<string, unknown> {
  const { mcp, ...rest } = item;
  return mcp ? { ...rest, mcp: redactMcpSpec(mcp) } : { ...rest };
}

export function renderConsoleScanReport(report: ScanReport): string {
  const lines: string[] = [];

  lines.push('====================================================================');
  lines.push('  Agent 插件全家桶盘点报告 (agent-plugin-inventory)');
  lines.push('====================================================================');
  lines.push(`扫描时间: ${report.generatedAt} | 平台: ${report.platform}`);
  if (report.projectDir) {
    lines.push(`项目目录: ${report.projectDir}`);
  }
  lines.push(
    `已检测 Agent: ${report.summary.installedAgents}/${report.summary.totalAgentsSupported}` +
      ` | 条目总数: ${report.summary.totalItems}` +
      ` | 已共享: ${report.summary.sharedGroups}` +
      ` | 重复项: ${report.summary.duplicateGroups}` +
      ` | MCP 冲突: ${report.summary.mcpConflicts}` +
      ` | 健康问题: ${report.summary.healthIssues}`,
  );
  lines.push('');

  // 1. Agent detection status
  lines.push('【1. Agent 探测状态（按 Agent 分组）】');
  for (const ag of report.agents) {
    const status = ag.installed ? `已安装 (${ag.items.length} 项)` : '未安装 / 未找到';
    lines.push(`  - ${ag.displayName} [${ag.agent}]: ${status}`);
    if (ag.rootPaths.length > 0) {
      lines.push(`      路径: ${ag.rootPaths.join(' ; ')}`);
    }
    if (!ag.installed && ag.notes.length > 0) {
      lines.push(`      说明: ${ag.notes.join('; ')}`);
    }
    if (ag.items.length > 0) {
      for (const item of ag.items) {
        const flags: string[] = [];
        if (item.isSymlink) flags.push('软链');
        if (item.ownedBy) flags.push(`内嵌:${item.ownedBy}`);
        if (item.profiles && item.profiles.length > 0) {
          flags.push(`profiles:${item.profiles.join(',')}`);
        }
        if (item.bundledSkills && item.bundledSkills.length > 0) {
          flags.push(`含${item.bundledSkills.length}个Skill`);
        }
        const flagStr = flags.length > 0 ? ` (${flags.join(', ')})` : '';
        const modDate = item.lastModified ? item.lastModified.slice(0, 10) : '未知';
        const usedDate = item.lastUsed ? item.lastUsed.slice(0, 10) : '未知';
        const loc = item.installPath ?? item.configPath ?? '-';
        lines.push(
          `      * [${item.type}] ${item.name} | v=${item.version} | 来源=${item.source} | 修改=${modDate} | 使用=${usedDate}${flagStr}`,
        );
        lines.push(`        位置: ${loc}`);
      }
    }
  }
  lines.push('');

  // 2. Shared (already unified via symlinks)
  if (report.sharedGroups.length > 0) {
    lines.push(`【2. 已通过软链接统一共享 (${report.sharedGroups.length} 项，不计入重复)】`);
    for (const sg of report.sharedGroups) {
      lines.push(
        `  - [${sg.type}] ${sg.name} -> Agent: ${sg.agents.join(', ')} | 实体路径: ${sg.realPath}`,
      );
    }
    lines.push('');
  }

  // 3. Duplicates
  lines.push(`【3. 跨 Agent 重复清单 (${report.duplicates.length} 项)】`);
  if (report.duplicates.length === 0) {
    lines.push('  未检测到独立物理副本重复。');
  } else {
    for (const dup of report.duplicates) {
      const tag = dup.heterogeneousPlugin ? ' [异构插件-仅人工审查]' : '';
      lines.push(`  - [${dup.type}] ${dup.name}${tag}`);
      lines.push(`      涉及 Agent: ${dup.agents.join(', ')}`);
      for (const it of dup.items) {
        const mark = it.id === dup.recommendedKeepId ? ' [建议保留]' : ' [冗余副本]';
        lines.push(
          `      * ${it.agent}: v=${it.version} | ${it.installPath ?? it.configPath ?? '-'}${mark}`,
        );
      }
      lines.push(`      建议理由: ${dup.reason}`);
    }
  }
  lines.push('');

  // 4. MCP Conflicts
  lines.push(`【4. MCP Server 配置冲突 (${report.mcpConflicts.length} 项)】`);
  if (report.mcpConflicts.length === 0) {
    lines.push('  未检测到 MCP 配置冲突。');
  } else {
    for (const mc of report.mcpConflicts) {
      lines.push(`  - MCP: ${mc.name} (涉及: ${mc.agents.join(', ')})`);
      lines.push(`      推荐基准源: ${mc.recommendedSourceAgent}`);
      for (const d of mc.differences) {
        lines.push(`      差异 [${d.field}]: ${d.detail}`);
      }
      for (const [ag, missing] of Object.entries(mc.missingSensitiveKeysByAgent)) {
        lines.push(`      提示: ${ag} 缺少敏感字段 ${missing.join(', ')}（需人工补填）`);
      }
    }
  }
  lines.push('');

  // 5. Health Issues
  lines.push(`【5. 健康检查 (${report.healthIssues.length} 项)】`);
  if (report.healthIssues.length === 0) {
    lines.push('  所有已扫描配置均健康。');
  } else {
    for (const issue of report.healthIssues) {
      const icon = issue.severity === 'error' ? '[错误]' : '[警告]';
      lines.push(
        `  - ${icon} (${issue.agent}) ${issue.itemName}: ${issue.message}`,
      );
      if (issue.path) {
        lines.push(`      路径: ${issue.path}`);
      }
    }
  }

  return lines.join('\n');
}

export function renderConsoleUnifyPlan(plan: UnifyPlan, dryRun: boolean): string {
  const lines: string[] = [];
  lines.push('====================================================================');
  lines.push(
    dryRun
      ? '  一键统一方案预览 (DRY-RUN：严格只读，未修改任何文件)'
      : '  一键统一待执行清单',
  );
  lines.push('====================================================================');
  lines.push(`生成时间: ${plan.generatedAt}`);
  lines.push(`预计备份目录: ${plan.backupRootPreview}`);
  lines.push(
    `动作总数: ${plan.actions.length} | 自动执行: ${plan.actions.filter((a) => a.executable && a.enabled).length} | 仅建议: ${plan.actions.filter((a) => !a.executable || !a.enabled).length}`,
  );
  lines.push('');

  if (plan.warnings.length > 0) {
    lines.push('【注意事项】');
    for (const w of plan.warnings) {
      lines.push(`  ! ${w}`);
    }
    lines.push('');
  }

  if (plan.actions.length === 0) {
    lines.push('未发现需要执行的统一操作。');
    return lines.join('\n');
  }

  lines.push('【拟操作文件清单】');
  for (const act of plan.actions) {
    const mode = act.executable && act.enabled ? '自动' : '仅建议';
    lines.push(
      `  [${act.id}] (${mode}) <${act.kind}> ${act.itemName} @ ${act.targetAgent}`,
    );
    lines.push(`      目标路径: ${act.targetPath}`);
    if (act.canonicalPath) {
      lines.push(`      保留/基准: ${act.canonicalPath}`);
    }
    lines.push(`      备份路径: <backup>/${act.backupRelativePath}`);
    lines.push(`      说明: ${act.reason}`);
    if (act.diffPreview) {
      lines.push('      配置改动 Diff (敏感字段已脱敏):');
      for (const dl of act.diffPreview.split('\n')) {
        lines.push(`        ${dl}`);
      }
    }
  }

  return lines.join('\n');
}
