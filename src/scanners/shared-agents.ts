import path from 'node:path';
import type { AgentScanResult, InventoryItem, ParseErrorRecord } from '../types.js';
import {
  isDirectory,
  isFile,
  normalizeName,
  type ResolvedEnvPaths,
  safeReadJson,
} from '../utils/fs-helpers.js';
import { scanSkillsDirectory } from './common.js';

export function scanSharedAgentsPool(envPaths: ResolvedEnvPaths): AgentScanResult {
  const agent = 'shared' as const;
  const rootPaths: string[] = [];
  const configPaths: string[] = [];
  const parseErrors: ParseErrorRecord[] = [];
  const notes: string[] = [];

  if (!isDirectory(envPaths.sharedAgentsDir)) {
    return {
      agent,
      displayName: '共享 Skill 池 (~/.agents)',
      installed: false,
      rootPaths: [],
      configPaths: [],
      items: [],
      parseErrors: [],
      notes: ['未找到共享 Skill 池 (~/.agents)'],
    };
  }

  rootPaths.push(envPaths.sharedAgentsDir);

  const lockMeta = new Map<
    string,
    { version?: string; source?: string; installedAt?: string; updatedAt?: string }
  >();
  const lockPath = path.join(envPaths.sharedAgentsDir, '.skill-lock.json');
  if (isFile(lockPath)) {
    configPaths.push(lockPath);
    const lockRes = safeReadJson<Record<string, unknown>>(lockPath);
    if (!lockRes.ok) {
      parseErrors.push({
        agent,
        configPath: lockPath,
        format: 'json',
        message: lockRes.error,
      });
    } else if (
      lockRes.data &&
      typeof lockRes.data.skills === 'object' &&
      lockRes.data.skills !== null
    ) {
      for (const [k, raw] of Object.entries(
        lockRes.data.skills as Record<string, unknown>,
      )) {
        if (!raw || typeof raw !== 'object') continue;
        const obj = raw as Record<string, unknown>;
        lockMeta.set(normalizeName(k), {
          version: typeof obj.version === 'string' ? obj.version : undefined,
          source:
            typeof obj.source === 'string'
              ? obj.source
              : typeof obj.sourceUrl === 'string'
                ? obj.sourceUrl
                : undefined,
          installedAt: typeof obj.installedAt === 'string' ? obj.installedAt : undefined,
          updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : undefined,
        });
      }
    }
  }

  const items: InventoryItem[] = scanSkillsDirectory({
    agent,
    dirPath: path.join(envPaths.sharedAgentsDir, 'skills'),
    defaultSource: 'local',
    lockMeta,
  });

  return {
    agent,
    displayName: '共享 Skill 池 (~/.agents)',
    installed: true,
    rootPaths,
    configPaths,
    items,
    parseErrors,
    notes,
  };
}
