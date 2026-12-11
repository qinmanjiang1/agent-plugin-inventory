import fs from 'node:fs';
import path from 'node:path';
import type { AgentPathOverrides, BackupManifest } from '../types.js';
import { appendHistory, readBackupManifest } from '../utils/backup.js';
import { assertSafePath, createDirectoryLink, resolveEnvPaths } from '../utils/fs-helpers.js';

export interface RestoreEntryResult {
  originalPath: string;
  backupPath: string;
  status: 'ok' | 'dry-run' | 'error';
  message: string;
}

export interface RestoreResult {
  timestamp: string;
  backupDir: string;
  dryRun: boolean;
  results: RestoreEntryResult[];
}

export function previewBackupRestore(
  timestamp: string,
  options?: { overrides?: AgentPathOverrides },
): BackupManifest {
  const envPaths = resolveEnvPaths(options?.overrides);
  return readBackupManifest(envPaths.stateDir, timestamp);
}

export function restoreFromBackup(
  timestamp: string,
  options?: { overrides?: AgentPathOverrides; dryRun?: boolean },
): RestoreResult {
  const envPaths = resolveEnvPaths(options?.overrides);
  const stateDir = envPaths.stateDir;
  const manifest = readBackupManifest(stateDir, timestamp);
  const dryRun = options?.dryRun ?? false;
  const results: RestoreEntryResult[] = [];

  for (const entry of manifest.entries) {
    if (dryRun) {
      results.push({
        originalPath: entry.originalPath,
        backupPath: entry.backupPath,
        status: 'dry-run',
        message: `将从 ${entry.backupPath} 还原 (${entry.entryType}) 到 ${entry.originalPath}`,
      });
      continue;
    }

    try {
      assertSafePath(entry.originalPath, '恢复备份');
      if (!fs.existsSync(entry.backupPath)) {
        throw new Error(`备份文件缺失: ${entry.backupPath}`);
      }

      // Remove current file/symlink/dir at originalPath
      try {
        fs.lstatSync(entry.originalPath);
        fs.rmSync(entry.originalPath, { recursive: true, force: true });
      } catch {
        // does not exist
      }

      fs.mkdirSync(path.dirname(entry.originalPath), { recursive: true });

      if (entry.entryType === 'file') {
        fs.copyFileSync(entry.backupPath, entry.originalPath);
      } else if (entry.entryType === 'directory') {
        fs.cpSync(entry.backupPath, entry.originalPath, {
          recursive: true,
          verbatimSymlinks: true,
          force: true,
        });
      } else if (entry.entryType === 'symlink' && entry.originalSymlinkTarget) {
        createDirectoryLink(entry.originalSymlinkTarget, entry.originalPath);
      }

      const msg = `已从备份还原 (${entry.entryType})`;
      appendHistory(stateDir, {
        timestamp: new Date().toISOString(),
        action: 'restore',
        path: entry.originalPath,
        result: 'ok',
        detail: msg,
        backupDir: manifest.backupDir,
      });
      results.push({
        originalPath: entry.originalPath,
        backupPath: entry.backupPath,
        status: 'ok',
        message: msg,
      });
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      appendHistory(stateDir, {
        timestamp: new Date().toISOString(),
        action: 'restore',
        path: entry.originalPath,
        result: 'error',
        detail: errMsg,
        backupDir: manifest.backupDir,
      });
      results.push({
        originalPath: entry.originalPath,
        backupPath: entry.backupPath,
        status: 'error',
        message: errMsg,
      });
    }
  }

  return {
    timestamp,
    backupDir: manifest.backupDir,
    dryRun,
    results,
  };
}
