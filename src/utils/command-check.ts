import fs from 'node:fs';
import path from 'node:path';
import type { McpServerSpec } from '../types.js';
import { isForbiddenPath } from './fs-helpers.js';

export interface CommandCheckResult {
  ok: boolean;
  reason?: string;
  resolvedCommand?: string;
}

const SCRIPT_EXTENSIONS = new Set([
  '.js',
  '.mjs',
  '.cjs',
  '.ts',
  '.mts',
  '.cts',
  '.py',
  '.sh',
  '.bash',
  '.ps1',
  '.bat',
  '.cmd',
  '.rb',
  '.pl',
  '.jar',
]);

const RUNTIME_RUNNERS = new Set([
  'node',
  'node.exe',
  'python',
  'python.exe',
  'python3',
  'python3.exe',
  'py',
  'py.exe',
  'tsx',
  'tsx.cmd',
  'ts-node',
  'ts-node.cmd',
  'deno',
  'deno.exe',
  'bun',
  'bun.exe',
  'bash',
  'sh',
  'pwsh',
  'pwsh.exe',
  'powershell',
  'powershell.exe',
  'java',
  'java.exe',
]);

const PACKAGE_RUNNERS = new Set([
  'npx',
  'npx.cmd',
  'uvx',
  'uvx.exe',
  'pnpx',
  'pnpx.cmd',
  'bunx',
  'bunx.exe',
]);

/**
 * Pure static local check of MCP command and local script args.
 * Never spawns external processes and never touches the network.
 */
export function checkMcpLaunchability(
  spec: McpServerSpec,
  configDir?: string,
  pathEnv?: string,
): CommandCheckResult {
  if (spec.disabled) {
    return { ok: true };
  }

  if (spec.transport === 'http') {
    if (!spec.url) {
      return { ok: false, reason: 'HTTP MCP 缺少 url / serverUrl 字段' };
    }
    try {
      const parsed = new URL(spec.url);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return { ok: false, reason: `无效的 MCP URL 协议: ${parsed.protocol}` };
      }
      return { ok: true };
    } catch {
      return { ok: false, reason: `无效的 MCP URL: ${spec.url}` };
    }
  }

  if (!spec.command || !spec.command.trim()) {
    return { ok: false, reason: 'stdio MCP 缺少 command 字段' };
  }

  const cmd = spec.command.trim();
  const resolvedCommand = resolveExecutableStatic(cmd, configDir, pathEnv);
  if (!resolvedCommand) {
    return {
      ok: false,
      reason: `找不到可执行命令: ${cmd}`,
    };
  }

  const baseName = path.basename(cmd).toLowerCase();
  const args = spec.args ?? [];

  if (RUNTIME_RUNNERS.has(baseName)) {
    const missingScript = findMissingLocalScriptArg(args, configDir);
    if (missingScript) {
      return {
        ok: false,
        resolvedCommand,
        reason: `命令引用的本地脚本/文件不存在: ${missingScript}`,
      };
    }
  } else if (PACKAGE_RUNNERS.has(baseName)) {
    // Only check args that look like explicit local filesystem paths; do not query remote registries.
    const missingLocalPkg = findMissingExplicitLocalPathArg(args, configDir);
    if (missingLocalPkg) {
      return {
        ok: false,
        resolvedCommand,
        reason: `本地包路径不存在: ${missingLocalPkg}`,
      };
    }
  } else {
    const missingLocalPath = findMissingExplicitLocalPathArg(args, configDir);
    if (missingLocalPath) {
      return {
        ok: false,
        resolvedCommand,
        reason: `参数指向的本地路径不存在: ${missingLocalPath}`,
      };
    }
  }

  return { ok: true, resolvedCommand };
}

export function resolveExecutableStatic(
  command: string,
  baseDir?: string,
  pathEnv?: string,
): string | undefined {
  const expanded = expandSimpleVars(command);
  if (hasUnexpandedTemplate(expanded)) {
    // Template placeholder like ${CLAUDE_PLUGIN_ROOT}/bin/server — cannot evaluate statically
    return command;
  }

  const looksLikePath =
    path.isAbsolute(expanded) ||
    expanded.includes('/') ||
    expanded.includes('\\') ||
    expanded.startsWith('.');

  if (looksLikePath) {
    const candidate = path.isAbsolute(expanded)
      ? expanded
      : baseDir
        ? path.resolve(baseDir, expanded)
        : path.resolve(expanded);
    return checkFileCandidateWithExt(candidate);
  }

  const effectivePath = pathEnv ?? process.env.PATH ?? '';
  const pathEntries = effectivePath.split(path.delimiter).filter(Boolean);
  for (const dir of pathEntries) {
    const found = checkFileCandidateWithExt(path.join(dir, expanded));
    if (found) return found;
  }
  return undefined;
}

