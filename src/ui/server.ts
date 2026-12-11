import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { runFullScan } from '../analyzers/index.js';
import { renderShareableSvgCard } from '../reporters/card.js';
import type { AgentId, ScanOptions, ScanReport, UnifyPlan } from '../types.js';
import { applyUnifyPlan } from '../unify/executor.js';
import { buildUnifyPlan } from '../unify/planner.js';
import { restoreFromBackup } from '../unify/restore.js';
import { applySkillSyncPlan, buildSkillSyncPlan } from '../unify/sync.js';
import { listBackups, readRecentHistory } from '../utils/backup.js';
import { resolveEnvPaths } from '../utils/fs-helpers.js';
import {
  createDashboardPayload,
  type DashboardPayload,
  renderVisualDashboardHtml,
} from './template.js';

export interface DashboardServerOptions {
  port?: number;
  openBrowser?: boolean;
  scanOptions?: ScanOptions;
}

export interface RunningDashboardServer {
  url: string;
  port: number;
  csrfToken: string;
  server: http.Server;
  close: () => Promise<void>;
}

export function renderOfflineHtmlReport(
  report: ScanReport,
  plan: UnifyPlan,
): string {
  const payload = createDashboardPayload({
    mode: 'static',
    report,
    plan,
    backups: [],
    history: [],
  });
  return renderVisualDashboardHtml(payload);
}

/**
 * Start a strictly loopback-only (127.0.0.1) interactive dashboard server
 * protected by per-session CSRF token and explicit YES confirmation on writes.
 */
