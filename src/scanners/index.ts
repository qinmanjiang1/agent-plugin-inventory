import type { AgentScanResult, ScanOptions } from '../types.js';
import { resolveEnvPaths } from '../utils/fs-helpers.js';
import { scanAntigravity } from './antigravity.js';
import { scanClaudeCode } from './claude-code.js';
import { scanCodex } from './codex.js';
import { scanCursor } from './cursor.js';
import { scanDsh } from './dsh.js';
import { scanSharedAgentsPool } from './shared-agents.js';

export function scanAllAgents(options?: ScanOptions): AgentScanResult[] {
  const envPaths = resolveEnvPaths(options?.overrides);
  const projectDir = options?.projectDir;

  return [
    scanClaudeCode(envPaths, projectDir),
    scanCodex(envPaths, projectDir),
    scanDsh(envPaths),
    scanAntigravity(envPaths, projectDir),
    scanCursor(envPaths, projectDir),
    scanSharedAgentsPool(envPaths),
  ];
}

export {
  scanClaudeCode,
  scanCodex,
  scanDsh,
  scanAntigravity,
  scanCursor,
  scanSharedAgentsPool,
};
