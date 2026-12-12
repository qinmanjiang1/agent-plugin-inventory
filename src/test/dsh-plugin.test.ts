import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  apply,
  inject,
  name,
  type DshCordisContext,
  type DshSkillRegistration,
  type DshToolDefinition,
} from '../dsh-plugin.js';

function createTempFixture(): {
  root: string;
  overrides: { homeDir: string; appDataDir: string; stateDir: string };
  cleanup: () => void;
} {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'api-dsh-plugin-test-'));
  const homeDir = path.join(root, 'home');
  const appDataDir = path.join(root, 'appdata');
  const stateDir = path.join(root, 'state');

  // Shared skill
  const sharedSkillDir = path.join(homeDir, '.agents', 'skills', 'demo-skill');
  fs.mkdirSync(sharedSkillDir, { recursive: true });
  fs.writeFileSync(
    path.join(sharedSkillDir, 'SKILL.md'),
    '---\nname: demo-skill\nversion: 1.0.0\ndescription: Demo skill\n---\n# Demo\n',
    'utf8',
  );

  // Duplicate physical skill in Claude Code
  const claudeSkillDir = path.join(homeDir, '.claude', 'skills', 'demo-skill');
  fs.mkdirSync(claudeSkillDir, { recursive: true });
  fs.writeFileSync(
    path.join(claudeSkillDir, 'SKILL.md'),
    '---\nname: demo-skill\nversion: 0.9.0\ndescription: Older copy\n---\n# Demo old\n',
    'utf8',
  );

  // Claude MCP with secret token
  fs.writeFileSync(
    path.join(homeDir, '.claude.json'),
    JSON.stringify(
      {
        mcpServers: {
          'shared-mcp': {
            command: 'node',
            args: ['-v'],
            env: { API_TOKEN: 'super-secret-claude-token-12345' },
          },
        },
      },
      null,
      2,
    ),
    'utf8',
  );

  // Cursor MCP with conflicting args and another secret token
  const cursorDir = path.join(homeDir, '.cursor');
  fs.mkdirSync(cursorDir, { recursive: true });
  fs.writeFileSync(
    path.join(cursorDir, 'mcp.json'),
    JSON.stringify(
      {
        mcpServers: {
          'shared-mcp': {
            command: 'node',
            args: ['--version'],
            env: { API_TOKEN: 'super-secret-cursor-token-99999' },
          },
        },
      },
      null,
      2,
    ),
    'utf8',
  );

  // DSH directory with broken JSON config to trigger a health alert
  const dshDir = path.join(homeDir, '.dsh');
  fs.mkdirSync(path.join(dshDir, 'storages'), { recursive: true });
  fs.writeFileSync(
    path.join(dshDir, 'storages', 'mcp_connector.json'),
    '{ broken json',
    'utf8',
  );

  return {
    root,
    overrides: { homeDir, appDataDir, stateDir },
    cleanup: () => fs.rmSync(root, { recursive: true, force: true }),
  };
}