export async function startDashboardServer(
  options?: DashboardServerOptions,
): Promise<RunningDashboardServer> {
  const csrfToken = randomBytes(24).toString('hex');
  const scanOptions = options?.scanOptions;
  const envPaths = resolveEnvPaths(scanOptions?.overrides);
  let duplicateMode: 'link' | 'delete' = 'link';

  const buildLivePayload = (): DashboardPayload => {
    const report = runFullScan(scanOptions);
    const plan = buildUnifyPlan(report, {
      overrides: scanOptions?.overrides,
      duplicateMode,
    });
    const backups = listBackups(envPaths.stateDir);
    const history = readRecentHistory(envPaths.stateDir, 50);
    return createDashboardPayload({
      mode: 'live',
      report,
      plan,
      backups,
      history,
      csrfToken,
    });
  };

  let cachedPayload = buildLivePayload();
  let boundPort = options?.port ?? 4318;

  const server = http.createServer(async (req, res) => {
    try {
      const reqUrl = new URL(req.url ?? '/', `http://127.0.0.1:${boundPort}`);
      const method = (req.method ?? 'GET').toUpperCase();

      // Enforce loopback Host header to block DNS rebinding
      const hostHeader = (req.headers.host ?? '').toLowerCase();
      if (
        hostHeader &&
        !hostHeader.startsWith('127.0.0.1:') &&
        hostHeader !== '127.0.0.1' &&
        !hostHeader.startsWith('localhost:') &&
        hostHeader !== 'localhost'
      ) {
        sendJson(res, 403, { error: 'Forbidden host' });
        return;
      }

      if (method === 'GET' && reqUrl.pathname === '/') {
        const html = renderVisualDashboardHtml(cachedPayload);
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        });
        res.end(html);
        return;
      }

      if (method === 'GET' && reqUrl.pathname === '/api/data') {
        sendJson(res, 200, cachedPayload);
        return;
      }

      if (method === 'GET' && reqUrl.pathname === '/api/card.svg') {
        const report = runFullScan(scanOptions);
        const svg = renderShareableSvgCard(report);
        res.writeHead(200, {
          'Content-Type': 'image/svg+xml; charset=utf-8',
          'Content-Disposition': 'attachment; filename="agent-audit-card.svg"',
          'Cache-Control': 'no-store',
        });
        res.end(svg);
        return;
      }

      if (method === 'GET' && reqUrl.pathname === '/api/export.html') {
        const report = runFullScan(scanOptions);
        const plan = buildUnifyPlan(report, {
          overrides: scanOptions?.overrides,
          duplicateMode,
        });
        const staticHtml = renderOfflineHtmlReport(report, plan);
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Disposition': 'attachment; filename="agent-plugin-report.html"',
          'Cache-Control': 'no-store',
        });
        res.end(staticHtml);
        return;
      }

      // All POST routes require CSRF token + same-origin check
      if (method === 'POST') {
        if (!verifyCsrf(req, csrfToken, boundPort)) {
          sendJson(res, 403, { error: 'Invalid CSRF token or origin' });
          return;
        }

        if (reqUrl.pathname === '/api/rescan') {
          const requestedMode = reqUrl.searchParams.get('mode');
          if (requestedMode === 'link' || requestedMode === 'delete') {
            duplicateMode = requestedMode;
          }
          cachedPayload = buildLivePayload();
          sendJson(res, 200, cachedPayload);
          return;
        }

        if (reqUrl.pathname === '/api/apply') {
          const body = (await readJsonBody(req)) as {
            confirm?: unknown;
            plan?: UnifyPlan;
          };
          if (body.confirm !== 'YES') {
            sendJson(res, 400, { error: '需要显式输入 YES 确认才能执行' });
            return;
          }
          if (!body.plan || !Array.isArray(body.plan.actions)) {
            sendJson(res, 400, { error: '无效的统一方案数据' });
            return;
          }
          const result = applyUnifyPlan(body.plan, {
            overrides: scanOptions?.overrides,
          });
          cachedPayload = buildLivePayload();
          sendJson(res, 200, result);
          return;
        }

        if (reqUrl.pathname === '/api/sync-skill') {
          const body = (await readJsonBody(req)) as {
            confirm?: unknown;
            skillName?: unknown;
            sourceAgent?: unknown;
            targets?: unknown;
          };
          if (body.confirm !== 'YES') {
            sendJson(res, 400, { error: '需要显式输入 YES 确认才能同步 Skill' });
            return;
          }
          if (
            typeof body.skillName !== 'string' ||
            !body.skillName.trim() ||
            !Array.isArray(body.targets) ||
            body.targets.length === 0
          ) {
            sendJson(res, 400, { error: '请提供有效的 skillName 与目标 targets 列表' });
            return;
          }
          const report = runFullScan(scanOptions);
          const syncPlan = buildSkillSyncPlan(
            report,
            body.skillName,
            body.targets as AgentId[],
            {
              overrides: scanOptions?.overrides,
              sourceAgent:
                typeof body.sourceAgent === 'string'
                  ? (body.sourceAgent as AgentId)
                  : undefined,
            },
          );
          const result = applySkillSyncPlan(syncPlan, {
            overrides: scanOptions?.overrides,
          });
          cachedPayload = buildLivePayload();
          sendJson(res, 200, result);
          return;
        }

        if (reqUrl.pathname === '/api/restore') {
          const body = (await readJsonBody(req)) as {
            confirm?: unknown;
            timestamp?: unknown;
          };
          if (body.confirm !== 'YES') {
            sendJson(res, 400, { error: '需要显式输入 YES 确认才能恢复备份' });
            return;
          }
          if (typeof body.timestamp !== 'string' || !/^[0-9-]+$/.test(body.timestamp)) {
            sendJson(res, 400, { error: '无效的备份时间戳' });
            return;
          }
          const result = restoreFromBackup(body.timestamp, {
            overrides: scanOptions?.overrides,
            dryRun: false,
          });
          cachedPayload = buildLivePayload();
          sendJson(res, 200, result);
          return;
        }
      }

      sendJson(res, 404, { error: 'Not found' });
    } catch (err) {
      sendJson(res, 500, {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  await new Promise<void>((resolve, reject) => {
    const onError = (err: NodeJS.ErrnoException): void => {
      if (err.code === 'EADDRINUSE' && options?.port === undefined) {
        server.removeListener('error', onError);
        server.listen(0, '127.0.0.1', () => resolve());
      } else {
        reject(err);
      }
    };
    server.once('error', onError);
    server.listen(options?.port ?? 4318, '127.0.0.1', () => {
      server.removeListener('error', onError);
      resolve();
    });
  });

  const addr = server.address() as AddressInfo;
  boundPort = addr.port;
  const url = `http://127.0.0.1:${boundPort}`;

  if (options?.openBrowser !== false) {
    openUrlInBrowser(url);
  }

  return {
    url,
    port: boundPort,
    csrfToken,
    server,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

function verifyCsrf(
  req: http.IncomingMessage,
  expectedToken: string,
  port: number,
): boolean {
  const tokenHeader = req.headers['x-inventory-token'];
  if (tokenHeader !== expectedToken) return false;
  const origin = req.headers.origin;
  if (origin) {
    const allowed = new Set([`http://127.0.0.1:${port}`, `http://localhost:${port}`]);
    if (!allowed.has(origin)) return false;
  }
  return true;
}

function sendJson(res: http.ServerResponse, statusCode: number, data: unknown): void {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(JSON.stringify(data));
}

function readJsonBody(req: http.IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    const MAX_BYTES = 5 * 1024 * 1024;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > MAX_BYTES) {
        reject(new Error('请求体过大'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve(text ? JSON.parse(text) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function openUrlInBrowser(url: string): void {
  try {
    if (process.platform === 'win32') {
      const child = spawn('cmd', ['/c', 'start', '', url], {
        detached: true,
        stdio: 'ignore',
      });
      child.unref();
    } else if (process.platform === 'darwin') {
      const child = spawn('open', [url], { detached: true, stdio: 'ignore' });
      child.unref();
    } else {
      const child = spawn('xdg-open', [url], { detached: true, stdio: 'ignore' });
      child.unref();
    }
  } catch {
    // Non-fatal: user can open the printed URL manually
  }
}
