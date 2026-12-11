import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { runFullScan } from '../analyzers/index.js';
import type { AgentPathOverrides } from '../types.js';
import { buildUnifyPlan } from '../unify/planner.js';
import { createDirectoryLink } from '../utils/fs-helpers.js';

function createTempSandbox(): { root: string; overrides: AgentPathOverrides; cleanup: () => void } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'api-inv-dup-'));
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

test('scans Claude Code + Codex accurately without omissions or double counting, reports uninstalled agents honestly', () => {
  const sb = createTempSandbox();
  try {
    // Claude Code: 1 plugin, 1 skill, 1 mcp
    const claudePluginDir = path.join(sb.overrides.claudeDir!, 'plugins', 'cache', 'demo-plugin');
    writeFile(path.join(claudePluginDir, 'README.md'), '# Demo Plugin');
    writeFile(
      path.join(sb.overrides.claudeDir!, 'plugins', 'installed_plugins.json'),
      JSON.stringify({
        version: 1,
        plugins: {
          'demo-plugin@claude-plugins-official': [
            { installPath: claudePluginDir, version: '1.2.0' },
          ],
        },
      }),
    );
    writeFile(
      path.join(sb.overrides.claudeDir!, 'skills', 'code-audit', 'SKILL.md'),
      '---\nname: code-audit\nversion: 1.0.0\n---\nAudit code',
    );
    writeFile(
      sb.overrides.claudeJsonPath!,
      JSON.stringify({
        mcpServers: {
          filesystem: { command: process.execPath, args: ['-v'] },
        },
      }),
    );

    // Codex: 1 skill (duplicate of code-audit with higher version), 1 builtin skill, 1 plugin
    writeFile(
      path.join(sb.overrides.codexDir!, 'skills', 'code-audit', 'SKILL.md'),
      '---\nname: code-audit\nversion: 2.1.0\n---\nAudit code v2',
    );
    writeFile(
      path.join(sb.overrides.codexDir!, 'skills', '.system', 'skill-installer', 'SKILL.md'),
      '---\nname: skill-installer\n---\nBuiltin',
    );
    writeFile(
      path.join(sb.overrides.codexDir!, 'config.toml'),
      `[plugins."my-codex-tool@custom-market"]\nenabled = true\n`,
    );

    const report = runFullScan({ overrides: sb.overrides });

    const claude = report.agents.find((a) => a.agent === 'claude-code')!;
    const codex = report.agents.find((a) => a.agent === 'codex')!;
    const cursor = report.agents.find((a) => a.agent === 'cursor')!;
    const dsh = report.agents.find((a) => a.agent === 'dsh')!;
    const antigravity = report.agents.find((a) => a.agent === 'antigravity')!;

    assert.equal(claude.installed, true);
    assert.equal(codex.installed, true);
    assert.equal(cursor.installed, false);
    assert.equal(dsh.installed, false);
    assert.equal(antigravity.installed, false);
    assert.equal(report.summary.installedAgents, 2);

    // Exact counts (builtin excluded by default)
    assert.equal(claude.items.length, 3);
    assert.equal(codex.items.length, 2);
    assert.equal(report.summary.totalItems, 5);

    // Duplicate detection picks higher semver (codex 2.1.0 > claude-code 1.0.0)
    assert.equal(report.duplicates.length, 1);
    const dup = report.duplicates[0];
    assert.equal(dup.normalizedName, 'code-audit');
    assert.equal(dup.recommendedKeepAgent, 'codex');
    assert.deepEqual([...dup.agents].sort(), ['claude-code', 'codex']);
  } finally {
    sb.cleanup();
  }
});

test('treats symlinked/junctioned skills pointing to ~/.agents/skills as shared, not duplicated', () => {
  const sb = createTempSandbox();
  try {
    const sharedSkill = path.join(sb.overrides.sharedAgentsDir!, 'skills', 'shared-helper');
    writeFile(
      path.join(sharedSkill, 'SKILL.md'),
      '---\nname: shared-helper\nversion: 1.5.0\n---\nShared skill',
    );

    const antigravitySkillsDir = path.join(sb.overrides.geminiDir!, 'config', 'skills');
    fs.mkdirSync(antigravitySkillsDir, { recursive: true });
    createDirectoryLink(sharedSkill, path.join(antigravitySkillsDir, 'shared-helper'));

    const report = runFullScan({ overrides: sb.overrides });

    assert.equal(report.duplicates.length, 0);
    assert.equal(report.sharedGroups.length, 1);
    assert.equal(report.sharedGroups[0].normalizedName, 'shared-helper');
    assert.deepEqual([...report.sharedGroups[0].agents].sort(), ['antigravity', 'shared']);
  } finally {
    sb.cleanup();
  }
});

test('aggregates DSH multi-profile plugins without double counting and flags profile version drift', () => {
  const sb = createTempSandbox();
  try {
    writeFile(
      path.join(sb.overrides.dshDir!, 'profiles', 'desktop', 'package.json'),
      JSON.stringify({ dependencies: { 'dsh-ppt': '1.0.0', 'dsh-ops': '2.0.0' } }),
    );
    writeFile(
      path.join(sb.overrides.dshDir!, 'profiles', 'acp', 'package.json'),
      JSON.stringify({ dependencies: { 'dsh-ppt': '1.2.0', 'dsh-ops': '2.0.0' } }),
    );

    // Also add an Antigravity plugin with same normalized name to verify heterogeneous plugin handling
    writeFile(
      path.join(sb.overrides.geminiDir!, 'config', 'plugins', 'dsh-ppt', 'plugin.json'),
      JSON.stringify({ name: 'dsh-ppt', version: '1.0.0' }),
    );

    const report = runFullScan({ overrides: sb.overrides });
    const dsh = report.agents.find((a) => a.agent === 'dsh')!;
    assert.equal(dsh.installed, true);
    assert.equal(dsh.items.length, 2); // deduplicated across desktop & acp

    const driftIssues = report.healthIssues.filter((i) => i.code === 'profile-version-drift');
    assert.equal(driftIssues.length, 1);
    assert.equal(driftIssues[0].itemName, 'dsh-ppt');

    // Cross-agent plugin overlap should be marked heterogeneous & non-auto-executable
    assert.equal(report.duplicates.length, 1);
    assert.equal(report.duplicates[0].heterogeneousPlugin, true);
    const plan = buildUnifyPlan(report, { overrides: sb.overrides });
    assert.equal(plan.actions.length, 1);
    assert.equal(plan.actions[0].kind, 'manual-plugin-review');
    assert.equal(plan.actions[0].executable, false);
  } finally {
    sb.cleanup();
  }
});
