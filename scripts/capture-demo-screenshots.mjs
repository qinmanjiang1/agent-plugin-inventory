import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {
  buildUnifyPlan,
  createDashboardPayload,
  createDirectoryLink,
  renderShareableSvgCard,
  renderVisualDashboardHtml,
  runFullScan,
} from '../dist/index.js';

const EDGE_CANDIDATES = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
];

const browserBin = EDGE_CANDIDATES.find((p) => fs.existsSync(p));
if (!browserBin) {
  console.error('No headless Edge/Chrome found for screenshot capture.');
  process.exit(1);
}

const demoRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-inventory-demo-'));
const outDir = path.resolve('docs', 'images');
fs.mkdirSync(outDir, { recursive: true });

const overrides = {
  homeDir: demoRoot,
  appDataDir: path.join(demoRoot, 'AppData'),
  localAppDataDir: path.join(demoRoot, 'LocalAppData'),
  claudeDir: path.join(demoRoot, '.claude'),
  claudeJsonPath: path.join(demoRoot, '.claude.json'),
  codexDir: path.join(demoRoot, '.codex'),
  dshDir: path.join(demoRoot, '.dsh'),
  geminiDir: path.join(demoRoot, '.gemini'),
  cursorDir: path.join(demoRoot, '.cursor'),
  cursorUserDir: path.join(demoRoot, 'AppData', 'Cursor', 'User'),
  windsurfDir: path.join(demoRoot, '.codeium', 'windsurf'),
  opencodeDir: path.join(demoRoot, '.config', 'opencode'),
  clineDir: path.join(demoRoot, '.cline'),
  rooDir: path.join(demoRoot, '.roo'),
  vscodeUserDir: path.join(demoRoot, 'AppData', 'Code', 'User'),
  sharedAgentsDir: path.join(demoRoot, '.agents'),
  stateDir: path.join(demoRoot, '.agent-plugin-inventory'),
};

function write(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, 'utf8');
}

/** Recursively rewrite temp sandbox paths to clean privacy-safe "/Users/dev/..." display paths */
function scrubDemoPaths(value) {
  if (typeof value === 'string') {
    const escapedRoot = demoRoot.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const escapedLower = demoRoot.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    let s = value
      .replace(new RegExp(escapedRoot, 'gi'), '/Users/dev')
      .replace(new RegExp(escapedLower, 'gi'), '/Users/dev');
    if (s.includes('/Users/dev')) {
      s = s.replace(/\\/g, '/');
    }
    return s;
  }
  if (Array.isArray(value)) return value.map(scrubDemoPaths);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = scrubDemoPaths(v);
    }
    return out;
  }
  return value;
}

