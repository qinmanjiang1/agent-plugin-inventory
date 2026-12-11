import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { runFullScan } from '../analyzers/index.js';
import { sanitizeReportForJson } from '../reporters/console.js';
import { renderMarkdownReport } from '../reporters/markdown.js';
import type { AgentPathOverrides } from '../types.js';
import { buildUnifyPlan } from '../unify/planner.js';
import { REDACTED_VALUE } from '../utils/redact.js';

function createTempSandbox(): { root: string; overrides: AgentPathOverrides; cleanup: () => void } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'api-inv-health-'));
  const overrides: AgentPathOverrides = {
    homeDir: root,
    appDataDir: path.join(root, 'AppData'),
    localAppDataDir: path.join(root, 'LocalAppData'),
    claudeDir: path.join(root, '.claude'),
    claudeJsonPath: path.join(root, '.claude.json'),
    codexDir: path.join(root, '.codex'),
    dshDir: path.join(root, '.dsh'),
    geminiDir: path.join(root, '.gemini'),
    cursorDir: path.join(root, '.cursor'),
    cursorUserDir: path.join(root, 'AppData', 'Cursor', 'User'),
    sharedAgentsDir: path.join(root, '.agents'),
    stateDir: path.join(root, '.agent-plugin-inventory'),
  };
  return {
    root,
    overrides,
    cleanup: () => fs.rmSync(root, { recursive: true, force: true }),
  };
}

function writeFile(filePath: string, content: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, 'utf8');
}

test('detects MCP conflicts across agents and strictly redacts secrets across all outputs', () => {
  const sb = createTempSandbox();
  const secretA = 'sk-super-secret-token-alpha-123456';
  const secretB = 'sk-super-secret-token-beta-987654';
  try {
    writeFile(
      sb.overrides.claudeJsonPath!,
      JSON.stringify({
        mcpServers: {
          github: {
            command: process.execPath,
            args: ['-v', '--mode=fast'],
            env: {
              LOG_LEVEL: 'info',
              GITHUB_TOKEN: secretA,
            },
          },
        },
      }),
    );

    writeFile(
      path.join(sb.overrides.codexDir!, 'config.toml'),
      [
        '[mcp_servers.github]',
        `command = ${JSON.stringify(process.execPath)}`,
        'args = ["-v", "--mode=slow"]',
        '',
        '[mcp_servers.github.env]',
        'LOG_LEVEL = "debug"',
        `GITHUB_TOKEN = ${JSON.stringify(secretB)}`,
        '',
      ].join('\n'),
    );

    const report = runFullScan({ overrides: sb.overrides });
    assert.equal(report.mcpConflicts.length, 1);

    const conflict = report.mcpConflicts[0];
    assert.equal(conflict.normalizedName, 'github');
    const diffFields = conflict.differences.map((d) => d.field);
    assert.ok(diffFields.includes('args'));
    assert.ok(diffFields.includes('env'));
    assert.equal(conflict.unifiedRedacted.env?.GITHUB_TOKEN, REDACTED_VALUE);

    const plan = buildUnifyPlan(report, { overrides: sb.overrides });
    const jsonOut = JSON.stringify(sanitizeReportForJson(report));
    const planOut = JSON.stringify(plan);
    const mdOut = renderMarkdownReport(report, plan);

    for (const serialized of [jsonOut, planOut, mdOut]) {
      assert.equal(serialized.includes(secretA), false, 'Output leaked secretA');
      assert.equal(serialized.includes(secretB), false, 'Output leaked secretB');
    }
  } finally {
    sb.cleanup();
  }
});

test('flags broken JSON/TOML configs, invalid paths, unlaunchable MCPs, and 90-day stale skills without crashing', () => {
  const sb = createTempSandbox();
  try {
    // 1. Broken JSON MCP config in Antigravity
    writeFile(
      path.join(sb.overrides.geminiDir!, 'config', 'mcp_config.json'),
      '{ "mcpServers": { "broken": [ unclosed json',
    );

    // 2. Broken TOML in Codex
    writeFile(
      path.join(sb.overrides.codexDir!, 'config.toml'),
      '[mcp_servers.bad\ncommand = "node"\n',
    );

    // 3. Invalid path in Claude installed_plugins.json + unlaunchable MCPs in Cursor
    writeFile(
      path.join(sb.overrides.claudeDir!, 'plugins', 'installed_plugins.json'),
      JSON.stringify({
        plugins: {
          'ghost-plugin@official': [
            { installPath: path.join(sb.root, 'does-not-exist-dir'), version: '1.0.0' },
          ],
        },
      }),
    );

    writeFile(
      path.join(sb.overrides.cursorDir!, 'mcp.json'),
      JSON.stringify({
        mcpServers: {
          missingBin: { command: 'definitely-not-installed-binary-xyz-999', args: [] },
          missingScript: {
            command: process.execPath,
            args: [path.join(sb.root, 'missing-server.mjs')],
          },
        },
      }),
    );

    // 4. Stale skill (>90 days old) vs builtin skill (>90 days old)
    const staleSkillDir = path.join(sb.overrides.cursorDir!, 'skills', 'ancient-skill');
    const staleSkillMd = path.join(staleSkillDir, 'SKILL.md');
    writeFile(staleSkillMd, '---\nname: ancient-skill\n---\nOld skill');

    const builtinSkillDir = path.join(sb.overrides.codexDir!, 'skills', '.system', 'sys-old');
    const builtinSkillMd = path.join(builtinSkillDir, 'SKILL.md');
    writeFile(builtinSkillMd, '---\nname: sys-old\n---\nSystem skill');

    const oldDate = new Date('2025-01-01T00:00:00Z');
    fs.utimesSync(staleSkillMd, oldDate, oldDate);
    fs.utimesSync(staleSkillDir, oldDate, oldDate);
    fs.utimesSync(builtinSkillMd, oldDate, oldDate);
    fs.utimesSync(builtinSkillDir, oldDate, oldDate);

    const report = runFullScan({
      overrides: sb.overrides,
      now: new Date('2026-12-11T00:00:00Z'),
      includeBuiltin: true,
    });

    const broken = report.healthIssues.filter((i) => i.code === 'broken-config');
    assert.equal(broken.length, 2);

    const invalidPaths = report.healthIssues.filter((i) => i.code === 'invalid-path');
    assert.equal(invalidPaths.length, 1);
    assert.equal(invalidPaths[0].itemName, 'ghost-plugin');

    const cannotStart = report.healthIssues.filter((i) => i.code === 'cannot-start');
    assert.equal(cannotStart.length, 2);

    const stale = report.healthIssues.filter((i) => i.code === 'stale-90d');
    assert.equal(stale.length, 1);
    assert.equal(stale[0].itemName, 'ancient-skill'); // builtin sys-old must NOT be flagged
  } finally {
    sb.cleanup();
  }
});
