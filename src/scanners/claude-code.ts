import path from 'node:path';
import type { AgentScanResult, InventoryItem, ParseErrorRecord } from '../types.js';
import {
  getLatestMtimeIso,
  inferSourceFromMetadata,
  inspectLink,
  isDirectory,
  isFile,
  normalizeName,
  pathExists,
  type ResolvedEnvPaths,
  safeReadDir,
  safeReadJson,
} from '../utils/fs-helpers.js';
import {
  listBundledSkillNames,
  makeItemId,
  parseMcpServersObject,
  scanCommandsDirectory,
  scanJsonMcpFile,
  scanSkillsDirectory,
} from './common.js';

export function scanClaudeCode(
  envPaths: ResolvedEnvPaths,
  projectDir?: string,
): AgentScanResult {
  const agent = 'claude-code' as const;
  const rootPaths: string[] = [];
  const configPaths: string[] = [];
  const items: InventoryItem[] = [];
  const parseErrors: ParseErrorRecord[] = [];
  const notes: string[] = [];

  const claudeDirExists = isDirectory(envPaths.claudeDir);
  const claudeJsonExists = isFile(envPaths.claudeJsonPath);

  if (claudeDirExists) rootPaths.push(envPaths.claudeDir);
  if (claudeJsonExists) configPaths.push(envPaths.claudeJsonPath);

  const projectClaudeDir = projectDir ? path.join(projectDir, '.claude') : undefined;
  const projectMcpJson = projectDir ? path.join(projectDir, '.mcp.json') : undefined;
  const hasProjectConfig =
    (projectClaudeDir !== undefined && isDirectory(projectClaudeDir)) ||
    (projectMcpJson !== undefined && isFile(projectMcpJson));

  if (!claudeDirExists && !claudeJsonExists && !hasProjectConfig) {
    return {
      agent,
      displayName: 'Claude Code',
      installed: false,
      rootPaths: [],
      configPaths: [],
      items: [],
      parseErrors: [],
      notes: ['未安装 / 未找到 (~/.claude 与 ~/.claude.json 均不存在)'],
    };
  }

  // 1. ~/.claude.json user-level mcpServers
  if (claudeJsonExists) {
    items.push(
      ...scanJsonMcpFile({
        agent,
        filePath: envPaths.claudeJsonPath,
        parseErrors,
      }),
    );
  }

  // 2. ~/.claude/settings.json (enabledPlugins + optional mcpServers)
  const enabledPlugins = new Map<string, boolean>();
  const settingsPath = path.join(envPaths.claudeDir, 'settings.json');
  if (isFile(settingsPath)) {
    configPaths.push(settingsPath);
    const res = safeReadJson<Record<string, unknown>>(settingsPath);
    if (!res.ok) {
      parseErrors.push({
        agent,
        configPath: settingsPath,
        format: 'json',
        message: res.error,
      });
    } else if (res.data && typeof res.data === 'object') {
      if (res.data.mcpServers) {
        items.push(
          ...parseMcpServersObject({
            agent,
            serversObj: res.data.mcpServers,
            configPath: settingsPath,
            configFormat: 'json',
          }),
        );
      }
      if (res.data.enabledPlugins && typeof res.data.enabledPlugins === 'object') {
        for (const [key, val] of Object.entries(
          res.data.enabledPlugins as Record<string, unknown>,
        )) {
          enabledPlugins.set(key, val !== false);
        }
      }
    }
  }

  // 3. ~/.claude/plugins/installed_plugins.json or directory-based plugins
  const pluginsDir = path.join(envPaths.claudeDir, 'plugins');
  const seenPlugins = new Set<string>();
  const installedPluginsJson = path.join(pluginsDir, 'installed_plugins.json');
  if (isFile(installedPluginsJson)) {
    configPaths.push(installedPluginsJson);
    const res = safeReadJson<Record<string, unknown>>(installedPluginsJson);
    if (!res.ok) {
      parseErrors.push({
        agent,
        configPath: installedPluginsJson,
        format: 'json',
        message: res.error,
      });
    } else if (res.data && typeof res.data === 'object') {
      const pluginsMap = (res.data.plugins ?? res.data) as Record<string, unknown>;
      for (const [pluginKey, rawEntries] of Object.entries(pluginsMap)) {
        if (pluginKey === 'version') continue;
        const entryList = Array.isArray(rawEntries) ? rawEntries : [rawEntries];
        const first = entryList.find((e) => e && typeof e === 'object') as
          | Record<string, unknown>
          | undefined;
        if (!first) continue;

        const [rawName, marketplace] = pluginKey.split('@');
        const installPath =
          typeof first.installPath === 'string' ? first.installPath : undefined;
        const linkInfo = installPath ? inspectLink(installPath) : undefined;
        const version = typeof first.version === 'string' ? first.version : '未知';
        const lastModified =
          (typeof first.lastUpdated === 'string' ? first.lastUpdated : undefined) ??
          (installPath ? getLatestMtimeIso(installPath) : undefined);

        const isEnabled = enabledPlugins.has(pluginKey)
          ? enabledPlugins.get(pluginKey)!
          : true;
        const bundledSkills = installPath
          ? listBundledSkillNames(path.join(installPath, 'skills'))
          : [];

        seenPlugins.add(normalizeName(rawName));
        items.push({
          id: makeItemId(agent, 'plugin', rawName, pluginKey),
          name: rawName,
          normalizedName: normalizeName(rawName),
          agent,
          type: 'plugin',
          source: inferSourceFromMetadata({
            marketplace,
            source: typeof first.source === 'string' ? first.source : undefined,
          }),
          version,
          installPath,
          realPath: linkInfo?.realPath,
          isSymlink: linkInfo?.isSymlink ?? false,
          symlinkTarget: linkInfo?.symlinkTarget,
          configPath: installedPluginsJson,
          lastModified,
          lastUsed: undefined,
          isReferenced: isEnabled,
          bundledSkills: bundledSkills.length > 0 ? bundledSkills : undefined,
        });

        // Check bundled .mcp.json inside installed plugin
        if (installPath && isDirectory(installPath)) {
          const pluginMcpPath = path.join(installPath, '.mcp.json');
          if (isFile(pluginMcpPath)) {
            items.push(
              ...scanJsonMcpFile({
                agent,
                filePath: pluginMcpPath,
                ownedBy: `plugin:${rawName}`,
                version,
                source: inferSourceFromMetadata({ marketplace }),
                parseErrors,
              }),
            );
          }
        }
      }
    }
  }

  // Fallback: direct directories inside ~/.claude/plugins (excluding cache/marketplaces)
  if (isDirectory(pluginsDir)) {
    for (const entry of safeReadDir(pluginsDir)) {
      if (
        entry.name.startsWith('.') ||
        entry.name === 'cache' ||
        entry.name === 'marketplaces'
      ) {
        continue;
      }
      const fullPath = path.join(pluginsDir, entry.name);
      if (!isDirectory(fullPath)) continue;
      if (seenPlugins.has(normalizeName(entry.name))) continue;

      const manifestPath = isFile(path.join(fullPath, '.claude-plugin', 'plugin.json'))
        ? path.join(fullPath, '.claude-plugin', 'plugin.json')
        : isFile(path.join(fullPath, 'plugin.json'))
          ? path.join(fullPath, 'plugin.json')
          : undefined;
      let version = '未知';
      let displayName = entry.name;
      let repo: string | undefined;

      if (manifestPath) {
        const mRes = safeReadJson<Record<string, unknown>>(manifestPath);
        if (!mRes.ok) {
          parseErrors.push({
            agent,
            configPath: manifestPath,
            format: 'json',
            message: mRes.error,
          });
        } else if (mRes.data) {
          if (typeof mRes.data.name === 'string') displayName = mRes.data.name;
          if (typeof mRes.data.version === 'string') version = mRes.data.version;
          if (typeof mRes.data.repository === 'string') repo = mRes.data.repository;
        }
      }

      const linkInfo = inspectLink(fullPath);
      const bundledSkills = listBundledSkillNames(path.join(fullPath, 'skills'));
      items.push({
        id: makeItemId(agent, 'plugin', displayName, fullPath),
        name: displayName,
        normalizedName: normalizeName(displayName),
        agent,
        type: 'plugin',
        source: inferSourceFromMetadata({ repository: repo }),
        version,
        installPath: fullPath,
        realPath: linkInfo.realPath,
        isSymlink: linkInfo.isSymlink,
        symlinkTarget: linkInfo.symlinkTarget,
        configPath: manifestPath,
        lastModified: getLatestMtimeIso(fullPath),
        lastUsed: undefined,
        isReferenced: true,
        bundledSkills: bundledSkills.length > 0 ? bundledSkills : undefined,
      });
    }
  }

  // Also record enabledPlugins declared in settings.json that weren't in installed_plugins.json
  for (const [pluginKey, enabled] of enabledPlugins.entries()) {
    const [rawName, marketplace] = pluginKey.split('@');
    if (seenPlugins.has(normalizeName(rawName))) continue;
    items.push({
      id: makeItemId(agent, 'plugin', rawName, `settings:${pluginKey}`),
      name: rawName,
      normalizedName: normalizeName(rawName),
      agent,
      type: 'plugin',
      source: inferSourceFromMetadata({ marketplace }),
      version: '未知',
      isSymlink: false,
      configPath: settingsPath,
      lastModified: getLatestMtimeIso(settingsPath, 0),
      lastUsed: undefined,
      isReferenced: enabled,
    });
  }

  // 4. ~/.claude/skills & ~/.claude/commands
  items.push(
    ...scanSkillsDirectory({
      agent,
      dirPath: path.join(envPaths.claudeDir, 'skills'),
    }),
  );
  items.push(
    ...scanCommandsDirectory({
      agent,
      dirPath: path.join(envPaths.claudeDir, 'commands'),
      type: 'command',
    }),
  );

  // 5. Optional project-level Claude config
  if (projectMcpJson && isFile(projectMcpJson)) {
    configPaths.push(projectMcpJson);
    items.push(
      ...scanJsonMcpFile({
        agent,
        filePath: projectMcpJson,
        parseErrors,
      }),
    );
  }
  if (projectClaudeDir && isDirectory(projectClaudeDir)) {
    rootPaths.push(projectClaudeDir);
    items.push(
      ...scanSkillsDirectory({
        agent,
        dirPath: path.join(projectClaudeDir, 'skills'),
      }),
    );
    items.push(
      ...scanCommandsDirectory({
        agent,
        dirPath: path.join(projectClaudeDir, 'commands'),
        type: 'command',
      }),
    );
    const projSettings = path.join(projectClaudeDir, 'settings.json');
    if (pathExists(projSettings)) {
      configPaths.push(projSettings);
      items.push(
        ...scanJsonMcpFile({
          agent,
          filePath: projSettings,
          parseErrors,
        }),
      );
    }
  }

  return {
    agent,
    displayName: 'Claude Code',
    installed: true,
    rootPaths,
    configPaths,
    items,
    parseErrors,
    notes,
  };
}
