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
  safeReadJson,
} from '../utils/fs-helpers.js';
import {
  listBundledSkillNames,
  makeItemId,
  parseMcpServersObject,
  scanJsonMcpFile,
  scanSkillsDirectory,
} from './common.js';

export function scanAntigravity(
  envPaths: ResolvedEnvPaths,
  projectDir?: string,
): AgentScanResult {
  const agent = 'antigravity' as const;
  const rootPaths: string[] = [];
  const configPaths: string[] = [];
  const items: InventoryItem[] = [];
  const parseErrors: ParseErrorRecord[] = [];
  const notes: string[] = [];

  const geminiConfigDir = path.join(envPaths.geminiDir, 'config');
  const antigravityDir = path.join(envPaths.geminiDir, 'antigravity');
  const hasConfig = isDirectory(geminiConfigDir);
  const hasAntigravity = isDirectory(antigravityDir);
  const projectAgentDir = projectDir ? path.join(projectDir, '.agent') : undefined;
  const hasProject = projectAgentDir !== undefined && isDirectory(projectAgentDir);

  if (!hasConfig && !hasAntigravity && !hasProject) {
    return {
      agent,
      displayName: 'Google Antigravity',
      installed: false,
      rootPaths: [],
      configPaths: [],
      items: [],
      parseErrors: [],
      notes: ['未安装 / 未找到 (~/.gemini/config 与 ~/.gemini/antigravity 均不存在)'],
    };
  }

  if (hasConfig) rootPaths.push(geminiConfigDir);
  if (hasAntigravity) rootPaths.push(antigravityDir);

  // 1. User-level MCP configs
  const userMcpCandidates = [
    path.join(geminiConfigDir, 'mcp_config.json'),
    path.join(antigravityDir, 'mcp_config.json'),
  ];
  for (const mcpPath of userMcpCandidates) {
    if (isFile(mcpPath)) {
      configPaths.push(mcpPath);
      items.push(
        ...scanJsonMcpFile({
          agent,
          filePath: mcpPath,
          parseErrors,
        }),
      );
    }
  }

  // 2. Installed plugins under ~/.gemini/config/plugins/*
  const pluginsDir = path.join(geminiConfigDir, 'plugins');
  if (isDirectory(pluginsDir)) {
    for (const entry of safeReadDir(pluginsDir)) {
      if (entry.name.startsWith('.')) continue;
      const pluginDir = path.join(pluginsDir, entry.name);
      const linkInfo = inspectLink(pluginDir);
      if (!isDirectory(pluginDir) && !linkInfo.isSymlink) continue;

      if (linkInfo.isSymlink && !linkInfo.targetExists) {
        items.push({
          id: makeItemId(agent, 'plugin', entry.name, pluginDir),
          name: entry.name,
          normalizedName: normalizeName(entry.name),
          agent,
          type: 'plugin',
          source: 'local',
          version: '未知',
          installPath: pluginDir,
          isSymlink: true,
          symlinkTarget: linkInfo.symlinkTarget,
          isReferenced: true,
          notes: ['插件软链接指向的目标不存在'],
        });
        continue;
      }

      const pluginJsonPath = path.join(pluginDir, 'plugin.json');
      let name = entry.name;
      let version = '未知';
      let repo: string | undefined;
      let homepage: string | undefined;
      let inlineMcpServers: unknown;

      if (isFile(pluginJsonPath)) {
        configPaths.push(pluginJsonPath);
        const pRes = safeReadJson<Record<string, unknown>>(pluginJsonPath);
        if (!pRes.ok) {
          parseErrors.push({
            agent,
            configPath: pluginJsonPath,
            format: 'json',
            message: pRes.error,
          });
        } else if (pRes.data && typeof pRes.data === 'object') {
          if (typeof pRes.data.name === 'string' && pRes.data.name) name = pRes.data.name;
          if (typeof pRes.data.version === 'string' && pRes.data.version) {
            version = pRes.data.version;
          }
          if (typeof pRes.data.repository === 'string') {
            repo = pRes.data.repository;
          } else if (
            pRes.data.repository &&
            typeof pRes.data.repository === 'object' &&
            typeof (pRes.data.repository as Record<string, unknown>).url === 'string'
          ) {
            repo = String((pRes.data.repository as Record<string, unknown>).url);
          }
          if (typeof pRes.data.homepage === 'string') homepage = pRes.data.homepage;
          if (pRes.data.mcpServers) inlineMcpServers = pRes.data.mcpServers;
        }
      }

      const source = inferSourceFromMetadata({
        repository: repo,
        homepage,
        source: repo ? undefined : 'official',
      });

      const bundledSkills = listBundledSkillNames(path.join(pluginDir, 'skills'));
      items.push({
        id: makeItemId(agent, 'plugin', name, pluginDir),
        name,
        normalizedName: normalizeName(name),
        agent,
        type: 'plugin',
        source,
        version,
        installPath: pluginDir,
        realPath: linkInfo.realPath,
        isSymlink: linkInfo.isSymlink,
        symlinkTarget: linkInfo.symlinkTarget,
        configPath: isFile(pluginJsonPath) ? pluginJsonPath : undefined,
        lastModified: getLatestMtimeIso(pluginDir, 2),
        lastUsed: undefined,
        isReferenced: true,
        bundledSkills: bundledSkills.length > 0 ? bundledSkills : undefined,
      });

      // Expand MCP servers bundled inside the plugin (deduplicated across plugin.json / mcp_config.json / mcp.json)
      const seenPluginMcpNames = new Set<string>();
      const pluginMcpFiles = [
        path.join(pluginDir, 'mcp_config.json'),
        path.join(pluginDir, 'mcp.json'),
      ];
      for (const mf of pluginMcpFiles) {
        if (!isFile(mf)) continue;
        const found = scanJsonMcpFile({
          agent,
          filePath: mf,
          source,
          ownedBy: `plugin:${name}`,
          version,
          parseErrors,
        });
        for (const item of found) {
          if (!seenPluginMcpNames.has(item.normalizedName)) {
            seenPluginMcpNames.add(item.normalizedName);
            items.push(item);
          }
        }
      }
      if (inlineMcpServers) {
        const inlineItems = parseMcpServersObject({
          agent,
          serversObj: inlineMcpServers,
          configPath: pluginJsonPath,
          configFormat: 'json',
          source,
          ownedBy: `plugin:${name}`,
          version,
        });
        for (const item of inlineItems) {
          if (!seenPluginMcpNames.has(item.normalizedName)) {
            seenPluginMcpNames.add(item.normalizedName);
            items.push(item);
          }
        }
      }
    }
  }

  // 3. Standalone skills under ~/.gemini/config/skills/
  items.push(
    ...scanSkillsDirectory({
      agent,
      dirPath: path.join(geminiConfigDir, 'skills'),
      defaultSource: 'local',
    }),
  );

  // 4. Optional project-level .agent/skills
  if (projectAgentDir && hasProject) {
    rootPaths.push(projectAgentDir);
    items.push(
      ...scanSkillsDirectory({
        agent,
        dirPath: path.join(projectAgentDir, 'skills'),
      }),
    );
  }

  return {
    agent,
    displayName: 'Google Antigravity',
    installed: true,
    rootPaths,
    configPaths,
    items,
    parseErrors,
    notes,
  };
}