test('DSH Cordis plugin registers bundled skill, 7 tools, redacts secrets, and cleans up on dispose', async () => {
  assert.equal(name, 'agent-plugin-inventory');
  assert.deepEqual([...inject], ['tools', 'skills']);

  const fixture = createTempFixture();
  try {
    const registeredTools: DshToolDefinition[] = [];
    const registeredSkills: DshSkillRegistration[] = [];
    let disposedCount = 0;
    const disposeListeners: Array<() => void> = [];

    const ctx: DshCordisContext = {
      tools: {
        register(def) {
          registeredTools.push(def);
          return () => {
            disposedCount += 1;
          };
        },
      },
      skills: {
        register(skill) {
          registeredSkills.push(skill);
          return () => {
            disposedCount += 1;
          };
        },
      },
      on(event, listener) {
        if (event === 'dispose') disposeListeners.push(listener);
      },
    };

    const dispose = apply(ctx, {
      openBrowser: false,
      dashboardPort: 0,
      scanOptions: { overrides: fixture.overrides },
    });

    // 1. Bundled skill registered properly
    assert.equal(registeredSkills.length, 1);
    assert.equal(registeredSkills[0].name, 'agent-plugin-inventory');
    assert.ok(registeredSkills[0].description.length > 20);
    assert.ok(registeredSkills[0].content.includes('Agent Plugin Inventory'));
    assert.equal(registeredSkills[0].resourceBase?.kind, 'directory');
    assert.ok(fs.existsSync(path.join(registeredSkills[0].resourceBase!.path, 'SKILL.md')));

    // 2. All 7 tools registered with DSH-compatible schemas
    const toolMap = new Map(registeredTools.map((t) => [t.name, t]));
    const expectedTools = [
      'inventory_scan',
      'inventory_duplicates_and_conflicts',
      'inventory_health_check',
      'inventory_preview_unify',
      'inventory_sync_preview',
      'inventory_audit_card',
      'inventory_dashboard',
    ];
    assert.deepEqual([...toolMap.keys()], expectedTools);

    for (const def of registeredTools) {
      assert.equal(def.parameters.type, 'object');
      assert.equal(typeof def.output.render, 'function');
      assert.equal(def.output.schema.type, 'object');
      assert.ok(typeof def.timeoutMs === 'number' && def.timeoutMs > 0);
    }

    // 3. inventory_scan redacts secrets
    const scanTool = toolMap.get('inventory_scan')!;
    const scanResult = await scanTool.execute({});
    const scanJson = JSON.stringify(scanResult);
    assert.ok(!scanJson.includes('super-secret-claude-token-12345'));
    assert.ok(!scanJson.includes('super-secret-cursor-token-99999'));
    assert.ok(scanJson.includes('***REDACTED***'));
    const scanBlocks = scanTool.output.render({}, scanResult);
    assert.equal(scanBlocks[0].type, 'text');
    assert.ok(scanBlocks[0].text.includes('Agent Plugin Inventory Scan'));

    // 4. inventory_duplicates_and_conflicts finds duplicate skill + MCP conflict
    const dupTool = toolMap.get('inventory_duplicates_and_conflicts')!;
    const dupResult = (await dupTool.execute({})) as {
      duplicates: unknown[];
      mcpConflicts: unknown[];
    };
    assert.ok(dupResult.duplicates.length >= 1);
    assert.ok(dupResult.mcpConflicts.length >= 1);
    const dupRendered = dupTool.output.render({}, dupResult)[0].text;
    assert.ok(dupRendered.includes('demo-skill'));
    assert.ok(dupRendered.includes('shared-mcp'));

    // 5. inventory_health_check detects broken DSH JSON
    const healthTool = toolMap.get('inventory_health_check')!;
    const healthResult = (await healthTool.execute({})) as {
      totalIssues: number;
      healthIssues: Array<{ code: string; agent: string }>;
    };
    assert.ok(healthResult.totalIssues >= 1);
    assert.ok(
      healthResult.healthIssues.some((i) => i.agent === 'dsh' && i.code === 'broken-config'),
    );
    const healthRendered = healthTool.output.render({}, healthResult)[0].text;
    assert.ok(healthRendered.includes('broken-config'));

    // 6. inventory_preview_unify is read-only
    const unifyTool = toolMap.get('inventory_preview_unify')!;
    const unifyResult = (await unifyTool.execute({ mode: 'link' })) as {
      actions: unknown[];
    };
    assert.ok(unifyResult.actions.length >= 1);
    const unifyRendered = unifyTool.output.render({}, unifyResult)[0].text;
    assert.ok(unifyRendered.includes('demo-skill'));
    assert.ok(fs.existsSync(path.join(fixture.overrides.homeDir, '.claude', 'skills', 'demo-skill')));

    // 7. inventory_sync_preview previews syncing demo-skill to dsh
    const syncTool = toolMap.get('inventory_sync_preview')!;
    const syncResult = (await syncTool.execute({
      skill: 'demo-skill',
      targets: ['dsh'],
    })) as { targets: Array<{ targetAgent: string; status: string }> };
    assert.equal(syncResult.targets.length, 1);
    assert.equal(syncResult.targets[0].targetAgent, 'dsh');
    assert.equal(syncResult.targets[0].status, 'create-link');
    // Must not create any directory/link on disk
    assert.ok(!fs.existsSync(path.join(fixture.overrides.homeDir, '.dsh', 'skills', 'demo-skill')));

    // 8. inventory_audit_card contains no local paths or secrets
    const cardTool = toolMap.get('inventory_audit_card')!;
    const cardResult = (await cardTool.execute({})) as { card: string };
    assert.ok(cardResult.card.includes('agent-plugin-inventory'));
    assert.ok(!cardResult.card.includes(fixture.root));
    assert.ok(!cardResult.card.includes('super-secret'));

    // 9. inventory_dashboard lifecycle + auto-close on dispose
    const dashTool = toolMap.get('inventory_dashboard')!;
    const statusBefore = (await dashTool.execute({ action: 'status' })) as { running: boolean };
    assert.equal(statusBefore.running, false);

    const started = (await dashTool.execute({
      action: 'start',
      port: 0,
      openBrowser: false,
    })) as { running: boolean; url: string; port: number };
    assert.equal(started.running, true);
    assert.match(started.url, /^http:\/\/127\.0\.0\.1:\d+$/);

    const resp = await fetch(`${started.url}/api/data`);
    assert.equal(resp.status, 200);

    // Disposing plugin should tear down all registrations + close the dashboard server
    dispose();
    assert.equal(disposedCount, expectedTools.length + 1);
    // Give server.close a tick to settle
    await new Promise((r) => setTimeout(r, 50));
    await assert.rejects(() => fetch(`${started.url}/api/data`));
  } finally {
    fixture.cleanup();
  }
});
