import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parse as parseToml } from 'smol-toml';
import { parse as parseYaml } from 'yaml';
import type { AgentPathOverrides, SourceType } from '../types.js';

const FORBIDDEN_PATH_SEGMENTS = new Set([
  '.ssh',
  '.git',
  '.gnupg',
  '.aws',
  '.kube',
]);

const FORBIDDEN_FILENAMES = [
  /^\.env(\..+)?$/i,
  /^id_rsa(\.pub)?$/i,
  /^id_ed25519(\.pub)?$/i,
  /\.pem$/i,
  /\.key$/i,
  /\.p12$/i,
  /\.pfx$/i,
  /^credentials(\.json|\.yaml|\.yml)?$/i,
  /^\.credentials(\.json|\.yaml|\.yml)?$/i,
];

/**
 * Hard safety guardrail: never inspect, copy, modify, or delete .env, .ssh, .git, or private key files.
 */
export function isForbiddenPath(targetPath: string): boolean {
  const resolved = path.resolve(targetPath);
  const parts = resolved.split(path.sep).filter(Boolean);
  for (const seg of parts) {
    if (FORBIDDEN_PATH_SEGMENTS.has(seg.toLowerCase())) {
      return true;
    }
  }
  const base = path.basename(resolved);
  return FORBIDDEN_FILENAMES.some((re) => re.test(base));
}

export function assertSafePath(targetPath: string, actionLabel: string): void {
  if (isForbiddenPath(targetPath)) {
    throw new Error(
      `安全红线拦截：禁止对敏感路径执行 ${actionLabel}: ${targetPath}`,
    );
  }
}

export interface ResolvedEnvPaths {
  homeDir: string;
  appDataDir: string;
  localAppDataDir: string;
  claudeDir: string;
  claudeJsonPath: string;
  codexDir: string;
  dshDir: string;
  geminiDir: string;
  cursorDir: string;
  cursorUserDir: string;
  windsurfDir: string;
  opencodeDir: string;
  clineDir: string;
  rooDir: string;
  vscodeUserDir: string;
  sharedAgentsDir: string;
  stateDir: string;
}

export function resolveEnvPaths(overrides?: AgentPathOverrides): ResolvedEnvPaths {
  const homeDir = path.resolve(overrides?.homeDir ?? os.homedir());
  const platform = process.platform;

  let defaultAppData: string;
  let defaultLocalAppData: string;
  let defaultCursorUserDir: string;
  let defaultVscodeUserDir: string;
  let defaultOpencodeDir: string;

  if (platform === 'win32') {
    defaultAppData = process.env.APPDATA ?? path.join(homeDir, 'AppData', 'Roaming');
    defaultLocalAppData =
      process.env.LOCALAPPDATA ?? path.join(homeDir, 'AppData', 'Local');
    defaultCursorUserDir = path.join(defaultAppData, 'Cursor', 'User');
    defaultVscodeUserDir = path.join(defaultAppData, 'Code', 'User');
    defaultOpencodeDir = path.join(homeDir, '.config', 'opencode');
  } else if (platform === 'darwin') {
    defaultAppData = path.join(homeDir, 'Library', 'Application Support');
    defaultLocalAppData = path.join(homeDir, 'Library', 'Caches');
    defaultCursorUserDir = path.join(defaultAppData, 'Cursor', 'User');
    defaultVscodeUserDir = path.join(defaultAppData, 'Code', 'User');
    defaultOpencodeDir = path.join(homeDir, '.config', 'opencode');
  } else {
    defaultAppData = process.env.XDG_CONFIG_HOME ?? path.join(homeDir, '.config');
    defaultLocalAppData =
      process.env.XDG_DATA_HOME ?? path.join(homeDir, '.local', 'share');
    defaultCursorUserDir = path.join(defaultAppData, 'Cursor', 'User');
    defaultVscodeUserDir = path.join(defaultAppData, 'Code', 'User');
    defaultOpencodeDir = path.join(defaultAppData, 'opencode');
  }

  const appDataDir = path.resolve(overrides?.appDataDir ?? defaultAppData);
  const localAppDataDir = path.resolve(overrides?.localAppDataDir ?? defaultLocalAppData);

  return {
    homeDir,
    appDataDir,
    localAppDataDir,
    claudeDir: path.resolve(overrides?.claudeDir ?? path.join(homeDir, '.claude')),
    claudeJsonPath: path.resolve(
      overrides?.claudeJsonPath ?? path.join(homeDir, '.claude.json'),
    ),
    codexDir: path.resolve(overrides?.codexDir ?? path.join(homeDir, '.codex')),
    dshDir: path.resolve(overrides?.dshDir ?? path.join(homeDir, '.dsh')),
    geminiDir: path.resolve(overrides?.geminiDir ?? path.join(homeDir, '.gemini')),
    cursorDir: path.resolve(overrides?.cursorDir ?? path.join(homeDir, '.cursor')),
    cursorUserDir: path.resolve(overrides?.cursorUserDir ?? defaultCursorUserDir),
    windsurfDir: path.resolve(
      overrides?.windsurfDir ?? path.join(homeDir, '.codeium', 'windsurf'),
    ),
    opencodeDir: path.resolve(overrides?.opencodeDir ?? defaultOpencodeDir),
    clineDir: path.resolve(overrides?.clineDir ?? path.join(homeDir, '.cline')),
    rooDir: path.resolve(overrides?.rooDir ?? path.join(homeDir, '.roo')),
    vscodeUserDir: path.resolve(overrides?.vscodeUserDir ?? defaultVscodeUserDir),
    sharedAgentsDir: path.resolve(
      overrides?.sharedAgentsDir ?? path.join(homeDir, '.agents'),
    ),
    stateDir: path.resolve(
      overrides?.stateDir ?? path.join(homeDir, '.agent-plugin-inventory'),
    ),
  };
}

