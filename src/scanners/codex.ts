import path from 'node:path';
import type { AgentScanResult, InventoryItem, ParseErrorRecord } from '../types.js';
import {
  getLatestMtimeIso,
  inferSourceFromMetadata,
  inspectLink,
  isDirectory,
  isFile,
  normalizeName,
  type ResolvedEnvPaths,
  safeReadDir,
  safeReadToml,
} from '../utils/fs-helpers.js';
import {
  listBundledSkillNames,
  makeItemId,
  parseMcpServersObject,
  scanSkillsDirectory,
} from './common.js';

export function scanCodex(
  envPaths: ResolvedEnvPaths,
  projectDir?: string,
): AgentScanResult {
  const agent = 'codex' as const;
  const rootPaths: string[] = [];
  const configPaths: string[] = [];
  const items: InventoryItem[] = [];
  const parseErrors: ParseErrorRecord[] = [];
  const notes: string[] = [];

  const codexDirExists = isDirectory(envPaths.codexDir);
  const projectCodexDir = projectDir ? path.join(projectDir, '.codex') : undefined;
  const hasProjectCodex = projectCodexDir !== undefined && isDirectory(projectCodexDir);

  if (!codexDirExists && !hasProjectCodex) {
    return {
      agent,
      displayName: 'Codex CLI',
      installed: false,
      rootPaths: [],
      configPaths: [],
      items: [],
      parseErrors: [],
      notes: ['未安装 / 未找到 (~/.codex 不存在)'],
    };
  }

  if (codexDirExists) rootPaths.push(envPaths.codexDir);

  // 1. Parse ~/.codex/config.toml
  const configTomlPath = path.join(envPaths.codexDir, 'config.toml');
  const declaredPlugins = new Map<string, { marketplace?: string; enabled: boolean }>();

  if (isFile(configTomlPath)) {
    configPaths.push(configTomlPath);
    const tomlRes = safeReadToml(configTomlPath);
    if (!tomlRes.ok) {
      parseErrors.push({
        agent,
        configPath: configTomlPath,
        format: 'toml',
        message: tomlRes.error,
      });
    } else {
      const data = tomlRes.data;

      // [mcp_servers.*]
      if (data.mcp_servers) {
        items.push(
          ...parseMcpServersObject({
            agent,
            serversObj: data.mcp_servers,
            configPath: configTomlPath,
            configFormat: 'toml',
          }),
        );
      }

      // [plugins."name@marketplace"]
      if (data.plugins && typeof data.plugins === 'object' && !Array.isArray(data.plugins)) {
        for (const [pluginKey, rawVal] of Object.entries(
          data.plugins as Record<string, unknown>,
        )) {
          const [rawName, marketplace] = pluginKey.split('@');
          const enabled =
            rawVal && typeof rawVal === 'object' && !Array.isArray(rawVal)
              ? (rawVal as Record<string, unknown>).enabled !== false
              : true;
          declaredPlugins.set(pluginKey, { marketplace, enabled });

          const cacheInfo = findCodexPluginCache(
            path.join(envPaths.codexDir, 'plugins', 'cache'),
            marketplace,
            rawName,
          );
          const isBuiltin =
            marketplace === 'openai-bundled' || marketplace === 'openai-primary-runtime';

          const linkInfo = cacheInfo?.dir ? inspectLink(cacheInfo.dir) : undefined;
          const bundledSkills = cacheInfo?.dir
            ? listBundledSkillNames(path.join(cacheInfo.dir, 'skills'))
            : [];

          items.push({
            id: makeItemId(agent, 'plugin', rawName, pluginKey),
            name: rawName,
            normalizedName: normalizeName(rawName),
            agent,
            type: 'plugin',
            source: inferSourceFromMetadata({ marketplace, isBuiltin }),
            version: cacheInfo?.version ?? '未知',
            installPath: cacheInfo?.dir,
            realPath: linkInfo?.realPath,
            isSymlink: linkInfo?.isSymlink ?? false,
            symlinkTarget: linkInfo?.symlinkTarget,
            configPath: configTomlPath,
            lastModified:
              (cacheInfo?.dir ? getLatestMtimeIso(cacheInfo.dir) : undefined) ??
              getLatestMtimeIso(configTomlPath, 0),
            lastUsed: undefined,
            isReferenced: enabled,
            bundledSkills: bundledSkills.length > 0 ? bundledSkills : undefined,
          });
        }
      }
    }
  }

  // 2. User-installed directories under ~/.codex/plugins (outside cache/hidden dirs)
  const pluginsDir = path.join(envPaths.codexDir, 'plugins');
  if (isDirectory(pluginsDir)) {
    const declaredNames = new Set(
      [...declaredPlugins.keys()].map((k) => normalizeName(k.split('@')[0])),
    );
    for (const entry of safeReadDir(pluginsDir)) {
      if (entry.name.startsWith('.') || entry.name === 'cache') continue;
      const fullPath = path.join(pluginsDir, entry.name);
      if (!isDirectory(fullPath)) continue;
      if (declaredNames.has(normalizeName(entry.name))) continue;

      const linkInfo = inspectLink(fullPath);
      items.push({
        id: makeItemId(agent, 'plugin', entry.name, fullPath),
        name: entry.name,
        normalizedName: normalizeName(entry.name),
        agent,
        type: 'plugin',
        source: 'local',
        version: '未知',
        installPath: fullPath,
        realPath: linkInfo.realPath,
        isSymlink: linkInfo.isSymlink,
        symlinkTarget: linkInfo.symlinkTarget,
        lastModified: getLatestMtimeIso(fullPath),
        lastUsed: undefined,
        isReferenced: true,
      });
    }
  }

  // 3. ~/.codex/skills (user skills + .system builtin skills)
  const skillsDir = path.join(envPaths.codexDir, 'skills');
  items.push(
    ...scanSkillsDirectory({
      agent,
      dirPath: skillsDir,
      defaultSource: 'local',
    }),
  );

  const systemSkillsDir = path.join(skillsDir, '.system');
  if (isDirectory(systemSkillsDir)) {
    items.push(
      ...scanSkillsDirectory({
        agent,
        dirPath: systemSkillsDir,
        defaultSource: 'builtin',
        isBuiltin: true,
        isReferenced: true,
      }),
    );
  }

  // 4. Optional project-level .codex
  if (projectCodexDir && hasProjectCodex) {
    rootPaths.push(projectCodexDir);
    const projToml = path.join(projectCodexDir, 'config.toml');
    if (isFile(projToml)) {
      configPaths.push(projToml);
      const res = safeReadToml(projToml);
      if (!res.ok) {
        parseErrors.push({
          agent,
          configPath: projToml,
          format: 'toml',
          message: res.error,
        });
      } else if (res.data.mcp_servers) {
        items.push(
          ...parseMcpServersObject({
            agent,
            serversObj: res.data.mcp_servers,
            configPath: projToml,
            configFormat: 'toml',
          }),
        );
      }
    }
    items.push(
      ...scanSkillsDirectory({
        agent,
        dirPath: path.join(projectCodexDir, 'skills'),
      }),
    );
  }

  return {
    agent,
    displayName: 'Codex CLI',
    installed: true,
    rootPaths,
    configPaths,
    items,
    parseErrors,
    notes,
  };
}

function findCodexPluginCache(
  cacheRoot: string,
  marketplace: string | undefined,
  pluginName: string,
): { dir: string; version: string } | undefined {
  if (!marketplace || !isDirectory(cacheRoot)) return undefined;
  const pluginCacheDir = path.join(cacheRoot, marketplace, pluginName);
  if (!isDirectory(pluginCacheDir)) return undefined;

  const versions = safeReadDir(pluginCacheDir)
    .filter((d) => isDirectory(path.join(pluginCacheDir, d.name)))
    .map((d) => d.name)
    .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));

  if (versions.length === 0) {
    return { dir: pluginCacheDir, version: '未知' };
  }
  const latest = versions[0];
  return {
    dir: path.join(pluginCacheDir, latest),
    version: latest,
  };
}
