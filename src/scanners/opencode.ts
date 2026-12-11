import path from 'node:path';
import type { AgentScanResult, InventoryItem, ParseErrorRecord } from '../types.js';
import {
  getLatestMtimeIso,
  inspectLink,
  isDirectory,
  isFile,
  normalizeName,
  type ResolvedEnvPaths,
  safeReadDir,
  safeReadText,
} from '../utils/fs-helpers.js';
import {
  makeItemId,
  parseSingleMcpSpec,
  scanCommandsDirectory,
  scanSkillsDirectory,
} from './common.js';

export function scanOpenCode(
  envPaths: ResolvedEnvPaths,
  projectDir?: string,
): AgentScanResult {
  const agent = 'opencode' as const;
  const rootPaths: string[] = [];
  const configPaths: string[] = [];
  const items: InventoryItem[] = [];
  const parseErrors: ParseErrorRecord[] = [];
  const notes: string[] = [];

  const globalExists = isDirectory(envPaths.opencodeDir);
  const projectConfigCandidates = projectDir
    ? [
        path.join(projectDir, 'opencode.json'),
        path.join(projectDir, 'opencode.jsonc'),
        path.join(projectDir, '.opencode', 'opencode.json'),
      ]
    : [];
  const projectOpencodeDir = projectDir ? path.join(projectDir, '.opencode') : undefined;
  const hasProject =
    projectConfigCandidates.some((p) => isFile(p)) ||
    (projectOpencodeDir !== undefined && isDirectory(projectOpencodeDir));

  if (!globalExists && !hasProject) {
    return {
      agent,
      displayName: 'OpenCode',
      installed: false,
      rootPaths: [],
      configPaths: [],
      items: [],
      parseErrors: [],
      notes: ['未安装 / 未找到 (~/.config/opencode 不存在)'],
    };
  }

  const parseOpencodeConfig = (cfgPath: string): void => {
    if (!isFile(cfgPath)) return;
    configPaths.push(cfgPath);
    const textRes = safeReadText(cfgPath);
    if (!textRes.ok) {
      parseErrors.push({
        agent,
        configPath: cfgPath,
        format: 'json',
        message: textRes.error,
      });
      return;
    }
    let data: Record<string, unknown>;
    try {
      const stripped = stripJsonComments(textRes.text.replace(/^\uFEFF/, ''));
      data = JSON.parse(stripped) as Record<string, unknown>;
    } catch (err) {
      parseErrors.push({
        agent,
        configPath: cfgPath,
        format: 'json',
        message: err instanceof Error ? err.message : String(err),
      });
      return;
    }

    const mtime = getLatestMtimeIso(cfgPath, 0);
    // OpenCode uses "mcp" object where command may be string[] (e.g. ["npx", "-y", "pkg"]) or standard mcpServers
    const mcpMap = (data.mcp ?? data.mcpServers) as Record<string, unknown> | undefined;
    if (mcpMap && typeof mcpMap === 'object' && !Array.isArray(mcpMap)) {
      const isStandardMcpServers = data.mcpServers !== undefined && data.mcp === undefined;
      for (const [name, rawVal] of Object.entries(mcpMap)) {
        if (!rawVal || typeof rawVal !== 'object' || Array.isArray(rawVal)) continue;
        const raw = { ...(rawVal as Record<string, unknown>) };
        if (Array.isArray(raw.command) && raw.command.length > 0) {
          const cmdArr = raw.command.map((x) => String(x));
          raw.command = cmdArr[0];
          raw.args = cmdArr.slice(1);
        }
        if (raw.environment && !raw.env) {
          raw.env = raw.environment;
        }
        const spec = parseSingleMcpSpec(
          name,
          raw,
          isStandardMcpServers && !cfgPath.endsWith('.jsonc') ? 'json' : 'custom-json',
        );
        items.push({
          id: makeItemId(agent, 'mcp', name, cfgPath),
          name,
          normalizedName: normalizeName(name),
          agent,
          type: 'mcp',
          source: 'local',
          version: '未知',
          isSymlink: false,
          configPath: cfgPath,
          lastModified: mtime,
          lastUsed: undefined,
          isReferenced: spec.disabled !== true,
          mcp: spec,
        });
      }
    }

    // Plugin list in opencode.json ("plugin": ["pkg@1.0.0", ...])
    if (Array.isArray(data.plugin)) {
      for (const entry of data.plugin) {
        if (typeof entry !== 'string' || !entry.trim()) continue;
        const clean = entry.trim();
        const atIdx = clean.lastIndexOf('@');
        const name = atIdx > 0 ? clean.slice(0, atIdx) : clean;
        const version = atIdx > 0 ? clean.slice(atIdx + 1) : '未知';
        items.push({
          id: makeItemId(agent, 'plugin', name, cfgPath),
          name,
          normalizedName: normalizeName(name),
          agent,
          type: 'plugin',
          source: 'official',
          version,
          isSymlink: false,
          configPath: cfgPath,
          lastModified: mtime,
          lastUsed: undefined,
          isReferenced: true,
        });
      }
    }
  };

  if (globalExists) {
    rootPaths.push(envPaths.opencodeDir);
    parseOpencodeConfig(path.join(envPaths.opencodeDir, 'opencode.json'));
    parseOpencodeConfig(path.join(envPaths.opencodeDir, 'opencode.jsonc'));
    items.push(
      ...scanSkillsDirectory({
        agent,
        dirPath: path.join(envPaths.opencodeDir, 'skills'),
      }),
    );
    items.push(
      ...scanCommandsDirectory({
        agent,
        dirPath: path.join(envPaths.opencodeDir, 'commands'),
        type: 'command',
      }),
    );

    const pluginsDir = path.join(envPaths.opencodeDir, 'plugins');
    if (isDirectory(pluginsDir)) {
      for (const entry of safeReadDir(pluginsDir)) {
        if (entry.name.startsWith('.')) continue;
        const fullPath = path.join(pluginsDir, entry.name);
        const linkInfo = inspectLink(fullPath);
        const name = entry.name.replace(/\.(ts|js|mjs|cjs)$/i, '');
        items.push({
          id: makeItemId(agent, 'plugin', name, fullPath),
          name,
          normalizedName: normalizeName(name),
          agent,
          type: 'plugin',
          source: 'local',
          version: '未知',
          installPath: fullPath,
          realPath: linkInfo.realPath,
          isSymlink: linkInfo.isSymlink,
          symlinkTarget: linkInfo.symlinkTarget,
          lastModified: getLatestMtimeIso(fullPath, 1),
          lastUsed: undefined,
          isReferenced: true,
        });
      }
    }
  }

  for (const cfg of projectConfigCandidates) {
    parseOpencodeConfig(cfg);
  }
  if (projectOpencodeDir && isDirectory(projectOpencodeDir)) {
    rootPaths.push(projectOpencodeDir);
    items.push(
      ...scanSkillsDirectory({
        agent,
        dirPath: path.join(projectOpencodeDir, 'skills'),
      }),
    );
  }

  return {
    agent,
    displayName: 'OpenCode',
    installed: true,
    rootPaths,
    configPaths,
    items,
    parseErrors,
    notes,
  };
}

function stripJsonComments(input: string): string {
  let out = '';
  let inString = false;
  let escape = false;
  let i = 0;

  while (i < input.length) {
    const ch = input[i];
    const next = input[i + 1];

    if (inString) {
      out += ch;
      if (escape) escape = false;
      else if (ch === '\\') escape = true;
      else if (ch === '"') inString = false;
      i++;
      continue;
    }

    if (ch === '"') {
      inString = true;
      out += ch;
      i++;
      continue;
    }

    if (ch === '/' && next === '/') {
      while (i < input.length && input[i] !== '\n') i++;
      continue;
    }

    if (ch === '/' && next === '*') {
      i += 2;
      while (i < input.length && !(input[i] === '*' && input[i + 1] === '/')) i++;
      i += 2;
      continue;
    }

    out += ch;
    i++;
  }

  // Strip trailing commas before } or ]
  return out.replace(/,\s*([}\]])/g, '$1');
}
