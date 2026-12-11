import path from 'node:path';
import type { AgentScanResult, InventoryItem, ParseErrorRecord } from '../types.js';
import { isDirectory, isFile, type ResolvedEnvPaths } from '../utils/fs-helpers.js';
import {
  scanCommandsDirectory,
  scanJsonMcpFile,
  scanSkillsDirectory,
} from './common.js';

export function scanWindsurf(
  envPaths: ResolvedEnvPaths,
  projectDir?: string,
): AgentScanResult {
  const agent = 'windsurf' as const;
  const rootPaths: string[] = [];
  const configPaths: string[] = [];
  const items: InventoryItem[] = [];
  const parseErrors: ParseErrorRecord[] = [];
  const notes: string[] = [];

  const windsurfExists = isDirectory(envPaths.windsurfDir);
  const projectWindsurfDir = projectDir ? path.join(projectDir, '.windsurf') : undefined;
  const hasProject = projectWindsurfDir !== undefined && isDirectory(projectWindsurfDir);

  if (!windsurfExists && !hasProject) {
    return {
      agent,
      displayName: 'Windsurf',
      installed: false,
      rootPaths: [],
      configPaths: [],
      items: [],
      parseErrors: [],
      notes: ['未安装 / 未找到 (~/.codeium/windsurf 不存在)'],
    };
  }

  if (windsurfExists) {
    rootPaths.push(envPaths.windsurfDir);
    const mcpPath = path.join(envPaths.windsurfDir, 'mcp_config.json');
    if (isFile(mcpPath)) {
      configPaths.push(mcpPath);
      items.push(...scanJsonMcpFile({ agent, filePath: mcpPath, parseErrors }));
    }
    items.push(
      ...scanSkillsDirectory({
        agent,
        dirPath: path.join(envPaths.windsurfDir, 'skills'),
      }),
    );
    items.push(
      ...scanCommandsDirectory({
        agent,
        dirPath: path.join(envPaths.windsurfDir, 'memories'),
        type: 'rule',
      }),
    );
  }

  if (projectWindsurfDir && hasProject) {
    rootPaths.push(projectWindsurfDir);
    items.push(
      ...scanSkillsDirectory({
        agent,
        dirPath: path.join(projectWindsurfDir, 'skills'),
      }),
    );
    items.push(
      ...scanCommandsDirectory({
        agent,
        dirPath: path.join(projectWindsurfDir, 'rules'),
        type: 'rule',
      }),
    );
    items.push(
      ...scanCommandsDirectory({
        agent,
        dirPath: path.join(projectWindsurfDir, 'workflows'),
        type: 'command',
      }),
    );
  }

  return {
    agent,
    displayName: 'Windsurf',
    installed: true,
    rootPaths,
    configPaths,
    items,
    parseErrors,
    notes,
  };
}
