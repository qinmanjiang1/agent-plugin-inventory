import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { parse as parseToml } from 'smol-toml';
import { runFullScan } from '../analyzers/index.js';
import type { AgentPathOverrides } from '../types.js';
import { applyUnifyPlan } from '../unify/executor.js';
import { buildUnifyPlan } from '../unify/planner.js';
import { restoreFromBackup } from '../unify/restore.js';
import { getHistoryFilePath } from '../utils/backup.js';
import { assertSafePath, inspectLink, isForbiddenPath } from '../utils/fs-helpers.js';

function createTempSandbox(): { root: string; overrides: AgentPathOverrides; cleanup: () => void } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'api-inv-unify-'));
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

function snapshotTree(dir: string): Map<string, string> {
  const snap = new Map<string, string>();
  const walk = (cur: string): void => {
    for (const entry of fs.readdirSync(cur, { withFileTypes: true })) {
      const full = path.join(cur, entry.name);
      const rel = path.relative(dir, full);
      const lst = fs.lstatSync(full);
      if (lst.isSymbolicLink()) {
        snap.set(rel, `symlink:${fs.readlinkSync(full)}`);
      } else if (lst.isDirectory()) {
        snap.set(rel, 'dir');
        walk(full);
      } else {
        snap.set(rel, `file:${fs.readFileSync(full, 'utf8')}`);
      }
    }
  };
  walk(dir);
  return snap;
}

test('unify dry-run makes zero disk changes, while apply backs up, unifies (preserving secrets & comments), logs history, and restore rolls back cleanly', () => {
  const sb = createTempSandbox();
  try {
    // Setup duplicate skill: shared pool v2.0.0 vs claude-code v1.0.0
    const sharedSkillDir = path.join(sb.overrides.sharedAgentsDir!, 'skills', 'refactor-pro');
    const claudeSkillDir = path.join(sb.overrides.claudeDir!, 'skills', 'refactor-pro');
    writeFile(
      path.join(sharedSkillDir, 'SKILL.md'),
      '---\nname: refactor-pro\nversion: 2.0.0\n---\nCanonical v2',
    );
    writeFile(
      path.join(claudeSkillDir, 'SKILL.md'),
      '---\nname: refactor-pro\nversion: 1.0.0\n---\nOld v1',
    );

    // Setup conflicting MCP: claude-code (canonical) vs codex (TOML with comments & secret)
    const claudeMcpPath = sb.overrides.claudeJsonPath!;
    const codexTomlPath = path.join(sb.overrides.codexDir!, 'config.toml');
    const codexSecret = 'sk-codex-private-secret-777888999';

    writeFile(
      claudeMcpPath,
      JSON.stringify(
        {
          mcpServers: {
            search: {
              command: process.execPath,
              args: ['-v', '--unified'],
              env: {
                LOG_LEVEL: 'info',
                SEARCH_API_KEY: 'sk-claude-private-secret-111222333',
              },
            },
          },
        },
        null,
        2,
      ),
    );
    const originalCodexToml = [
      '# Keep this user comment intact!',
      'model = "gpt-5"',
      '',
      '[mcp_servers.search]',
      `command = ${JSON.stringify(process.execPath)}`,
      'args = ["-v", "--legacy"]',
      '',
      '[mcp_servers.search.env]',
      'LOG_LEVEL = "warn"',
      `SEARCH_API_KEY = ${JSON.stringify(codexSecret)}`,
      '',
      '[desktop]',
      'theme = "dark"',
      '',
    ].join('\n');
    writeFile(codexTomlPath, originalCodexToml);

    // Make claudeJson slightly newer so it wins canonical tie-break
    const newer = new Date(Date.now() + 5000);
    fs.utimesSync(claudeMcpPath, newer, newer);

    // 1. Snapshot before dry-run
    const beforeDryRun = snapshotTree(sb.root);
    const report = runFullScan({ overrides: sb.overrides });
    const plan = buildUnifyPlan(report, { overrides: sb.overrides });
    const afterDryRun = snapshotTree(sb.root);

    // Acceptance criterion 4: zero disk mutations during dry-run
    assert.deepEqual(afterDryRun, beforeDryRun);
    assert.equal(fs.existsSync(sb.overrides.stateDir!), false);
    assert.equal(plan.actions.length, 2);

    // 2. Execute apply
    const applyRes = applyUnifyPlan(plan, {
      overrides: sb.overrides,
      now: new Date('2026-12-11T19:30:00Z'),
    });

    assert.equal(applyRes.results.every((r) => r.status === 'ok'), true);
    assert.ok(applyRes.manifestPath && fs.existsSync(applyRes.manifestPath));
    assert.equal(fs.existsSync(getHistoryFilePath(sb.overrides.stateDir!)), true);

    // Verify claude skill is now a symlink pointing to shared skill
    const linkInfo = inspectLink(claudeSkillDir);
    assert.equal(linkInfo.isSymlink, true);
    assert.equal(linkInfo.targetExists, true);

    // Verify Codex TOML updated args & LOG_LEVEL, preserved user comment AND preserved codexSecret!
    const updatedTomlText = fs.readFileSync(codexTomlPath, 'utf8');
    assert.ok(updatedTomlText.includes('# Keep this user comment intact!'));
    assert.ok(updatedTomlText.includes('theme = "dark"'));
    const parsedToml = parseToml(updatedTomlText) as Record<string, any>;
    assert.deepEqual(parsedToml.mcp_servers.search.args, ['-v', '--unified']);
    assert.equal(parsedToml.mcp_servers.search.env.LOG_LEVEL, 'info');
    assert.equal(parsedToml.mcp_servers.search.env.SEARCH_API_KEY, codexSecret);

    // 3. Re-scan after apply: zero duplicates & zero non-secret conflicts!
    const postApplyReport = runFullScan({ overrides: sb.overrides });
    assert.equal(postApplyReport.duplicates.length, 0);
    assert.equal(postApplyReport.sharedGroups.length, 1);

    // 4. Restore from backup and verify original files/content return intact
    const restoreRes = restoreFromBackup(applyRes.backupTimestamp, {
      overrides: sb.overrides,
      dryRun: false,
    });
    assert.equal(restoreRes.results.every((r) => r.status === 'ok'), true);

    const restoredLinkInfo = inspectLink(claudeSkillDir);
    assert.equal(restoredLinkInfo.isSymlink, false);
    assert.ok(
      fs.readFileSync(path.join(claudeSkillDir, 'SKILL.md'), 'utf8').includes('Old v1'),
    );
    assert.equal(fs.readFileSync(codexTomlPath, 'utf8'), originalCodexToml);
  } finally {
    sb.cleanup();
  }
});

