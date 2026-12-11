import fs from 'node:fs';
import path from 'node:path';
import type { BackupEntry, BackupManifest, HistoryEntry, UnifyActionKind } from '../types.js';
import { assertSafePath } from './fs-helpers.js';

export function formatBackupTimestamp(date = new Date()): string {
  const pad = (n: number): string => String(n).padStart(2, '0');
  return [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
    '-',
    pad(date.getHours()),
    pad(date.getMinutes()),
    pad(date.getSeconds()),
  ].join('');
}

export function getBackupsRoot(stateDir: string): string {
  return path.join(stateDir, 'backups');
}

export function getHistoryFilePath(stateDir: string): string {
  return path.join(stateDir, 'history.jsonl');
}

export function appendHistory(stateDir: string, entry: HistoryEntry): void {
  fs.mkdirSync(stateDir, { recursive: true });
  const historyPath = getHistoryFilePath(stateDir);
  assertSafePath(historyPath, '写入操作日志');
  fs.appendFileSync(historyPath, `${JSON.stringify(entry)}\n`, 'utf8');
}

/**
 * Backup a file, directory, or symlink before modifying/removing it.
 * Verifies the backup exists on disk before returning.
 */
export function backupPathBeforeChange(params: {
  backupDir: string;
  actionId: string;
  originalPath: string;
  backupRelativePath: string;
  operation: UnifyActionKind;
}): BackupEntry {
  assertSafePath(params.originalPath, '备份');
  const destPath = path.join(params.backupDir, params.backupRelativePath);
  assertSafePath(destPath, '写入备份');

  fs.mkdirSync(path.dirname(destPath), { recursive: true });

  const lst = fs.lstatSync(params.originalPath);
  if (lst.isSymbolicLink()) {
    const target = fs.readlinkSync(params.originalPath);
    const metaFile = `${destPath}.symlink.json`;
    fs.writeFileSync(
      metaFile,
      JSON.stringify({ originalPath: params.originalPath, target }, null, 2),
      'utf8',
    );
    if (!fs.existsSync(metaFile)) {
      throw new Error(`软链接备份校验失败: ${metaFile}`);
    }
    return {
      actionId: params.actionId,
      originalPath: params.originalPath,
      backupPath: metaFile,
      entryType: 'symlink',
      originalSymlinkTarget: target,
      operation: params.operation,
    };
  }

  if (lst.isDirectory()) {
    fs.cpSync(params.originalPath, destPath, {
      recursive: true,
      verbatimSymlinks: true,
      force: true,
    });
    if (!fs.existsSync(destPath) || !fs.statSync(destPath).isDirectory()) {
      throw new Error(`目录备份校验失败: ${destPath}`);
    }
    return {
      actionId: params.actionId,
      originalPath: params.originalPath,
      backupPath: destPath,
      entryType: 'directory',
      operation: params.operation,
    };
  }

  fs.copyFileSync(params.originalPath, destPath);
  const srcSize = lst.size;
  const dstStat = fs.statSync(destPath);
  if (!dstStat.isFile() || dstStat.size !== srcSize) {
    throw new Error(`文件备份完整性校验失败: ${destPath}`);
  }
  return {
    actionId: params.actionId,
    originalPath: params.originalPath,
    backupPath: destPath,
    entryType: 'file',
    operation: params.operation,
  };
}

export function writeBackupManifest(manifest: BackupManifest): string {
  fs.mkdirSync(manifest.backupDir, { recursive: true });
  const manifestPath = path.join(manifest.backupDir, 'manifest.json');
  fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  return manifestPath;
}

export function readBackupManifest(stateDir: string, timestamp: string): BackupManifest {
  const backupDir = path.join(getBackupsRoot(stateDir), timestamp);
  const manifestPath = path.join(backupDir, 'manifest.json');
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`找不到备份清单: ${manifestPath}`);
  }
  return JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as BackupManifest;
}

export function listBackups(stateDir: string): BackupManifest[] {
  const root = getBackupsRoot(stateDir);
  if (!fs.existsSync(root)) return [];
  const manifests: BackupManifest[] = [];
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const manifestPath = path.join(root, entry.name, 'manifest.json');
    if (!fs.existsSync(manifestPath)) continue;
    try {
      const m = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as BackupManifest;
      manifests.push(m);
    } catch {
      // ignore corrupted backup metadata without crashing UI
    }
  }
  return manifests.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
}

export function readRecentHistory(stateDir: string, limit = 100): HistoryEntry[] {
  const historyPath = getHistoryFilePath(stateDir);
  if (!fs.existsSync(historyPath)) return [];
  try {
    const lines = fs
      .readFileSync(historyPath, 'utf8')
      .split(/\r?\n/)
      .filter((l) => l.trim().length > 0);
    const entries: HistoryEntry[] = [];
    for (const line of lines.slice(-limit)) {
      try {
        entries.push(JSON.parse(line) as HistoryEntry);
      } catch {
        // skip malformed line
      }
    }
    return entries.reverse();
  } catch {
    return [];
  }
}
