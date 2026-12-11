import path from 'node:path';
import type { AgentScanResult, InventoryItem, ParseErrorRecord } from '../types.js';
import { isDirectory, isFile, type ResolvedEnvPaths } from '../utils/fs-helpers.js';
import {
  scanCommandsDirectory,
  scanJsonMcpFile,
  scanSkillsDirectory,
} from './common.js';

/**
 * Scans Cline & Roo Code (VS Code extension MCP settings + ~/.cline / ~/.roo skills & project rules).
 */
export function scanCline(
  envPaths: ResolvedEnvPaths,
  projectDir?: string,
): AgentScanResult {
  const agent = 'cline' as const;
  const rootPaths: string[] = [];
  const configPaths: string[] = [];
  const items: InventoryItem[] = [];
  const parseErrors: ParseErrorRecord[] = [];
  const notes: string[] = [];

  const clineMcpPath = path.join(
    envPaths.vscodeUserDir,
    'globalStorage',
    'saoudrizwan.claude-dev',
    'settings',
    'cline_mcp_settings.json',
  );
  const rooMcpPath = path.join(
    envPaths.vscodeUserDir,
    'globalStorage',
    'rooveterinaryinc.roo-cline',
    'settings',
    'mcp_settings.json',
  );

  const hasClineMcp = isFile(clineMcpPath);
  const hasRooMcp = isFile(rooMcpPath);
  const hasClineDir = isDirectory(envPaths.clineDir);
  const hasRooDir = isDirectory(envPaths.rooDir);

  const projectClineRules = projectDir ? path.join(projectDir, '.clinerules') : undefined;
  const projectRooRules = projectDir ? path.join(projectDir, '.roo', 'rules') : undefined;
  const hasProject =
    (projectClineRules !== undefined && isDirectory(projectClineRules)) ||
    (projectRooRules !== undefined && isDirectory(projectRooRules));

  if (!hasClineMcp && !hasRooMcp && !hasClineDir && !hasRooDir && !hasProject) {
    return {
      agent,
      displayName: 'Cline / Roo Code',
      installed: false,
      rootPaths: [],
      configPaths: [],
      items: [],
      parseErrors: [],
      notes: ['未安装 / 未找到 (VS Code Cline/Roo globalStorage 与 ~/.cline、~/.roo 均不存在)'],
    };
  }

  if (hasClineMcp) {
    rootPaths.push(path.dirname(clineMcpPath));
    configPaths.push(clineMcpPath);
    items.push(...scanJsonMcpFile({ agent, filePath: clineMcpPath, parseErrors }));
  }

  if (hasRooMcp) {
    rootPaths.push(path.dirname(rooMcpPath));
    configPaths.push(rooMcpPath);
    items.push(...scanJsonMcpFile({ agent, filePath: rooMcpPath, parseErrors }));
  }

  if (hasClineDir) {
    rootPaths.push(envPaths.clineDir);
    items.push(
      ...scanSkillsDirectory({
        agent,
        dirPath: path.join(envPaths.clineDir, 'skills'),
      }),
    );
  }

  if (hasRooDir) {
    rootPaths.push(envPaths.rooDir);
    items.push(
      ...scanSkillsDirectory({
        agent,
        dirPath: path.join(envPaths.rooDir, 'skills'),
      }),
    );
  }

  if (projectClineRules && isDirectory(projectClineRules)) {
    rootPaths.push(projectClineRules);
    items.push(
      ...scanCommandsDirectory({
        agent,
        dirPath: projectClineRules,
        type: 'rule',
      }),
    );
  }

  if (projectRooRules && isDirectory(projectRooRules)) {
    rootPaths.push(projectRooRules);
    items.push(
      ...scanCommandsDirectory({
        agent,
        dirPath: projectRooRules,
        type: 'rule',
      }),
    );
  }

  return {
    agent,
    displayName: 'Cline / Roo Code',
    installed: true,
    rootPaths,
    configPaths,
    items,
    parseErrors,
    notes,
  };
}
