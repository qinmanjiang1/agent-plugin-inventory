import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { runFullScan } from '../analyzers/index.js';
import { renderShareableSvgCard, renderShareableTextCard } from '../reporters/card.js';
import type { AgentPathOverrides } from '../types.js';
import { restoreFromBackup } from '../unify/restore.js';
import { applySkillSyncPlan, buildSkillSyncPlan } from '../unify/sync.js';
import { inspectLink } from '../utils/fs-helpers.js';

function createTempSandbox(): { root: string; overrides: AgentPathOverrides; cleanup: () => void } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'api-inv-ext-'));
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
    windsurfDir: path.join(root, '.codeium', 'windsurf'),
    opencodeDir: path.join(root, '.config', 'opencode'),
    clineDir: path.join(root, '.cline'),
    rooDir: path.join(root, '.roo'),
    vscodeUserDir: path.join(root, 'AppData', 'Code', 'User'),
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

test('scans Windsurf, Gemini CLI (without duplicating Antigravity), OpenCode JSONC, and Cline/Roo', () => {
  const sb = createTempSandbox();
  try {
    // Windsurf
    writeFile(
      path.join(sb.overrides.windsurfDir!, 'mcp_config.json'),
      JSON.stringify({ mcpServers: { postgres: { command: process.execPath, args: ['-v'] } } }),
    );
    writeFile(
      path.join(sb.overrides.windsurfDir!, 'skills', 'windsurf-skill', 'SKILL.md'),
      '---\nname: windsurf-skill\nversion: 1.0.0\n---\nWS skill',
    );

    // Gemini CLI + Antigravity side-by-side in ~/.gemini (must not double-count each other)
    writeFile(
      path.join(sb.overrides.geminiDir!, 'settings.json'),
      JSON.stringify({ mcpServers: { gcliMcp: { command: process.execPath, args: ['-v'] } } }),
    );
    writeFile(
      path.join(sb.overrides.geminiDir!, 'config', 'mcp_config.json'),
      JSON.stringify({ mcpServers: { agyMcp: { command: process.execPath, args: ['-v'] } } }),
    );

    // OpenCode JSONC with comments & array command
    writeFile(
      path.join(sb.overrides.opencodeDir!, 'opencode.jsonc'),
      `{
        // JSONC comment
        "plugin": ["opencode-super-plugin@1.4.0"],
        "mcp": {
          "fetch": {
            "command": [${JSON.stringify(process.execPath)}, "-v"],
            "environment": { "LOG_LEVEL": "info" }
          }
        }
      }`,
    );

    // Cline / Roo Code
    writeFile(
      path.join(
        sb.overrides.vscodeUserDir!,
        'globalStorage',
        'saoudrizwan.claude-dev',
        'settings',
        'cline_mcp_settings.json',
      ),
      JSON.stringify({ mcpServers: { clineTool: { command: process.execPath, args: ['-v'] } } }),
    );

    const report = runFullScan({ overrides: sb.overrides });
    const get = (id: string) => report.agents.find((a) => a.agent === id)!;

    assert.equal(get('windsurf').installed, true);
    assert.equal(get('windsurf').items.length, 2);

    assert.equal(get('gemini-cli').installed, true);
    assert.equal(get('gemini-cli').items.length, 1);
    assert.equal(get('gemini-cli').items[0].name, 'gcliMcp');

    assert.equal(get('antigravity').installed, true);
    assert.equal(get('antigravity').items.length, 1);
    assert.equal(get('antigravity').items[0].name, 'agyMcp');

    assert.equal(get('opencode').installed, true);
    assert.equal(get('opencode').items.length, 2);

    assert.equal(get('cline').installed, true);
    assert.equal(get('cline').items.length, 1);
    assert.equal(report.summary.totalAgentsSupported, 9);
    assert.equal(report.summary.installedAgents, 5);
  } finally {
    sb.cleanup();
  }
});

test('syncs a skill across agents via symlink/junction, backs up existing target, and restores cleanly', () => {
  const sb = createTempSandbox();
  try {
    const claudeSkill = path.join(sb.overrides.claudeDir!, 'skills', 'super-review');
    const codexSkill = path.join(sb.overrides.codexDir!, 'skills', 'super-review');
    const cursorSkill = path.join(sb.overrides.cursorDir!, 'skills', 'super-review');

    writeFile(path.join(claudeSkill, 'SKILL.md'), '---\nname: super-review\nversion: 3.0.0\n---\nCanonical v3');
    writeFile(path.join(codexSkill, 'SKILL.md'), '---\nname: super-review\nversion: 1.0.0\n---\nOld Codex Copy');
    fs.mkdirSync(sb.overrides.cursorDir!, { recursive: true });

    const report = runFullScan({ overrides: sb.overrides });
    const syncPlan = buildSkillSyncPlan(report, 'super-review', ['codex', 'cursor'], {
      overrides: sb.overrides,
      sourceAgent: 'claude-code',
    });

    assert.equal(syncPlan.targets.length, 2);
    assert.equal(syncPlan.targets[0].status, 'replace-with-link');
    assert.equal(syncPlan.targets[0].willBackup, true);
    assert.equal(syncPlan.targets[1].status, 'create-link');

    const res = applySkillSyncPlan(syncPlan, { overrides: sb.overrides });
    assert.equal(res.results.every((r) => r.status === 'ok'), true);
    assert.ok(res.backupTimestamp);

    assert.equal(inspectLink(codexSkill).isSymlink, true);
    assert.equal(inspectLink(cursorSkill).isSymlink, true);

    // Re-scan should show zero duplicates and 1 shared group across all 3 agents!
    const postReport = runFullScan({ overrides: sb.overrides });
    assert.equal(postReport.duplicates.length, 0);
    assert.equal(postReport.sharedGroups.length, 1);
    assert.deepEqual([...postReport.sharedGroups[0].agents].sort(), ['claude-code', 'codex', 'cursor']);

    // Restoring backup returns codexSkill to its original non-symlink copy
    restoreFromBackup(res.backupTimestamp!, { overrides: sb.overrides, dryRun: false });
    assert.equal(inspectLink(codexSkill).isSymlink, false);
    assert.ok(fs.readFileSync(path.join(codexSkill, 'SKILL.md'), 'utf8').includes('Old Codex Copy'));
  } finally {
    sb.cleanup();
  }
});

test('shareable audit cards (text & SVG) contain zero local paths or secrets', () => {
  const sb = createTempSandbox();
  const secret = 'sk-never-leak-into-card-12345678';
  try {
    writeFile(
      sb.overrides.claudeJsonPath!,
      JSON.stringify({
        mcpServers: {
          github: { command: process.execPath, args: ['-v'], env: { GITHUB_TOKEN: secret } },
        },
      }),
    );
    const report = runFullScan({ overrides: sb.overrides });
    const txt = renderShareableTextCard(report);
    const svg = renderShareableSvgCard(report);

    for (const out of [txt, svg]) {
      assert.equal(out.includes(secret), false);
      assert.equal(out.includes(sb.root), false);
    }
    assert.ok(svg.startsWith('<svg'));
    assert.ok(svg.includes('npx agent-plugin-inventory ui'));
  } finally {
    sb.cleanup();
  }
});