try {
  // 1. Shared pool skills
  const sharedDebug = path.join(overrides.sharedAgentsDir, 'skills', 'systematic-debugging');
  const sharedReview = path.join(overrides.sharedAgentsDir, 'skills', 'code-review');
  const sharedDesign = path.join(overrides.sharedAgentsDir, 'skills', 'frontend-design');
  write(path.join(sharedDebug, 'SKILL.md'), '---\nname: systematic-debugging\nversion: 2.1.0\n---\nDebug root causes');
  write(path.join(sharedReview, 'SKILL.md'), '---\nname: code-review\nversion: 1.9.0\n---\nPR review checklist');
  write(path.join(sharedDesign, 'SKILL.md'), '---\nname: frontend-design\nversion: 1.4.2\n---\nDesign craft');

  // 2. Claude Code
  write(
    overrides.claudeJsonPath,
    JSON.stringify(
      {
        mcpServers: {
          github: {
            command: process.execPath,
            args: ['-v', '--scope=repo', '--readonly'],
            env: { LOG_LEVEL: 'info', GITHUB_TOKEN: 'ghp_demoFakeTokenAlpha123456789' },
          },
          filesystem: { command: process.execPath, args: ['-v'] },
        },
      },
      null,
      2,
    ),
  );
  write(
    path.join(overrides.claudeDir, 'skills', 'systematic-debugging', 'SKILL.md'),
    '---\nname: systematic-debugging\nversion: 1.3.0\n---\nOlder copy',
  );
  fs.mkdirSync(path.join(overrides.claudeDir, 'skills'), { recursive: true });
  createDirectoryLink(sharedReview, path.join(overrides.claudeDir, 'skills', 'code-review'));

  // 3. Codex CLI
  write(
    path.join(overrides.codexDir, 'config.toml'),
    [
      '# Personal Codex config',
      '[mcp_servers.github]',
      `command = ${JSON.stringify(process.execPath)}`,
      'args = ["-v", "--legacy-mode"]',
      '',
      '[mcp_servers.github.env]',
      'LOG_LEVEL = "debug"',
      'GITHUB_TOKEN = "ghp_demoFakeTokenBeta987654321"',
      '',
      '[plugins."pdf-tools@community"]',
      'enabled = true',
      '',
    ].join('\n'),
  );
  write(
    path.join(overrides.codexDir, 'skills', 'sql-toolkit', 'SKILL.md'),
    '---\nname: sql-toolkit\nversion: 1.8.0\n---\nSQL helper v1.8',
  );

  // 4. Cursor
  write(
    path.join(overrides.cursorDir, 'mcp.json'),
    JSON.stringify(
      {
        mcpServers: {
          postgres: {
            command: process.execPath,
            args: ['-v', '--pool=10'],
            env: { PGHOST: 'localhost', PG_API_KEY: 'sk-demo-postgres-key-000111222' },
          },
          'legacy-mcp': {
            command: process.execPath,
            args: [path.join(demoRoot, 'missing-server.mjs')],
          },
        },
      },
      null,
      2,
    ),
  );
  write(
    path.join(overrides.cursorDir, 'skills', 'sql-toolkit', 'SKILL.md'),
    '---\nname: sql-toolkit\nversion: 1.2.0\n---\nSQL helper v1.2',
  );
  const staleDir = path.join(overrides.cursorDir, 'skills', 'legacy-prompt-pack');
  const staleMd = path.join(staleDir, 'SKILL.md');
  write(staleMd, '---\nname: legacy-prompt-pack\nversion: 0.4.0\n---\nUnused');
  const oldTime = new Date('2025-02-01T00:00:00Z');
  fs.utimesSync(staleMd, oldTime, oldTime);
  fs.utimesSync(staleDir, oldTime, oldTime);

  // 5. Windsurf
  write(
    path.join(overrides.windsurfDir, 'mcp_config.json'),
    JSON.stringify(
      {
        mcpServers: {
          postgres: {
            command: process.execPath,
            args: ['-v', '--pool=4'],
            env: { PGHOST: '127.0.0.1' },
          },
        },
      },
      null,
      2,
    ),
  );
  fs.mkdirSync(path.join(overrides.windsurfDir, 'skills'), { recursive: true });
  createDirectoryLink(sharedDesign, path.join(overrides.windsurfDir, 'skills', 'frontend-design'));

  // 6. Antigravity
  write(
    path.join(overrides.geminiDir, 'config', 'plugins', 'figma', 'plugin.json'),
    JSON.stringify({ name: 'figma', version: '2.2.0', repository: 'https://github.com/figma/mcp' }),
  );
  write(
    path.join(overrides.geminiDir, 'config', 'plugins', 'figma', 'mcp_config.json'),
    JSON.stringify({ mcpServers: { figma: { serverUrl: 'https://mcp.figma.com/mcp' } } }),
  );
  write(
    path.join(overrides.geminiDir, 'config', 'plugins', 'figma', 'skills', 'figma-to-code', 'SKILL.md'),
    '---\nname: figma-to-code\n---\n',
  );

  // 7. OpenCode
  write(
    path.join(overrides.opencodeDir, 'opencode.jsonc'),
    `{\n  // OpenCode config\n  "plugin": ["opencode-git-flow@1.2.0"],\n  "mcp": {\n    "fetch": { "command": [${JSON.stringify(process.execPath)}, "-v"] }\n  }\n}\n`,
  );

  // 8. Gemini CLI (broken JSON to showcase broken-config detection)
  write(path.join(overrides.geminiDir, 'settings.json'), '{ "mcpServers": { "broken": [ invalid }');

  const demoReport = runFullScan({ overrides });
  const demoPlan = buildUnifyPlan(demoReport, { overrides });

  // Export clean anonymous demo SVG audit card
  fs.writeFileSync(
    path.join(outDir, 'demo-audit-card.svg'),
    renderShareableSvgCard(demoReport),
    'utf8',
  );

  // Build privacy-scrubbed payload (zero real usernames or temp paths)
  const rawPayload = createDashboardPayload({
    mode: 'live',
    report: demoReport,
    plan: demoPlan,
    backups: [
      {
        schemaVersion: 1,
        timestamp: '20261211-193000',
        createdAt: '2026-12-11T11:30:00.000Z',
        backupDir: '/Users/dev/.agent-plugin-inventory/backups/20261211-193000',
        entries: [
          {
            actionId: 'act-1',
            originalPath: '/Users/dev/.claude/skills/systematic-debugging',
            backupPath: '/Users/dev/.agent-plugin-inventory/backups/20261211-193000/claude-code/skills/systematic-debugging',
            entryType: 'directory',
            operation: 'link-skill',
          },
          {
            actionId: 'act-2',
            originalPath: '/Users/dev/.codex/config.toml',
            backupPath: '/Users/dev/.agent-plugin-inventory/backups/20261211-193000/codex/configs/config.toml',
            entryType: 'file',
            operation: 'update-mcp-config',
          },
        ],
      },
    ],
    history: [],
    csrfToken: 'demo-token',
  });
  const cleanPayload = scrubDemoPaths(rawPayload);
  cleanPayload.report.platform = 'darwin';
  const html = renderVisualDashboardHtml(cleanPayload);

  // Serve cleaned HTML on ephemeral 127.0.0.1 port for Edge headless screenshots
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(html);
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const captures = [
      {
        file: path.join(outDir, 'dashboard-overview-light.png'),
        query: '?tab=inventory&theme=light&lang=en',
        width: 1440,
        height: 920,
      },
      {
        file: path.join(outDir, 'dashboard-conflicts-dark.png'),
        query: '?tab=dup&theme=dark&lang=en',
        width: 1440,
        height: 980,
      },
      {
        file: path.join(outDir, 'dashboard-unify-zh.png'),
        query: '?tab=unify&theme=light&lang=zh',
        width: 1440,
        height: 960,
      },
    ];

    const asciiBase = fs.existsSync('C:\\Users\\Public') ? 'C:\\Users\\Public' : os.tmpdir();
    const edgeProfile = fs.mkdtempSync(path.join(asciiBase, 'edge-cdp-prof-'));
    const debugPort = 19222 + Math.floor(Math.random() * 500);

    const edgeProc = spawn(
      browserBin,
      [
        '--headless=new',
        `--remote-debugging-port=${debugPort}`,
        `--user-data-dir=${edgeProfile}`,
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-gpu',
        '--disable-extensions',
        '--hide-scrollbars',
        'about:blank',
      ],
      { stdio: 'ignore' },
    );

    try {
      const wsUrl = await waitForCdpTarget(debugPort);
      const cdp = await connectCdp(wsUrl);
      try {
        await cdp.send('Page.enable');
        for (const cap of captures) {
          await cdp.send('Emulation.setDeviceMetricsOverride', {
            width: cap.width,
            height: cap.height,
            deviceScaleFactor: 2,
            mobile: false,
          });
          await cdp.send('Page.navigate', { url: `${baseUrl}/${cap.query}` });
          await new Promise((r) => setTimeout(r, 900));
          const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
          const pngBuf = Buffer.from(shot.data, 'base64');
          fs.writeFileSync(cap.file, pngBuf);
          console.log(`Captured ${path.relative(process.cwd(), cap.file)} (${pngBuf.length} bytes)`);
        }
      } finally {
        cdp.close();
      }
    } finally {
      edgeProc.kill('SIGKILL');
      await new Promise((r) => setTimeout(r, 400));
      fs.rmSync(edgeProfile, { recursive: true, force: true });
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
} finally {
  fs.rmSync(demoRoot, { recursive: true, force: true });
}

async function waitForCdpTarget(port) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      if (res.ok) {
        const list = await res.json();
        const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
        if (page) return page.webSocketDebuggerUrl;
      }
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('Timed out waiting for Edge CDP endpoint');
}

function connectCdp(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let seq = 1;
    const pending = new Map();

    ws.addEventListener('open', () => {
      resolve({
        send(method, params = {}) {
          const id = seq++;
          return new Promise((res, rej) => {
            pending.set(id, { res, rej });
            ws.send(JSON.stringify({ id, method, params }));
          });
        },
        close() {
          ws.close();
        },
      });
    });

    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && pending.has(msg.id)) {
        const { res, rej } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) rej(new Error(msg.error.message));
        else res(msg.result);
      }
    });

    ws.addEventListener('error', (err) => reject(err));
  });
}
