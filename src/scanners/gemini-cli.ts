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

/**
 * Scans Google Gemini CLI (~/.gemini/settings.json, ~/.gemini/extensions, ~/.gemini/skills).
 * Deliberately excludes ~/.gemini/config and ~/.gemini/antigravity so it never double-counts Antigravity.
 */
export function scanGeminiCli(
  envPaths: ResolvedEnvPaths,
  projectDir?: string,
): AgentScanResult {
  const agent = 'gemini-cli' as const;
  const rootPaths: string[] = [];
  const configPaths: string[] = [];
  const items: InventoryItem[] = [];
  const parseErrors: ParseErrorRecord[] = [];
  const notes: string[] = [];

  const settingsJson = path.join(envPaths.geminiDir, 'settings.json');
  const extensionsDir = path.join(envPaths.geminiDir, 'extensions');
  const cliSkillsDir = path.join(envPaths.geminiDir, 'skills');
  const projectGeminiDir = projectDir ? path.join(projectDir, '.gemini') : undefined;
  const projectSettings = projectGeminiDir
    ? path.join(projectGeminiDir, 'settings.json')
    : undefined;

  const hasGlobalCli =
    isFile(settingsJson) || isDirectory(extensionsDir) || isDirectory(cliSkillsDir);
  const hasProjectCli = projectSettings !== undefined && isFile(projectSettings);

  if (!hasGlobalCli && !hasProjectCli) {
    return {
      agent,
      displayName: 'Gemini CLI',
      installed: false,
      rootPaths: [],
      configPaths: [],
      items: [],
      parseErrors: [],
      notes: ['未安装 / 未找到 (~/.gemini/settings.json 与 ~/.gemini/extensions 均不存在)'],
    };
  }

  if (hasGlobalCli) rootPaths.push(envPaths.geminiDir);

  if (isFile(settingsJson)) {
    configPaths.push(settingsJson);
    items.push(...scanJsonMcpFile({ agent, filePath: settingsJson, parseErrors }));
  }

  if (isDirectory(extensionsDir)) {
    for (const entry of safeReadDir(extensionsDir)) {
      if (entry.name.startsWith('.')) continue;
      const extDir = path.join(extensionsDir, entry.name);
      const linkInfo = inspectLink(extDir);
      if (!isDirectory(extDir) && !linkInfo.isSymlink) continue;

      const manifestPath = path.join(extDir, 'gemini-extension.json');
      let name = entry.name;
      let version = '未知';
      let inlineMcp: unknown;
      if (isFile(manifestPath)) {
        configPaths.push(manifestPath);
        const res = safeReadJson<Record<string, unknown>>(manifestPath);
        if (!res.ok) {
          parseErrors.push({
            agent,
            configPath: manifestPath,
            format: 'json',
            message: res.error,
          });
        } else if (res.data) {
          if (typeof res.data.name === 'string') name = res.data.name;
          if (typeof res.data.version === 'string') version = res.data.version;
          if (res.data.mcpServers) inlineMcp = res.data.mcpServers;
        }
      }

      const bundledSkills = listBundledSkillNames(path.join(extDir, 'skills'));
      items.push({
        id: makeItemId(agent, 'plugin', name, extDir),
        name,
        normalizedName: normalizeName(name),
        agent,
        type: 'plugin',
        source: inferSourceFromMetadata({ source: 'local' }),
        version,
        installPath: extDir,
        realPath: linkInfo.realPath,
        isSymlink: linkInfo.isSymlink,
        symlinkTarget: linkInfo.symlinkTarget,
        configPath: isFile(manifestPath) ? manifestPath : undefined,
        lastModified: getLatestMtimeIso(extDir, 2),
        lastUsed: undefined,
        isReferenced: true,
        bundledSkills: bundledSkills.length > 0 ? bundledSkills : undefined,
      });

      if (inlineMcp) {
        items.push(
          ...parseMcpServersObject({
            agent,
            serversObj: inlineMcp,
            configPath: manifestPath,
            configFormat: 'json',
            ownedBy: `plugin:${name}`,
            version,
          }),
        );
      }
    }
  }

  if (isDirectory(cliSkillsDir)) {
    items.push(...scanSkillsDirectory({ agent, dirPath: cliSkillsDir }));
  }

  if (projectSettings && isFile(projectSettings)) {
    rootPaths.push(projectGeminiDir!);
    configPaths.push(projectSettings);
    items.push(...scanJsonMcpFile({ agent, filePath: projectSettings, parseErrors }));
  }

  return {
    agent,
    displayName: 'Gemini CLI',
    installed: true,
    rootPaths,
    configPaths,
    items,
    parseErrors,
    notes,
  };
}
