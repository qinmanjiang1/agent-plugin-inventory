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
  safeReadYaml,
} from '../utils/fs-helpers.js';
import { makeItemId, parseSingleMcpSpec, scanSkillsDirectory } from './common.js';

interface AggregatedDshPlugin {
  name: string;
  normalizedName: string;
  profiles: Set<string>;
  profileVersions: Record<string, string>;
  installPath?: string;
  configPaths: string[];
  lastModified?: string;
  source: InventoryItem['source'];
}

export function scanDsh(envPaths: ResolvedEnvPaths): AgentScanResult {
  const agent = 'dsh' as const;
  const rootPaths: string[] = [];
  const configPaths: string[] = [];
  const items: InventoryItem[] = [];
  const parseErrors: ParseErrorRecord[] = [];
  const notes: string[] = [];

  if (!isDirectory(envPaths.dshDir)) {
    return {
      agent,
      displayName: 'DeepSeek Harness (DSH)',
      installed: false,
      rootPaths: [],
      configPaths: [],
      items: [],
      parseErrors: [],
      notes: ['未安装 / 未找到 (~/.dsh 不存在)'],
    };
  }

  rootPaths.push(envPaths.dshDir);

  // 1. Check root cordis.patch.yml for parse health
  const rootCordisPatch = path.join(envPaths.dshDir, 'cordis.patch.yml');
  if (isFile(rootCordisPatch)) {
    configPaths.push(rootCordisPatch);
    const yRes = safeReadYaml(rootCordisPatch);
    if (!yRes.ok) {
      parseErrors.push({
        agent,
        configPath: rootCordisPatch,
        format: 'yaml',
        message: yRes.error,
      });
    }
  }

  // 2. Scan multi-profile Cordis plugins (~/.dsh/profiles/<profile>/package.json + cordis.yml/patch)
  const aggregatedPlugins = new Map<string, AggregatedDshPlugin>();
  const profilesDir = path.join(envPaths.dshDir, 'profiles');
  if (isDirectory(profilesDir)) {
    for (const entry of safeReadDir(profilesDir)) {
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
      const profileDir = path.join(profilesDir, entry.name);
      if (!isDirectory(profileDir)) continue;
      const profileName = entry.name;

      // Validate cordis.yml & cordis.patch.yml health
      for (const ymlName of ['cordis.yml', 'cordis.patch.yml']) {
        const ymlPath = path.join(profileDir, ymlName);
        if (isFile(ymlPath)) {
          configPaths.push(ymlPath);
          const yRes = safeReadYaml(ymlPath);
          if (!yRes.ok) {
            parseErrors.push({
              agent,
              configPath: ymlPath,
              format: 'yaml',
              message: yRes.error,
            });
          }
        }
      }

      const pkgPath = path.join(profileDir, 'package.json');
      if (!isFile(pkgPath)) continue;
      configPaths.push(pkgPath);
      const pkgRes = safeReadJson<Record<string, unknown>>(pkgPath);
      if (!pkgRes.ok) {
        parseErrors.push({
          agent,
          configPath: pkgPath,
          format: 'json',
          message: pkgRes.error,
        });
        continue;
      }

      const deps =
        pkgRes.data && typeof pkgRes.data.dependencies === 'object' && pkgRes.data.dependencies
          ? (pkgRes.data.dependencies as Record<string, unknown>)
          : {};

      for (const [depName, rawVer] of Object.entries(deps)) {
        const verStr = typeof rawVer === 'string' ? rawVer : '未知';
        const norm = normalizeName(depName);
        const modPath = path.join(profileDir, 'node_modules', ...depName.split('/'));
        const resolvedVer = readInstalledPackageVersion(modPath) ?? verStr;

        const existing = aggregatedPlugins.get(norm);
        if (existing) {
          existing.profiles.add(profileName);
          existing.profileVersions[profileName] = resolvedVer;
          if (!existing.installPath && isDirectory(modPath)) {
            existing.installPath = modPath;
          }
          if (!existing.configPaths.includes(pkgPath)) {
            existing.configPaths.push(pkgPath);
          }
        } else {
          aggregatedPlugins.set(norm, {
            name: depName,
            normalizedName: norm,
            profiles: new Set([profileName]),
            profileVersions: { [profileName]: resolvedVer },
            installPath: isDirectory(modPath) ? modPath : undefined,
            configPaths: [pkgPath],
            lastModified: isDirectory(modPath)
              ? getLatestMtimeIso(modPath, 1)
              : getLatestMtimeIso(pkgPath, 0),
            source: depName.startsWith('@deepseek-ai/')
              ? 'official'
              : inferSourceFromMetadata({ source: verStr.includes('github') ? 'github' : 'dsh-market' }),
          });
        }
      }
    }
  }

  // 3. Also scan ~/.dsh/plugins/ (bundle/data dirs that may not be listed in profile package.json)
  const pluginsDir = path.join(envPaths.dshDir, 'plugins');
  if (isDirectory(pluginsDir)) {
    for (const entry of safeReadDir(pluginsDir)) {
      if (entry.name.startsWith('.')) continue;
      const fullPath = path.join(pluginsDir, entry.name);
      if (!isDirectory(fullPath)) continue;
      const norm = normalizeName(entry.name);
      const existing = aggregatedPlugins.get(norm);
      if (existing) {
        if (!existing.installPath) existing.installPath = fullPath;
        continue;
      }

      let version = '未知';
      const bundleJson = path.join(fullPath, 'bundle.json');
      if (isFile(bundleJson)) {
        const bRes = safeReadJson<Record<string, unknown>>(bundleJson);
        if (!bRes.ok) {
          parseErrors.push({
            agent,
            configPath: bundleJson,
            format: 'json',
            message: bRes.error,
          });
        } else if (typeof bRes.data?.version === 'string') {
          version = bRes.data.version;
        }
      }

      const linkInfo = inspectLink(fullPath);
      items.push({
        id: makeItemId(agent, 'plugin', entry.name, fullPath),
        name: entry.name,
        normalizedName: norm,
        agent,
        type: 'plugin',
        source: 'local',
        version,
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

  // Materialize aggregated multi-profile plugins (deduplicated within DSH)
  for (const agg of aggregatedPlugins.values()) {
    const profileList = [...agg.profiles].sort();
    const uniqueVersions = [...new Set(Object.values(agg.profileVersions))];
    const displayVersion = uniqueVersions.length === 1 ? uniqueVersions[0] : uniqueVersions.join(' / ');
    const linkInfo = agg.installPath ? inspectLink(agg.installPath) : undefined;

    items.push({
      id: makeItemId(agent, 'plugin', agg.name, 'profiles'),
      name: agg.name,
      normalizedName: agg.normalizedName,
      agent,
      type: 'plugin',
      source: agg.source,
      version: displayVersion,
      installPath: agg.installPath,
      realPath: linkInfo?.realPath,
      isSymlink: linkInfo?.isSymlink ?? false,
      symlinkTarget: linkInfo?.symlinkTarget,
      configPath: agg.configPaths[0],
      lastModified: agg.lastModified,
      lastUsed: undefined,
      isReferenced: true,
      profiles: profileList,
      profileVersions: agg.profileVersions,
    });
  }

  // 4. Scan ~/.dsh/skills/
  items.push(
    ...scanSkillsDirectory({
      agent,
      dirPath: path.join(envPaths.dshDir, 'skills'),
      defaultSource: 'local',
    }),
  );

  // 5. Scan ~/.dsh/storages/mcp_connector.json
  const mcpConnectorPath = path.join(envPaths.dshDir, 'storages', 'mcp_connector.json');
  if (isFile(mcpConnectorPath)) {
    configPaths.push(mcpConnectorPath);
    const mcpRes = safeReadJson<Record<string, unknown>>(mcpConnectorPath);
    if (!mcpRes.ok) {
      parseErrors.push({
        agent,
        configPath: mcpConnectorPath,
        format: 'json',
        message: mcpRes.error,
      });
    } else if (mcpRes.data && typeof mcpRes.data === 'object') {
      const tables = mcpRes.data.tables as Record<string, unknown> | undefined;
      const connections = tables?.connections;
      const stats = (tables?.connection_statistics ?? {}) as Record<string, unknown>;

      if (connections && typeof connections === 'object') {
        const entries = Array.isArray(connections)
          ? connections.map((c, idx) => [
              typeof (c as Record<string, unknown>)?.name === 'string'
                ? String((c as Record<string, unknown>).name)
                : `conn-${idx}`,
              c,
            ] as const)
          : Object.entries(connections as Record<string, unknown>);

        for (const [key, rawConn] of entries) {
          if (!rawConn || typeof rawConn !== 'object' || Array.isArray(rawConn)) continue;
          const conn = rawConn as Record<string, unknown>;
          const serverName = typeof conn.name === 'string' && conn.name ? conn.name : key;
          const spec = parseSingleMcpSpec(key, conn, 'custom-json');
          const statObj = stats[key] as Record<string, unknown> | undefined;
          const lastUsed =
            typeof statObj?.lastUsedAt === 'string'
              ? statObj.lastUsedAt
              : typeof statObj?.last_used_at === 'string'
                ? statObj.last_used_at
                : undefined;

          items.push({
            id: makeItemId(agent, 'mcp', serverName, mcpConnectorPath),
            name: serverName,
            normalizedName: normalizeName(serverName),
            agent,
            type: 'mcp',
            source: 'local',
            version: '未知',
            isSymlink: false,
            configPath: mcpConnectorPath,
            lastModified: getLatestMtimeIso(mcpConnectorPath, 0),
            lastUsed,
            isReferenced: spec.disabled !== true,
            mcp: spec,
          });
        }
      }
    }
  }

  return {
    agent,
    displayName: 'DeepSeek Harness (DSH)',
    installed: true,
    rootPaths,
    configPaths,
    items,
    parseErrors,
    notes,
  };
}

function readInstalledPackageVersion(modPath: string): string | undefined {
  const pkgFile = path.join(modPath, 'package.json');
  if (!isFile(pkgFile)) return undefined;
  const res = safeReadJson<Record<string, unknown>>(pkgFile);
  if (res.ok && typeof res.data?.version === 'string') {
    return res.data.version;
  }
  return undefined;
}