test('hard safety guardrail blocks .env, .ssh, .git, and private keys', () => {
  assert.equal(isForbiddenPath('/tmp/project/.env'), true);
  assert.equal(isForbiddenPath('/tmp/project/.env.local'), true);
  assert.equal(isForbiddenPath('/home/user/.ssh/id_rsa'), true);
  assert.equal(isForbiddenPath('/tmp/repo/.git/config'), true);
  assert.equal(isForbiddenPath('/home/user/server.pem'), true);
  assert.throws(() => assertSafePath('/tmp/project/.env', '读取'), /安全红线拦截/);
});

test('marks DSH custom-json mcp_connector.json conflicts as non-auto-executable to prevent corruption', () => {
  const sb = createTempSandbox();
  try {
    const claudeMcpPath = sb.overrides.claudeJsonPath!;
    const dshConnectorPath = path.join(sb.overrides.dshDir!, 'storages', 'mcp_connector.json');

    writeFile(
      claudeMcpPath,
      JSON.stringify({
        mcpServers: {
          mytool: { command: process.execPath, args: ['-v', '--v2'] },
        },
      }),
    );
    writeFile(
      dshConnectorPath,
      JSON.stringify({
        tables: {
          connections: {
            conn1: { name: 'mytool', command: process.execPath, args: ['-v', '--v1'] },
          },
        },
      }),
    );

    const newer = new Date(Date.now() + 5000);
    fs.utimesSync(claudeMcpPath, newer, newer);

    const report = runFullScan({ overrides: sb.overrides });
    assert.equal(report.mcpConflicts.length, 1);

    const plan = buildUnifyPlan(report, { overrides: sb.overrides });
    assert.equal(plan.actions.length, 1);
    assert.equal(plan.actions[0].targetAgent, 'dsh');
    assert.equal(plan.actions[0].executable, false);
    assert.equal(plan.actions[0].enabled, false);
  } finally {
    sb.cleanup();
  }
});
