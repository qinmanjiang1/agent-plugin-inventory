import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { runFullScan } from '../analyzers/index.js';
import { handleMcpMessage } from '../mcp/server.js';
import type { AgentPathOverrides } from '../types.js';
import { renderOfflineHtmlReport, startDashboardServer } from '../ui/server.js';
import { buildUnifyPlan } from '../unify/planner.js';
import { inspectLink } from '../utils/fs-helpers.js';
import { REDACTED_VALUE } from '../utils/redact.js';

function createTempSandbox(): { root: string; overrides: AgentPathOverrides; cleanup: () => void } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'api-inv-ui-'));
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

test('offline HTML report embeds interactive dashboard, redacts secrets, and prevents script breakout', () => {
  const sb = createTempSandbox();
  const secret = 'sk-ultra-secret-html-99887766';
  try {
    writeFile(
      sb.overrides.claudeJsonPath!,
      JSON.stringify({
        mcpServers: {
          'evil</script>server': {
            command: process.execPath,
            args: ['-v'],
            env: { MY_API_KEY: secret },
          },
        },
      }),
    );

    const report = runFullScan({ overrides: sb.overrides });
    const plan = buildUnifyPlan(report, { overrides: sb.overrides });
    const html = renderOfflineHtmlReport(report, plan);

    assert.ok(html.startsWith('<!DOCTYPE html>'));
    assert.equal(html.includes(secret), false, 'Offline HTML leaked plaintext secret');
    assert.equal(html.includes(REDACTED_VALUE), true);
    assert.equal(html.includes('evil</script>server'), false, 'Unescaped </script> inside inline JSON');
    assert.equal(html.includes('evil\\u003c/script\\u003eserver'), true);
  } finally {
    sb.cleanup();
  }
});

test('local dashboard server enforces CSRF + YES confirmation, supports apply and backup restore via API', async () => {
  const sb = createTempSandbox();
  try {
    const sharedSkill = path.join(sb.overrides.sharedAgentsDir!, 'skills', 'demo-skill');
    const claudeSkill = path.join(sb.overrides.claudeDir!, 'skills', 'demo-skill');
    writeFile(
      path.join(sharedSkill, 'SKILL.md'),
      '---\nname: demo-skill\nversion: 2.0.0\n---\nCanonical',
    );
    writeFile(
      path.join(claudeSkill, 'SKILL.md'),
      '---\nname: demo-skill\nversion: 1.0.0\n---\nLegacy copy',
    );

    const running = await startDashboardServer({
      port: 0,
      openBrowser: false,
      scanOptions: { overrides: sb.overrides },
    });

    try {
      assert.ok(running.url.startsWith('http://127.0.0.1:'));

      // 1. GET / and /api/data
      const homeRes = await fetch(`${running.url}/`);
      assert.equal(homeRes.status, 200);
      const homeHtml = await homeRes.text();
      assert.ok(homeHtml.includes('inventory-data'));

      const dataRes = await fetch(`${running.url}/api/data`);
      assert.equal(dataRes.status, 200);
      const data = (await dataRes.json()) as any;
      assert.equal(data.mode, 'live');
      assert.equal(data.plan.actions.length, 1);

      // 2. Reject POST without CSRF token
      const noTokenRes = await fetch(`${running.url}/api/apply`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirm: 'YES', plan: data.plan }),
      });
      assert.equal(noTokenRes.status, 403);

      // 3. Reject POST without explicit YES
      const noYesRes = await fetch(`${running.url}/api/apply`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Inventory-Token': running.csrfToken,
        },
        body: JSON.stringify({ confirm: 'no', plan: data.plan }),
      });
      assert.equal(noYesRes.status, 400);

      // 4. Apply with valid token + YES
      const applyRes = await fetch(`${running.url}/api/apply`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Inventory-Token': running.csrfToken,
        },
        body: JSON.stringify({ confirm: 'YES', plan: data.plan }),
      });
      assert.equal(applyRes.status, 200);
      const applyJson = (await applyRes.json()) as any;
      assert.ok(applyJson.backupTimestamp);
      assert.equal(inspectLink(claudeSkill).isSymlink, true);

      // 5. Restore backup via API
      const restoreRes = await fetch(`${running.url}/api/restore`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Inventory-Token': running.csrfToken,
        },
        body: JSON.stringify({ confirm: 'YES', timestamp: applyJson.backupTimestamp }),
      });
      assert.equal(restoreRes.status, 200);
      assert.equal(inspectLink(claudeSkill).isSymlink, false);
      assert.ok(
        fs.readFileSync(path.join(claudeSkill, 'SKILL.md'), 'utf8').includes('Legacy copy'),
      );
    } finally {
      await running.close();
    }
  } finally {
    sb.cleanup();
  }
});

test('read-only MCP JSON-RPC server exposes 4 tools, redacts secrets, and never writes disk', () => {
  const sb = createTempSandbox();
  const secret = 'sk-mcp-hidden-secret-55443322';
  try {
    writeFile(
      sb.overrides.claudeJsonPath!,
      JSON.stringify({
        mcpServers: {
          sharedMcp: { command: process.execPath, args: ['-v', '--a'], env: { API_KEY: secret } },
        },
      }),
    );
    writeFile(
      path.join(sb.overrides.cursorDir!, 'mcp.json'),
      JSON.stringify({
        mcpServers: {
          sharedMcp: { command: process.execPath, args: ['-v', '--b'], env: { API_KEY: secret } },
        },
      }),
    );

    const initResp = handleMcpMessage(
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05' } },
      { overrides: sb.overrides },
    );
    assert.equal((initResp?.result as any).serverInfo.name, 'agent-plugin-inventory');

    const listResp = handleMcpMessage(
      { jsonrpc: '2.0', id: 2, method: 'tools/list' },
      { overrides: sb.overrides },
    );
    const toolNames = (listResp?.result as any).tools.map((t: any) => t.name);
    assert.deepEqual(toolNames, [
      'scan_inventory',
      'get_duplicates_and_conflicts',
      'get_health_issues',
      'preview_unify_plan',
    ]);

    for (const name of toolNames) {
      const callResp = handleMcpMessage(
        { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name, arguments: {} } },
        { overrides: sb.overrides },
      );
      const text = (callResp?.result as any).content[0].text as string;
      assert.equal(text.includes(secret), false, `MCP tool ${name} leaked secret`);
    }

    // Read-only MCP must never create stateDir
    assert.equal(fs.existsSync(sb.overrides.stateDir!), false);
  } finally {
    sb.cleanup();
  }
});
