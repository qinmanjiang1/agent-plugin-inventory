import fs from 'node:fs';
import path from 'node:path';
import type {
  AgentId,
  AgentPathOverrides,
  BackupEntry,
  BackupManifest,
  InventoryItem,
  ScanReport,
} from '../types.js';
import {
  appendHistory,
  backupPathBeforeChange,
  formatBackupTimestamp,
  getBackupsRoot,
  writeBackupManifest,
} from '../utils/backup.js';
import {
  assertSafePath,
  createDirectoryLink,
  inspectLink,
  normalizeName,
  normalizeRealPath,
  resolveEnvPaths,
  type ResolvedEnvPaths,
} from '../utils/fs-helpers.js';

export interface SkillSyncTargetPlan {
  targetAgent: AgentId;
  targetPath: string;
  status: 'create-link' | 'replace-with-link' | 'already-synced';
  willBackup: boolean;
  reason: string;
}

export interface SkillSyncPlan {
  skillName: string;
  normalizedName: string;
  sourceAgent: AgentId;
  sourcePath: string;
  sourceRealPath: string;
  targets: SkillSyncTargetPlan[];
}

export interface SkillSyncResult {
  skillName: string;
  backupTimestamp?: string;
  backupDir?: string;
  results: Array<{
    targetAgent: AgentId;
    targetPath: string;
    status: 'ok' | 'skipped' | 'error';
    message: string;
  }>;
}

export function getAgentSkillsDir(agent: AgentId, envPaths: ResolvedEnvPaths): string {
  switch (agent) {
    case 'claude-code':
      return path.join(envPaths.claudeDir, 'skills');
    case 'codex':
      return path.join(envPaths.codexDir, 'skills');
    case 'dsh':
      return path.join(envPaths.dshDir, 'skills');
    case 'antigravity':
      return path.join(envPaths.geminiDir, 'config', 'skills');
    case 'cursor':
      return path.join(envPaths.cursorDir, 'skills');
    case 'windsurf':
      return path.join(envPaths.windsurfDir, 'skills');
    case 'gemini-cli':
      return path.join(envPaths.geminiDir, 'skills');
    case 'opencode':
      return path.join(envPaths.opencodeDir, 'skills');
    case 'cline':
      return path.join(envPaths.clineDir, 'skills');
    case 'shared':
      return path.join(envPaths.sharedAgentsDir, 'skills');
  }
}

export function buildSkillSyncPlan(
  report: ScanReport,
  skillName: string,
  targetAgents: AgentId[],
  options?: { overrides?: AgentPathOverrides; sourceAgent?: AgentId },
): SkillSyncPlan {
  const envPaths = resolveEnvPaths(options?.overrides);
  const norm = normalizeName(skillName);

  const candidates = report.items.filter(
    (item) =>
      item.type === 'skill' &&
      !item.ownedBy &&
      item.installPath &&
      (item.normalizedName === norm || item.name.toLowerCase() === skillName.trim().toLowerCase()),
  );

  if (candidates.length === 0) {
    throw new Error(`未在已扫描的 Agent 中找到 Skill: ${skillName}`);
  }

  let source: InventoryItem | undefined;
  if (options?.sourceAgent) {
    source = candidates.find((c) => c.agent === options.sourceAgent);
  }
  if (!source) {
    // Prefer shared pool first, then non-symlink physical copy, then newest mtime
    source = [...candidates].sort((a, b) => {
      const aShared = a.agent === 'shared' ? 0 : 1;
      const bShared = b.agent === 'shared' ? 0 : 1;
      if (aShared !== bShared) return aShared - bShared;
      const aSym = a.isSymlink ? 1 : 0;
      const bSym = b.isSymlink ? 1 : 0;
      if (aSym !== bSym) return aSym - bSym;
      const aMs = a.lastModified ? Date.parse(a.lastModified) : 0;
      const bMs = b.lastModified ? Date.parse(b.lastModified) : 0;
      return bMs - aMs;
    })[0];
  }

  const sourcePath = source.installPath!;
  const sourceLink = inspectLink(sourcePath);
  if (!sourceLink.exists || !sourceLink.targetExists || !sourceLink.realPath) {
    throw new Error(`源 Skill 路径无效: ${sourcePath}`);
  }

  const folderName = path.basename(sourcePath);
  const uniqueTargets = [...new Set(targetAgents)];
  const targets: SkillSyncTargetPlan[] = [];

  for (const targetAgent of uniqueTargets) {
    const skillsRoot = getAgentSkillsDir(targetAgent, envPaths);
    const targetPath = path.join(skillsRoot, folderName);
    const targetLink = inspectLink(targetPath);

    if (
      targetLink.exists &&
      targetLink.realPath &&
      normalizeRealPath(targetLink.realPath) === normalizeRealPath(sourceLink.realPath)
    ) {
      targets.push({
        targetAgent,
        targetPath,
        status: 'already-synced',
        willBackup: false,
        reason: '已指向同一物理实体目录，无需重复同步',
      });
    } else if (targetLink.exists) {
      targets.push({
        targetAgent,
        targetPath,
        status: 'replace-with-link',
        willBackup: true,
        reason: '目标位置已有同名目录，将先完整备份后替换为软链接/Junction',
      });
    } else {
      targets.push({
        targetAgent,
        targetPath,
        status: 'create-link',
        willBackup: false,
        reason: `将在 ${targetAgent} 创建软链接/Junction 指向源 Skill`,
      });
    }
  }

  return {
    skillName: source.name,
    normalizedName: source.normalizedName,
    sourceAgent: source.agent,
    sourcePath,
    sourceRealPath: fs.realpathSync(sourcePath),
    targets,
  };
}

