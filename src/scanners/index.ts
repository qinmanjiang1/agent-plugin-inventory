import type { AgentScanResult, ScanOptions } from '../types.js';
import { resolveEnvPaths } from '../utils/fs-helpers.js';
import { scanAntigravity } from './antigravity.js';
import { scanClaudeCode } from './claude-code.js';
import { scanCline } from './cline.js';
import { scanCodex } from './codex.js';
import { scanCursor } from './cursor.js';
import { scanDsh } from './dsh.js';
import { scanGeminiCli } from './gemini-cli.js';
import { scanOpenCode } from './opencode.js';
import { scanSharedAgentsPool } from './shared-agents.js';
import { scanWindsurf } from './windsurf.js';

export function scanAllAgents(options?: ScanOptions): AgentScanResult[] {
  const envPaths = resolveEnvPaths(options?.overrides);
  const projectDir = options?.projectDir;

  return [
    scanClaudeCode(envPaths, projectDir),
    scanCodex(envPaths, projectDir),
    scanDsh(envPaths),
    scanAntigravity(envPaths, projectDir),
    scanCursor(envPaths, projectDir),
    scanWindsurf(envPaths, projectDir),
    scanGeminiCli(envPaths, projectDir),
    scanOpenCode(envPaths, projectDir),
    scanCline(envPaths, projectDir),
    scanSharedAgentsPool(envPaths),
  ];
}

export {
  scanClaudeCode,
  scanCodex,
  scanDsh,
  scanAntigravity,
  scanCursor,
  scanWindsurf,
  scanGeminiCli,
  scanOpenCode,
  scanCline,
  scanSharedAgentsPool,
};
