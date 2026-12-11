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
  makeItemId,
  scanCommandsDirectory,
  scanJsonMcpFile,
  scanSkillsDirectory,
} from './common.js';

export function scanCursor(
  envPaths: ResolvedEnvPaths,
  projectDir?: string,
): AgentScanResult {
  const agent = 'cursor' as const;
  const rootPaths: string[] = [];
  const configPaths: string[] = [];
  const items: InventoryItem[] = [];
  const parseErrors: ParseErrorRecord[] = [];
  const notes: string[] = [];

  const cursorDirExists = isDirectory(envPaths.cursorDir);
  const cursorUserExists = isDirectory(envPaths.cursorUserDir);
  const projectCursorDir = projectDir ? path.join(projectDir, '.cursor') : undefined;
  const hasProjectCursor = projectCursorDir !== undefined && isDirectory(projectCursorDir);

  if (!cursorDirExists && !cursorUserExists && !hasProjectCursor) {
    return {
      agent,
      displayName: 'Cursor',
      installed: false,
      rootPaths: [],
      configPaths: [],
      items: [],
      parseErrors: [],
      notes: ['未安装 / 未找到 (~/.cursor 与 Cursor/User 配置目录均不存在)'],
    };
  }

  if (cursorDirExists) rootPaths.push(envPaths.cursorDir);
  if (cursorUserExists) rootPaths.push(envPaths.cursorUserDir);

  // 1. ~/.cursor/mcp.json
  const mcpJsonPath = path.join(envPaths.cursorDir, 'mcp.json');
  if (isFile(mcpJsonPath)) {
    configPaths.push(mcpJsonPath);
    items.push(
      ...scanJsonMcpFile({
        agent,
        filePath: mcpJsonPath,
        parseErrors,
      }),
    );
  }

  // 2. ~/.cursor/skills & ~/.cursor/rules
  items.push(
    ...scanSkillsDirectory({
      agent,
      dirPath: path.join(envPaths.cursorDir, 'skills'),
    }),
  );
  items.push(
    ...scanCommandsDirectory({
      agent,
      dirPath: path.join(envPaths.cursorDir, 'rules'),
      type: 'rule',
    }),
  );

  // 3. ~/.cursor/extensions (Cursor VS Code-style extensions)
  const extensionsDir = path.join(envPaths.cursorDir, 'extensions');
  if (isDirectory(extensionsDir)) {
    const extIndexPath = path.join(extensionsDir, 'extensions.json');
    const seenExt = new Set<string>();
    if (isFile(extIndexPath)) {
      configPaths.push(extIndexPath);
      const res = safeReadJson<unknown>(extIndexPath);
      if (!res.ok) {
        parseErrors.push({
          agent,
          configPath: extIndexPath,
          format: 'json',
          message: res.error,
        });
      } else if (Array.isArray(res.data)) {
        for (const raw of res.data) {
          if (!raw || typeof raw !== 'object') continue;
          const entry = raw as Record<string, unknown>;
          const idObj = entry.identifier as Record<string, unknown> | undefined;
          const name = typeof idObj?.id === 'string' ? idObj.id : undefined;
          if (!name) continue;
          const version = typeof entry.version === 'string' ? entry.version : '未知';
          const loc = entry.location as Record<string, unknown> | undefined;
          const installPath =
            typeof loc?.fsPath === 'string'
              ? loc.fsPath
              : typeof loc?.path === 'string'
                ? loc.path
                : undefined;
          const linkInfo = installPath ? inspectLink(installPath) : undefined;
          seenExt.add(normalizeName(name));
          items.push({
            id: makeItemId(agent, 'plugin', name, extIndexPath),
            name,
            normalizedName: normalizeName(name),
            agent,
            type: 'plugin',
            source: inferSourceFromMetadata({ marketplace: 'official' }),
            version,
            installPath,
            realPath: linkInfo?.realPath,
            isSymlink: linkInfo?.isSymlink ?? false,
            symlinkTarget: linkInfo?.symlinkTarget,
            configPath: extIndexPath,
            lastModified: installPath ? getLatestMtimeIso(installPath, 1) : undefined,
            lastUsed: undefined,
            isReferenced: true,
          });
        }
      }
    }

    for (const dirEntry of safeReadDir(extensionsDir)) {
      if (dirEntry.name.startsWith('.')) continue;
      const fullPath = path.join(extensionsDir, dirEntry.name);
      if (!isDirectory(fullPath)) continue;
      const pkgPath = path.join(fullPath, 'package.json');
      let name = dirEntry.name;
      let version = '未知';
      if (isFile(pkgPath)) {
        const pkgRes = safeReadJson<Record<string, unknown>>(pkgPath);
        if (pkgRes.ok && pkgRes.data) {
          const pub = typeof pkgRes.data.publisher === 'string' ? pkgRes.data.publisher : '';
          const pkgName = typeof pkgRes.data.name === 'string' ? pkgRes.data.name : dirEntry.name;
          name = pub ? `${pub}.${pkgName}` : pkgName;
          if (typeof pkgRes.data.version === 'string') version = pkgRes.data.version;
        }
      }
      if (seenExt.has(normalizeName(name))) continue;
      const linkInfo = inspectLink(fullPath);
      items.push({
        id: makeItemId(agent, 'plugin', name, fullPath),
        name,
        normalizedName: normalizeName(name),
        agent,
        type: 'plugin',
        source: 'local',
        version,
        installPath: fullPath,
        realPath: linkInfo.realPath,
        isSymlink: linkInfo.isSymlink,
        symlinkTarget: linkInfo.symlinkTarget,
        configPath: isFile(pkgPath) ? pkgPath : undefined,
        lastModified: getLatestMtimeIso(fullPath, 1),
        lastUsed: undefined,
        isReferenced: true,
      });
    }
  }

  // 4. Optional project-level .cursor/
  if (projectCursorDir && hasProjectCursor) {
    rootPaths.push(projectCursorDir);
    const projMcp = path.join(projectCursorDir, 'mcp.json');
    if (isFile(projMcp)) {
      configPaths.push(projMcp);
      items.push(
        ...scanJsonMcpFile({
          agent,
          filePath: projMcp,
          parseErrors,
        }),
      );
    }
    items.push(
      ...scanSkillsDirectory({
        agent,
        dirPath: path.join(projectCursorDir, 'skills'),
      }),
    );
    items.push(
      ...scanCommandsDirectory({
        agent,
        dirPath: path.join(projectCursorDir, 'rules'),
        type: 'rule',
      }),
    );
  }

  return {
    agent,
    displayName: 'Cursor',
    installed: true,
    rootPaths,
    configPaths,
    items,
    parseErrors,
    notes,
  };
}
