import path from 'node:path';
import type {
  AgentScanResult,
  HealthIssue,
  InventoryItem,
  ScanOptions,
} from '../types.js';
import { checkMcpLaunchability } from '../utils/command-check.js';
import { inspectLink, pathExists } from '../utils/fs-helpers.js';

const DEFAULT_STALE_DAYS = 90;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

export function analyzeHealth(
  agentResults: AgentScanResult[],
  allItems: InventoryItem[],
  options?: ScanOptions,
): HealthIssue[] {
  const issues: HealthIssue[] = [];
  const nowMs = (options?.now ?? new Date()).getTime();
  const staleDays = options?.staleDays ?? DEFAULT_STALE_DAYS;
  const staleThresholdMs = staleDays * MS_PER_DAY;

  // Build set of realPaths actively referenced via symlinks from other agents
  const symlinkReferencedRealPaths = new Set<string>();
  for (const item of allItems) {
    if (item.isSymlink && item.realPath) {
      symlinkReferencedRealPaths.add(item.realPath);
    }
  }

  // 1. Parse errors -> broken-config ("坏掉")
  for (const agentRes of agentResults) {
    for (const err of agentRes.parseErrors) {
      issues.push({
        id: `health:broken:${agentRes.agent}:${err.configPath}`,
        code: 'broken-config',
        severity: 'error',
        agent: agentRes.agent,
        itemName: path.basename(err.configPath),
        path: err.configPath,
        message: `坏掉：${err.format.toUpperCase()} 配置解析失败 (${err.message})`,
      });
    }
  }

  // 2. Per-item health checks
  for (const item of allItems) {
    // 2a. Broken symlink or missing local installPath -> invalid-path ("路径失效")
    if (item.installPath) {
      const linkInfo = inspectLink(item.installPath);
      if (linkInfo.isSymlink && !linkInfo.targetExists) {
        issues.push({
          id: `health:invalid-path:${item.id}`,
          code: 'invalid-path',
          severity: 'error',
          agent: item.agent,
          itemId: item.id,
          itemName: item.name,
          itemType: item.type,
          path: item.installPath,
          message: `路径失效：软链接目标不存在 (${item.symlinkTarget ?? '未知目标'})`,
        });
      } else if (!pathExists(item.installPath)) {
        issues.push({
          id: `health:invalid-path:${item.id}`,
          code: 'invalid-path',
          severity: 'error',
          agent: item.agent,
          itemId: item.id,
          itemName: item.name,
          itemType: item.type,
          path: item.installPath,
          message: `路径失效：声明的本地路径不存在 (${item.installPath})`,
        });
      }
    }

    // 2b. MCP static launchability -> cannot-start ("无法启动")
    if (item.type === 'mcp' && item.mcp) {
      const configDir = item.configPath ? path.dirname(item.configPath) : undefined;
      const check = checkMcpLaunchability(item.mcp, configDir, options?.pathEnv);
      if (!check.ok) {
        issues.push({
          id: `health:cannot-start:${item.id}`,
          code: 'cannot-start',
          severity: 'error',
          agent: item.agent,
          itemId: item.id,
          itemName: item.name,
          itemType: item.type,
          path: item.configPath,
          message: `无法启动：${check.reason ?? '命令或脚本不可用'}`,
        });
      }
    }

    // 2c. Multi-profile version drift (e.g. DSH desktop vs acp)
    if (item.profileVersions) {
      const uniqueVers = new Set(Object.values(item.profileVersions));
      if (uniqueVers.size > 1) {
        const detail = Object.entries(item.profileVersions)
          .map(([p, v]) => `${p}=${v}`)
          .join(', ');
        issues.push({
          id: `health:profile-drift:${item.id}`,
          code: 'profile-version-drift',
          severity: 'warning',
          agent: item.agent,
          itemId: item.id,
          itemName: item.name,
          itemType: item.type,
          path: item.configPath,
          message: `同 Agent 多 Profile 版本不一致 (${detail})`,
        });
      }
    }

    // 2d. Stale 90d ("长期未用") - exclude builtin items
    if (item.source !== 'builtin' && !item.ownedBy) {
      const lastModMs = item.lastModified ? Date.parse(item.lastModified) : Number.NaN;
      const lastUsedMs = item.lastUsed ? Date.parse(item.lastUsed) : Number.NaN;
      const isOldMod = !Number.isNaN(lastModMs) && nowMs - lastModMs >= staleThresholdMs;
      const isOldOrUnknownUse =
        Number.isNaN(lastUsedMs) || nowMs - lastUsedMs >= staleThresholdMs;

      // Consider an item actively referenced if:
      // - It's explicitly enabled in a config file (plugins/MCP with isReferenced=true), OR
      // - It's a shared pool skill actively symlinked by another agent.
      const explicitlyReferenced =
        item.type === 'skill' || item.type === 'command' || item.type === 'rule'
          ? Boolean(item.realPath && symlinkReferencedRealPaths.has(item.realPath))
          : item.isReferenced;

      if (isOldMod && isOldOrUnknownUse && !explicitlyReferenced) {
        const daysAgo = Math.floor((nowMs - lastModMs) / MS_PER_DAY);
        issues.push({
          id: `health:stale:${item.id}`,
          code: 'stale-90d',
          severity: 'warning',
          agent: item.agent,
          itemId: item.id,
          itemName: item.name,
          itemType: item.type,
          path: item.installPath ?? item.configPath,
          message: `长期未用：已 ${daysAgo} 天未修改且未被显式引用/启用`,
        });
      }
    }
  }

  return issues;
}