export function applySkillSyncPlan(
  plan: SkillSyncPlan,
  options?: { overrides?: AgentPathOverrides; now?: Date },
): SkillSyncResult {
  const now = options?.now ?? new Date();
  const envPaths = resolveEnvPaths(options?.overrides);
  const stateDir = envPaths.stateDir;
  const timestamp = formatBackupTimestamp(now);
  const backupDir = path.join(getBackupsRoot(stateDir), timestamp);
  const backupEntries: BackupEntry[] = [];
  const results: SkillSyncResult['results'] = [];

  assertSafePath(plan.sourceRealPath, '跨 Agent 同步源');

  for (let i = 0; i < plan.targets.length; i++) {
    const t = plan.targets[i];
    if (t.status === 'already-synced') {
      results.push({
        targetAgent: t.targetAgent,
        targetPath: t.targetPath,
        status: 'skipped',
        message: t.reason,
      });
      continue;
    }

    try {
      assertSafePath(t.targetPath, '同步 Skill');
      fs.mkdirSync(path.dirname(t.targetPath), { recursive: true });

      let backupEntry: BackupEntry | undefined;
      if (t.willBackup && inspectLink(t.targetPath).exists) {
        fs.mkdirSync(backupDir, { recursive: true });
        backupEntry = backupPathBeforeChange({
          backupDir,
          actionId: `sync-${i + 1}`,
          originalPath: t.targetPath,
          backupRelativePath: path.join(
            t.targetAgent,
            'sync-skills',
            `${plan.normalizedName}-${i + 1}`,
          ),
          operation: 'link-skill',
        });
        backupEntries.push(backupEntry);
        fs.rmSync(t.targetPath, { recursive: true, force: true });
      }

      try {
        createDirectoryLink(plan.sourceRealPath, t.targetPath);
      } catch (err) {
        if (backupEntry && backupEntry.entryType === 'directory') {
          fs.cpSync(backupEntry.backupPath, t.targetPath, {
            recursive: true,
            verbatimSymlinks: true,
            force: true,
          });
        }
        throw err;
      }

      const msg = `已同步软链接 -> ${plan.sourceRealPath}`;
      appendHistory(stateDir, {
        timestamp: new Date().toISOString(),
        action: 'sync-skill',
        path: t.targetPath,
        result: 'ok',
        detail: msg,
        ...(backupEntry ? { backupDir } : {}),
      });
      results.push({
        targetAgent: t.targetAgent,
        targetPath: t.targetPath,
        status: 'ok',
        message: msg,
      });
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      appendHistory(stateDir, {
        timestamp: new Date().toISOString(),
        action: 'sync-skill',
        path: t.targetPath,
        result: 'error',
        detail: errMsg,
      });
      results.push({
        targetAgent: t.targetAgent,
        targetPath: t.targetPath,
        status: 'error',
        message: errMsg,
      });
    }
  }

  let hasBackup = false;
  if (backupEntries.length > 0) {
    const manifest: BackupManifest = {
      schemaVersion: 1,
      timestamp,
      createdAt: now.toISOString(),
      backupDir,
      entries: backupEntries,
    };
    writeBackupManifest(manifest);
    hasBackup = true;
  }

  return {
    skillName: plan.skillName,
    ...(hasBackup ? { backupTimestamp: timestamp, backupDir } : {}),
    results,
  };
}
