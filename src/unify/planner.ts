import path from 'node:path';
import type {
  AgentPathOverrides,
  ScanReport,
  UnifyAction,
  UnifyPlan,
} from '../types.js';
import { formatBackupTimestamp, getBackupsRoot } from '../utils/backup.js';
import { computeMcpConfigUpdate } from '../utils/config-writer.js';
import { resolveEnvPaths } from '../utils/fs-helpers.js';
import { splitSensitiveRecord } from '../utils/redact.js';

export function buildUnifyPlan(
  report: ScanReport,
  options?: {
    overrides?: AgentPathOverrides;
    now?: Date;
    duplicateMode?: 'link' | 'delete';
  },
): UnifyPlan {
  const now = options?.now ?? new Date();
  const envPaths = resolveEnvPaths(options?.overrides);
  const tsPreview = formatBackupTimestamp(now);
  const backupRootPreview = path.join(getBackupsRoot(envPaths.stateDir), tsPreview);
  const duplicateMode = options?.duplicateMode ?? 'link';

  const actions: UnifyAction[] = [];
  const warnings: string[] = [];
  let actionSeq = 1;

  // 1. Plan duplicate items (skills / commands / rules / plugins)
  for (const dup of report.duplicates) {
    const keepItem = dup.items.find((i) => i.id === dup.recommendedKeepId) ?? dup.items[0];
    const others = dup.items.filter((i) => i.id !== keepItem.id);

    for (const item of others) {
      const targetPath = item.installPath ?? item.configPath;
      if (!targetPath) {
        warnings.push(
          `重复项 ${dup.name} (${item.agent}) 缺少可定位路径，跳过自动方案生成`,
        );
        continue;
      }

      const safeName = sanitizeRelSegment(dup.normalizedName);
      const backupRel = path.join(
        item.agent,
        `${dup.type}s`,
        `${safeName}-${actionSeq}`,
      );

      if (dup.heterogeneousPlugin) {
        actions.push({
          id: `act-${actionSeq++}`,
          kind: 'manual-plugin-review',
          itemName: dup.name,
          itemType: dup.type,
          targetAgent: item.agent,
          targetPath,
          canonicalPath: keepItem.installPath ?? keepItem.configPath,
          backupRelativePath: backupRel,
          reason: `跨 Agent 异构插件重叠（建议保留 ${keepItem.agent}：${dup.reason}），不同 Agent 插件格式不兼容，不自动删改，请按需人工停用或卸载`,
          executable: false,
          enabled: false,
        });
        continue;
      }

      if (dup.type === 'skill' && duplicateMode === 'link' && keepItem.installPath) {
        actions.push({
          id: `act-${actionSeq++}`,
          kind: 'link-skill',
          itemName: dup.name,
          itemType: 'skill',
          targetAgent: item.agent,
          targetPath,
          canonicalPath: keepItem.installPath,
          backupRelativePath: backupRel,
          reason: `保留 ${keepItem.agent} 主副本（${dup.reason}），将 ${item.agent} 重复副本备份后替换为软链接/Junction 指向主副本`,
          executable: true,
          enabled: true,
        });
      } else {
        actions.push({
          id: `act-${actionSeq++}`,
          kind: 'delete-duplicate',
          itemName: dup.name,
          itemType: dup.type,
          targetAgent: item.agent,
          targetPath,
          canonicalPath: keepItem.installPath ?? keepItem.configPath,
          backupRelativePath: backupRel,
          reason: `保留 ${keepItem.agent} 主副本（${dup.reason}），备份后移除 ${item.agent} 多余副本`,
          executable: true,
          enabled: true,
        });
      }
    }
  }

  // 2. Plan MCP conflict unifications
  for (const conflict of report.mcpConflicts) {
    const sourceItem =
      conflict.items.find((i) => i.id === conflict.recommendedSourceId) ?? conflict.items[0];
    if (!sourceItem.mcp) continue;

    const srcSpec = sourceItem.mcp;
    const srcEnvSplit = splitSensitiveRecord(srcSpec.env);
    const srcHeaderSplit = splitSensitiveRecord(srcSpec.headers);

    for (const targetItem of conflict.items) {
      if (targetItem.id === sourceItem.id) continue;
      if (!targetItem.configPath || !targetItem.mcp) continue;

      const safeFile = sanitizeRelSegment(path.basename(targetItem.configPath));
      const backupRel = path.join(
        targetItem.agent,
        'configs',
        `${actionSeq}-${safeFile}`,
      );

      if (targetItem.ownedBy) {
        warnings.push(
          `MCP "${conflict.name}" 在 ${targetItem.agent} 属于插件内嵌配置 (${targetItem.ownedBy})，为避免破坏插件包不自动改写 ${targetItem.configPath}`,
        );
        continue;
      }

      const missingSensitiveEnvKeys = srcEnvSplit.sensitiveKeys.filter(
        (k) => !targetItem.mcp?.env || !(k in targetItem.mcp.env),
      );
      const missingSensitiveHeaderKeys = srcHeaderSplit.sensitiveKeys.filter(
        (k) => !targetItem.mcp?.headers || !(k in targetItem.mcp.headers),
      );

      const configFormat = targetItem.mcp.configFormat ?? 'json';
      const configKey = targetItem.mcp.configKey ?? targetItem.name;

      const draftAction: UnifyAction = {
        id: `act-${actionSeq++}`,
        kind: 'update-mcp-config',
        itemName: conflict.name,
        itemType: 'mcp',
        targetAgent: targetItem.agent,
        targetPath: targetItem.configPath,
        canonicalPath: sourceItem.configPath,
        backupRelativePath: backupRel,
        reason: `以 ${sourceItem.agent} 的 "${conflict.name}" 配置为基准统一 ${targetItem.agent}（保留目标原有敏感密钥）`,
        executable: true,
        mcpWriteSpec: {
          configFormat,
          configKey,
          transport: srcSpec.transport,
          ...(srcSpec.command !== undefined ? { command: srcSpec.command } : {}),
          ...(srcSpec.args !== undefined ? { args: srcSpec.args } : {}),
          ...(srcSpec.url !== undefined ? { url: srcSpec.url } : {}),
          nonSensitiveEnv: srcEnvSplit.nonSensitive,
          nonSensitiveHeaders: srcHeaderSplit.nonSensitive,
          missingSensitiveEnvKeys,
          missingSensitiveHeaderKeys,
        },
        enabled: true,
      };

      const preview = computeMcpConfigUpdate(draftAction);
      if (!preview.ok) {
        draftAction.executable = false;
        draftAction.enabled = false;
        draftAction.reason = `${draftAction.reason}；无法自动改写：${preview.error}`;
        warnings.push(`MCP "${conflict.name}" (${targetItem.agent}): ${preview.error}`);
      } else {
        draftAction.diffPreview = preview.redactedDiff;
      }

      if (missingSensitiveEnvKeys.length > 0 || missingSensitiveHeaderKeys.length > 0) {
        const missingList = [
          ...missingSensitiveEnvKeys.map((k) => `env.${k}`),
          ...missingSensitiveHeaderKeys.map((k) => `headers.${k}`),
        ];
        warnings.push(
          `MCP "${conflict.name}" 在 ${targetItem.agent} 缺少敏感字段 [${missingList.join(', ')}]，执行统一后需手动补填（工具绝不将明文密钥写入方案文件）`,
        );
      }

      actions.push(draftAction);
    }
  }

  return {
    schemaVersion: 1,
    generatedAt: now.toISOString(),
    backupRootPreview,
    actions,
    warnings,
  };
}