function checkFileCandidateWithExt(candidate: string): string | undefined {
  if (isForbiddenPath(candidate)) return undefined;
  const exts =
    process.platform === 'win32'
      ? ['', '.exe', '.cmd', '.bat', '.ps1', '.com']
      : [''];
  const hasExt = path.extname(candidate).length > 0;
  const toTry = hasExt ? ['', ...exts.filter((e) => e !== '')] : exts;

  for (const ext of toTry) {
    const full = ext ? `${candidate}${ext}` : candidate;
    try {
      const st = fs.statSync(full);
      if (st.isFile()) {
        return full;
      }
    } catch {
      // continue
    }
  }
  return undefined;
}

function findMissingLocalScriptArg(args: string[], baseDir?: string): string | undefined {
  let skipNext = false;
  for (let i = 0; i < args.length; i++) {
    const raw = args[i];
    if (skipNext) {
      skipNext = false;
      continue;
    }
    if (raw === '-c' || raw === '-e' || raw === '--eval' || raw === '-m') {
      // Inline code or Python module name, stop script file detection
      return undefined;
    }
    if (raw === '-jar' && i + 1 < args.length) {
      const jarPath = expandSimpleVars(args[i + 1]);
      if (!hasUnexpandedTemplate(jarPath)) {
        const resolved = resolveRelativeOrAbs(jarPath, baseDir);
        if (!fileOrDirExists(resolved)) return jarPath;
      }
      skipNext = true;
      continue;
    }
    if (raw.startsWith('-')) continue;

    const expanded = expandSimpleVars(raw);
    if (hasUnexpandedTemplate(expanded)) return undefined;

    const ext = path.extname(expanded).toLowerCase();
    const looksLikeFile =
      SCRIPT_EXTENSIONS.has(ext) ||
      path.isAbsolute(expanded) ||
      expanded.startsWith('./') ||
      expanded.startsWith('../') ||
      expanded.startsWith('.\\') ||
      expanded.startsWith('..\\');

    if (looksLikeFile) {
      const resolved = resolveRelativeOrAbs(expanded, baseDir);
      if (!fileOrDirExists(resolved)) {
        return raw;
      }
      return undefined;
    }
    // First positional arg wasn't a script path
    return undefined;
  }
  return undefined;
}

function findMissingExplicitLocalPathArg(args: string[], baseDir?: string): string | undefined {
  for (const raw of args) {
    if (raw.startsWith('-')) continue;
    const expanded = expandSimpleVars(raw);
    if (hasUnexpandedTemplate(expanded)) continue;

    const looksExplicit =
      path.isAbsolute(expanded) ||
      expanded.startsWith('./') ||
      expanded.startsWith('../') ||
      expanded.startsWith('.\\') ||
      expanded.startsWith('..\\');

    if (looksExplicit) {
      // Skip URLs or POSIX flags mistakenly matched
      if (/^https?:\/\//i.test(expanded)) continue;
      // Only treat as filesystem path on Windows if it has drive/UNC or relative prefix; on POSIX skip pure single-slash flags
      if (process.platform !== 'win32' && expanded.startsWith('/') && expanded.split('/').length <= 2) {
        continue;
      }
      const resolved = resolveRelativeOrAbs(expanded, baseDir);
      if (!fileOrDirExists(resolved)) {
        return raw;
      }
    }
  }
  return undefined;
}

function resolveRelativeOrAbs(p: string, baseDir?: string): string {
  if (path.isAbsolute(p)) return p;
  return baseDir ? path.resolve(baseDir, p) : path.resolve(p);
}

function fileOrDirExists(p: string): boolean {
  if (isForbiddenPath(p)) return true;
  try {
    fs.statSync(p);
    return true;
  } catch {
    return false;
  }
}

function expandSimpleVars(input: string): string {
  if (input.startsWith('~/') || input.startsWith('~\\')) {
    const home = process.env.HOME ?? process.env.USERPROFILE ?? '';
    if (home) return path.join(home, input.slice(2));
  }
  return input;
}

function hasUnexpandedTemplate(input: string): boolean {
  return /\$\{[^}]+\}|%[A-Z0-9_]+%/i.test(input);
}
