import fs from 'node:fs';
import path from 'node:path';
import type {
  AgentPathOverrides,
  BackupEntry,
  BackupManifest,
  UnifyAction,
  UnifyPlan,
} from '../types.js';
import {
  appendHistory,
  backupPathBeforeChange,
  formatBackupTimestamp,
  getBackupsRoot,
  writeBackupManifest,
} from '../utils/backup.js';
import { atomicWriteText, computeMcpConfigUpdate } from '../utils/config-writer.js';
import {
  assertSafePath,
  createDirectoryLink,
  resolveEnvPaths,
} from '../utils/fs-helpers.js';

export interface ApplyActionResult {
  actionId: string;
  kind: UnifyAction['kind'];
  targetPath: string;
  status: 'ok' | 'skipped' | 'error';
  message: string;
}

export interface ApplyPlanResult {
  backupTimestamp: string;
  backupDir: string;
  manifestPath?: string;
  results: ApplyActionResult[];
}

/**
 * Execute an approved UnifyPlan with mandatory pre-change backup, verification,
 * atomic rollback on link failure, and append-only history.jsonl logging.
 */
export function applyUnifyPlan(
  plan: UnifyPlan,
  options?: {
    overrides?: AgentPathOverrides;
    now?: Date;
  },
): ApplyPlanResult {
  const now = options?.now ?? new Date();
  const envPaths = resolveEnvPaths(options?.overrides);
  const stateDir = envPaths.stateDir;
  const timestamp = formatBackupTimestamp(now);
  const backupDir = path.join(getBackupsRoot(stateDir), timestamp);

  const executableActions = plan.actions.filter((a) => a.executable && a.enabled);
  const results: ApplyActionResult[] = [];
  const backupEntries: BackupEntry[] = [];

  if (executableActions.length === 0) {
    return {
      backupTimestamp: timestamp,
      backupDir,
      results: plan.actions.map((a) => ({
        actionId: a.id,
        kind: a.kind,
        targetPath: a.targetPath,
        status: 'skipped',
        message: a.executable ? '已在方案中禁用' : '非自动执行项（仅人工建议）',
      })),
    };
  }

  fs.mkdirSync(backupDir, { recursive: true });

  // Track already-backed-up config files in this batch (avoid overwriting the first clean backup if 2 MCPs share one file)
  const backedUpPaths = new Set<string>();

  for (const action of plan.actions) {
    if (!action.executable || !action.enabled) {
      results.push({
        actionId: action.id,
        kind: action.kind,
        targetPath: action.targetPath,
        status: 'skipped',
        message: action.executable ? '已在方案中禁用' : '非自动执行项（仅人工建议）',
      });
      continue;
    }

    try {
      assertSafePath(action.targetPath, action.kind);

      if (!fs.existsSync(action.targetPath)) {
        const msg = `目标路径不存在，跳过: ${action.targetPath}`;
        appendHistory(stateDir, {
          timestamp: new Date().toISOString(),
          action: action.kind,
          path: action.targetPath,
          result: 'skipped',
          detail: msg,
          backupDir,
        });
        results.push({
          actionId: action.id,
          kind: action.kind,
          targetPath: action.targetPath,
          status: 'skipped',
          message: msg,
        });
        continue;
      }

      // Mandatory backup BEFORE any delete/link/write
      let backupEntry: BackupEntry | undefined;
      if (!backedUpPaths.has(path.resolve(action.targetPath))) {
        backupEntry = backupPathBeforeChange({
          backupDir,
          actionId: action.id,
          originalPath: action.targetPath,
          backupRelativePath: action.backupRelativePath,
          operation: action.kind,
        });
        backupEntries.push(backupEntry);
        backedUpPaths.add(path.resolve(action.targetPath));
      }

      if (action.kind === 'link-skill') {
        if (!action.canonicalPath || !fs.existsSync(action.canonicalPath)) {
          throw new Error(`主副本路径不存在，取消替换软链接: ${action.canonicalPath}`);
        }
        assertSafePath(action.canonicalPath, '软链接目标');
        fs.rmSync(action.targetPath, { recursive: true, force: true });
        try {
          createDirectoryLink(action.canonicalPath, action.targetPath);
        } catch (linkErr) {
          // Automatic rollback if symlink/junction creation fails
          if (backupEntry && backupEntry.entryType === 'directory') {
            fs.cpSync(backupEntry.backupPath, action.targetPath, {
              recursive: true,
              verbatimSymlinks: true,
              force: true,
            });
          }
          throw linkErr;
        }
        const msg = `已备份并替换为软链接 -> ${action.canonicalPath}`;
        appendHistory(stateDir, {
          timestamp: new Date().toISOString(),
          action: action.kind,
          path: action.targetPath,
          result: 'ok',
          detail: msg,
          backupDir,
        });
        results.push({
          actionId: action.id,
          kind: action.kind,
          targetPath: action.targetPath,
          status: 'ok',
          message: msg,
        });
      } else if (action.kind === 'delete-duplicate') {
        fs.rmSync(action.targetPath, { recursive: true, force: true });
        const msg = `已备份并移除重复副本`;
        appendHistory(stateDir, {
          timestamp: new Date().toISOString(),
          action: action.kind,
          path: action.targetPath,
          result: 'ok',
          detail: msg,
          backupDir,
        });
        results.push({
          actionId: action.id,
          kind: action.kind,
          targetPath: action.targetPath,
          status: 'ok',
          message: msg,
        });
      } else if (action.kind === 'update-mcp-config') {
        const computed = computeMcpConfigUpdate(action);
        if (!computed.ok || computed.newContent === undefined) {
          throw new Error(computed.error ?? '计算配置更新失败');
        }
        atomicWriteText(action.targetPath, computed.newContent);
        const msg = `已备份并更新 MCP "${action.itemName}" 配置（保留原敏感密钥）`;
        appendHistory(stateDir, {
          timestamp: new Date().toISOString(),
          action: action.kind,
          path: action.targetPath,
          result: 'ok',
          detail: msg,
          backupDir,
        });
        results.push({
          actionId: action.id,
          kind: action.kind,
          targetPath: action.targetPath,
          status: 'ok',
          message: msg,
        });
      }
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      appendHistory(stateDir, {
        timestamp: new Date().toISOString(),
        action: action.kind,
        path: action.targetPath,
        result: 'error',
        detail: errMsg,
        backupDir,
      });
      results.push({
        actionId: action.id,
        kind: action.kind,
        targetPath: action.targetPath,
        status: 'error',
        message: errMsg,
      });
    }
  }

  let manifestPath: string | undefined;
  if (backupEntries.length > 0) {
    const manifest: BackupManifest = {
      schemaVersion: 1,
      timestamp,
      createdAt: now.toISOString(),
      backupDir,
      entries: backupEntries,
    };
    manifestPath = writeBackupManifest(manifest);
  }

  return {
    backupTimestamp: timestamp,
    backupDir,
    manifestPath,
    results,
  };
}