export function renderUnifyPlanMarkdown(plan: UnifyPlan): string {
  const lines: string[] = [];
  lines.push('# Agent 插件一键统一方案（Unify Plan）');
  lines.push('');
  lines.push(`- 生成时间：\`${plan.generatedAt}\``);
  lines.push(`- 预计备份目录：\`${plan.backupRootPreview}\``);
  lines.push(`- 动作总数：**${plan.actions.length}**（可执行自动操作：${plan.actions.filter((a) => a.executable && a.enabled).length}）`);
  lines.push('');

  if (plan.warnings.length > 0) {
    lines.push('## 注意事项与人工提示');
    for (const w of plan.warnings) {
      lines.push(`- ${w}`);
    }
    lines.push('');
  }

  if (plan.actions.length === 0) {
    lines.push('当前没有检测到需要统一的重复项或 MCP 配置冲突。');
    lines.push('');
    return lines.join('\n');
  }

  lines.push('## 拟执行动作清单');
  lines.push('');
  lines.push('| ID | 动作 | 名称 | 目标 Agent | 目标路径 | 自动执行 | 说明 |');
  lines.push('| :--- | :--- | :--- | :--- | :--- | :--- | :--- |');
  for (const act of plan.actions) {
    lines.push(
      `| ${act.id} | \`${act.kind}\` | ${escapeMd(act.itemName)} | ${act.targetAgent} | \`${escapeMd(act.targetPath)}\` | ${act.executable && act.enabled ? '是' : '否（仅建议）'} | ${escapeMd(act.reason)} |`,
    );
  }
  lines.push('');

  const mcpActions = plan.actions.filter((a) => a.kind === 'update-mcp-config' && a.diffPreview);
  if (mcpActions.length > 0) {
    lines.push('## MCP 配置改动预览（敏感字段已脱敏）');
    lines.push('');
    for (const act of mcpActions) {
      lines.push(`### ${act.id}：${act.itemName}（${act.targetAgent}）`);
      lines.push(`- 配置文件：\`${act.targetPath}\``);
      lines.push(`- 备份相对路径：\`${act.backupRelativePath}\``);
      if (act.mcpWriteSpec) {
        const missing = [
          ...act.mcpWriteSpec.missingSensitiveEnvKeys.map((k) => `env.${k}`),
          ...act.mcpWriteSpec.missingSensitiveHeaderKeys.map((k) => `headers.${k}`),
        ];
        if (missing.length > 0) {
          lines.push(`- 需人工补填的敏感键：\`${missing.join(', ')}\``);
        }
      }
      lines.push('');
      lines.push('```diff');
      lines.push(act.diffPreview ?? '');
      lines.push('```');
      lines.push('');
    }
  }

  return lines.join('\n');
}

function sanitizeRelSegment(input: string): string {
  return input.replace(/[^a-zA-Z0-9._-]/g, '_');
}

function escapeMd(text: string): string {
  return text.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}
