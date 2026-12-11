import type { InventoryItem, ScanReport, UnifyPlan } from '../types.js';
import { renderUnifyPlanMarkdown } from '../unify/planner.js';

export function renderMarkdownReport(report: ScanReport, plan?: UnifyPlan): string {
  const lines: string[] = [];

  lines.push('# Agent 插件全家桶盘点报告');
  lines.push('');
  lines.push(`- **生成时间**：\`${report.generatedAt}\``);
  lines.push(`- **运行平台**：\`${report.platform}\``);
  if (report.projectDir) {
    lines.push(`- **叠加项目目录**：\`${report.projectDir}\``);
  }
  lines.push(
    `- **扫描总览**：已探测 Agent **${report.summary.installedAgents}/${report.summary.totalAgentsSupported}**，共发现 **${report.summary.totalItems}** 项（已共享 **${report.summary.sharedGroups}** 组，重复 **${report.summary.duplicateGroups}** 组，MCP 冲突 **${report.summary.mcpConflicts}** 组，健康问题 **${report.summary.healthIssues}** 项）`,
  );
  lines.push('');

  // Section 1: Agent installation matrix
  lines.push('## 1. Agent 探测状态');
  lines.push('');
  lines.push('| Agent | 状态 | 条目数 | 探测路径 | 备注 |');
  lines.push('| :--- | :--- | ---: | :--- | :--- |');
  for (const ag of report.agents) {
    const status = ag.installed ? '已安装' : '未安装 / 未找到';
    const roots = ag.rootPaths.length > 0 ? ag.rootPaths.map((p) => `\`${p}\``).join('<br>') : '-';
    const note = ag.notes.length > 0 ? escapeMd(ag.notes.join('; ')) : '-';
    lines.push(`| ${ag.displayName} (\`${ag.agent}\`) | ${status} | ${ag.items.length} | ${roots} | ${note} |`);
  }
  lines.push('');

  // Section 2: Grouped by Agent
  lines.push('## 2. 按 Agent 分组清单');
  lines.push('');
  for (const ag of report.agents) {
    if (!ag.installed) continue;
    lines.push(`### ${ag.displayName}（${ag.items.length} 项）`);
    lines.push('');
    if (ag.items.length === 0) {
      lines.push('_未发现插件、Skill 或 MCP 配置。_');
      lines.push('');
      continue;
    }
    lines.push('| 名称 | 类型 | 来源 | 版本 | 最后修改 | 最后使用 | 路径 / 配置文件 | 备注 |');
    lines.push('| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |');
    for (const item of ag.items) {
      const mod = item.lastModified ? item.lastModified.slice(0, 10) : '未知';
      const used = item.lastUsed ? item.lastUsed.slice(0, 10) : '未知';
      const loc = item.installPath ?? item.configPath ?? '-';
      const note = buildItemNotes(item);
      lines.push(
        `| ${escapeMd(item.name)} | \`${item.type}\` | ${item.source} | ${escapeMd(item.version)} | ${mod} | ${used} | \`${escapeMd(loc)}\` | ${escapeMd(note)} |`,
      );
    }
    lines.push('');
  }

  // Section 3: Aggregated by Name
  lines.push('## 3. 按名称汇总总表');
  lines.push('');
  const byName = new Map<string, InventoryItem[]>();
  for (const item of report.items) {
    const k = `${item.type}::${item.normalizedName}`;
    const list = byName.get(k) ?? [];
    list.push(item);
    byName.set(k, list);
  }
  if (byName.size === 0) {
    lines.push('_无盘点条目。_');
  } else {
    lines.push('| 名称 | 类型 | 所在 Agent | 版本列表 | 状态 |');
    lines.push('| :--- | :--- | :--- | :--- | :--- |');
    const dupKeys = new Set(report.duplicates.map((d) => `${d.type}::${d.normalizedName}`));
    const sharedKeys = new Set(report.sharedGroups.map((s) => `${s.type}::${s.normalizedName}`));
    const conflictNames = new Set(report.mcpConflicts.map((c) => `mcp::${c.normalizedName}`));

    for (const [key, list] of [...byName.entries()].sort(([a], [b]) => a.localeCompare(b))) {
      const agents = [...new Set(list.map((i) => i.agent))].join(', ');
      const versions = [...new Set(list.map((i) => i.version))].join(', ');
      let state = '正常';
      if (conflictNames.has(key)) state = 'MCP 冲突';
      else if (dupKeys.has(key)) state = '重复副本';
      else if (sharedKeys.has(key)) state = '已共享（软链）';
      lines.push(
        `| ${escapeMd(list[0].name)} | \`${list[0].type}\` | ${agents} | ${escapeMd(versions)} | ${state} |`,
      );
    }
  }
  lines.push('');

  // Section 4: Already shared
  if (report.sharedGroups.length > 0) {
    lines.push('## 4. 已共享（软链接统一，不计入重复）');
    lines.push('');
    lines.push('| 名称 | 类型 | 共享 Agent | 物理路径 |');
    lines.push('| :--- | :--- | :--- | :--- |');
    for (const sg of report.sharedGroups) {
      lines.push(
        `| ${escapeMd(sg.name)} | \`${sg.type}\` | ${sg.agents.join(', ')} | \`${escapeMd(sg.realPath)}\` |`,
      );
    }
    lines.push('');
  }

  // Section 5: Duplicates
  lines.push('## 5. 重复清单');
  lines.push('');
  if (report.duplicates.length === 0) {
    lines.push('未检测到跨 Agent 独立物理副本重复。');
    lines.push('');
  } else {
    lines.push('| 名称 | 类型 | 所在 Agent | 各自版本与路径 | 建议保留 | 理由 |');
    lines.push('| :--- | :--- | :--- | :--- | :--- | :--- |');
    for (const dup of report.duplicates) {
      const detail = dup.items
        .map((i) => `${i.agent} (${i.version}): \`${i.installPath ?? i.configPath ?? '-'}\``)
        .join('<br>');
      lines.push(
        `| ${escapeMd(dup.name)} | \`${dup.type}\` | ${dup.agents.join(', ')} | ${detail} | **${dup.recommendedKeepAgent}** | ${escapeMd(dup.reason)} |`,
      );
    }
    lines.push('');
  }

  // Section 6: MCP Conflicts
  lines.push('## 6. MCP Server 冲突清单（敏感字段已脱敏）');
  lines.push('');
  if (report.mcpConflicts.length === 0) {
    lines.push('未检测到 MCP 配置冲突。');
    lines.push('');
  } else {
    for (const mc of report.mcpConflicts) {
      lines.push(`### MCP: ${mc.name}`);
      lines.push(`- 涉及 Agent：${mc.agents.join(', ')}`);
      lines.push(`- 推荐基准源：**${mc.recommendedSourceAgent}**`);
      lines.push('- 检测到的差异：');
      for (const d of mc.differences) {
        lines.push(`  - **${d.field}**：${d.detail}`);
      }
      lines.push('- 统一后配置（脱敏预览）：');
      lines.push('');
      lines.push('```json');
      lines.push(JSON.stringify(mc.unifiedRedacted, null, 2));
      lines.push('```');
      lines.push('');
    }
  }

  // Section 7: Health Checks
  lines.push('## 7. 健康检查');
  lines.push('');
  if (report.healthIssues.length === 0) {
    lines.push('所有已扫描项均未发现健康问题。');
    lines.push('');
  } else {
    lines.push('| 级别 | 类型码 | Agent | 名称 | 说明 | 路径 |');
    lines.push('| :--- | :--- | :--- | :--- | :--- | :--- |');
    for (const issue of report.healthIssues) {
      lines.push(
        `| ${issue.severity} | \`${issue.code}\` | ${issue.agent} | ${escapeMd(issue.itemName)} | ${escapeMd(issue.message)} | ${issue.path ? `\`${escapeMd(issue.path)}\`` : '-'} |`,
      );
    }
    lines.push('');
  }

  // Optional Section 8: Unify Plan preview
  if (plan) {
    lines.push('---');
    lines.push('');
    lines.push(renderUnifyPlanMarkdown(plan));
  }

  return lines.join('\n');
}

function buildItemNotes(item: InventoryItem): string {
  const parts: string[] = [];
  if (item.isSymlink) parts.push(`软链 -> ${item.symlinkTarget ?? ''}`);
  if (item.ownedBy) parts.push(`内嵌于 ${item.ownedBy}`);
  if (item.profiles && item.profiles.length > 0) parts.push(`Profiles: ${item.profiles.join(', ')}`);
  if (item.bundledSkills && item.bundledSkills.length > 0) {
    parts.push(`内含 ${item.bundledSkills.length} 个 Skill`);
  }
  if (item.notes && item.notes.length > 0) parts.push(...item.notes);
  return parts.length > 0 ? parts.join('; ') : '-';
}

function escapeMd(text: string): string {
  return text.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}