export function pathExists(p: string): boolean {
  if (isForbiddenPath(p)) return false;
  try {
    fs.lstatSync(p);
    return true;
  } catch {
    return false;
  }
}

export function isDirectory(p: string): boolean {
  if (isForbiddenPath(p)) return false;
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

export function isFile(p: string): boolean {
  if (isForbiddenPath(p)) return false;
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

export interface LinkInfo {
  exists: boolean;
  isSymlink: boolean;
  symlinkTarget?: string;
  realPath?: string;
  targetExists: boolean;
}

export function inspectLink(p: string): LinkInfo {
  if (isForbiddenPath(p)) {
    return { exists: false, isSymlink: false, targetExists: false };
  }
  try {
    const lst = fs.lstatSync(p);
    const isSym = lst.isSymbolicLink();
    let symlinkTarget: string | undefined;
    if (isSym) {
      try {
        symlinkTarget = fs.readlinkSync(p);
      } catch {
        symlinkTarget = undefined;
      }
    }
    try {
      const real = fs.realpathSync(p);
      return {
        exists: true,
        isSymlink: isSym,
        symlinkTarget,
        realPath: normalizeRealPath(real),
        targetExists: true,
      };
    } catch {
      return {
        exists: true,
        isSymlink: isSym,
        symlinkTarget,
        realPath: undefined,
        targetExists: false,
      };
    }
  } catch {
    return { exists: false, isSymlink: false, targetExists: false };
  }
}

export function normalizeRealPath(p: string): string {
  const resolved = path.resolve(p);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

export function normalizeName(name: string): string {
  return name.trim().toLowerCase().replace(/^@[^/]+\//, '');
}

export function safeReadText(filePath: string): { ok: true; text: string } | { ok: false; error: string } {
  if (isForbiddenPath(filePath)) {
    return { ok: false, error: '路径受安全红线保护，跳过读取' };
  }
  try {
    const text = fs.readFileSync(filePath, 'utf8');
    return { ok: true, text };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export function safeReadJson<T = unknown>(
  filePath: string,
): { ok: true; data: T } | { ok: false; error: string } {
  const res = safeReadText(filePath);
  if (!res.ok) return res;
  try {
    const cleaned = res.text.replace(/^\uFEFF/, '');
    const data = JSON.parse(cleaned) as T;
    return { ok: true, data };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export function safeReadToml(
  filePath: string,
): { ok: true; data: Record<string, unknown> } | { ok: false; error: string } {
  const res = safeReadText(filePath);
  if (!res.ok) return res;
  try {
    const cleaned = res.text.replace(/^\uFEFF/, '');
    const data = parseToml(cleaned) as Record<string, unknown>;
    return { ok: true, data };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export function safeReadYaml<T = unknown>(
  filePath: string,
): { ok: true; data: T } | { ok: false; error: string } {
  const res = safeReadText(filePath);
  if (!res.ok) return res;
  try {
    const cleaned = res.text.replace(/^\uFEFF/, '');
    const data = parseYaml(cleaned) as T;
    return { ok: true, data };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export function safeReadDir(dirPath: string): fs.Dirent[] {
  if (isForbiddenPath(dirPath)) return [];
  try {
    return fs.readdirSync(dirPath, { withFileTypes: true }).filter((d) => {
      return !isForbiddenPath(path.join(dirPath, d.name));
    });
  } catch {
    return [];
  }
}

/**
 * Get the latest mtime of a file or shallow directory (max depth 2) to reflect real content edits.
 */
export function getLatestMtimeIso(targetPath: string, maxDepth = 2): string | undefined {
  if (isForbiddenPath(targetPath)) return undefined;
  let maxMs = 0;

  const visit = (p: string, depth: number): void => {
    let st: fs.Stats;
    try {
      st = fs.statSync(p);
    } catch {
      return;
    }
    if (st.mtimeMs > maxMs) maxMs = st.mtimeMs;
    if (st.isDirectory() && depth < maxDepth) {
      for (const entry of safeReadDir(p)) {
        if (entry.name === 'node_modules' || entry.name === '.git') continue;
        visit(path.join(p, entry.name), depth + 1);
      }
    }
  };

  visit(targetPath, 0);
  return maxMs > 0 ? new Date(maxMs).toISOString() : undefined;
}

export function inferSourceFromMetadata(meta: {
  source?: string;
  repository?: string;
  homepage?: string;
  marketplace?: string;
  isBuiltin?: boolean;
}): SourceType {
  if (meta.isBuiltin) return 'builtin';
  const combined = [meta.source, meta.repository, meta.homepage, meta.marketplace]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  if (!combined) return 'local';
  if (
    combined.includes('openai-bundled') ||
    combined.includes('openai-primary-runtime') ||
    combined.includes('anthropic') ||
    combined.includes('official') ||
    combined.includes('marketplace') ||
    combined.includes('dsh-market') ||
    combined.includes('claude-plugins-official')
  ) {
    return 'official';
  }
  if (combined.includes('github.com') || combined.includes('github')) {
    return 'github';
  }
  return 'local';
}

export function createDirectoryLink(targetPath: string, linkPath: string): void {
  assertSafePath(targetPath, '创建软链接目标');
  assertSafePath(linkPath, '创建软链接');
  const absTarget = path.resolve(targetPath);
  const linkType: fs.symlink.Type = process.platform === 'win32' ? 'junction' : 'dir';
  fs.symlinkSync(absTarget, linkPath, linkType);
}
