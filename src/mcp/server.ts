import path from 'node:path';
import { runFullScan } from '../analyzers/index.js';
import { sanitizeReportForJson } from '../reporters/console.js';
import type { ScanOptions } from '../types.js';
import { buildUnifyPlan } from '../unify/planner.js';

export interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string };
}

const SERVER_INFO = {
  name: 'agent-plugin-inventory',
  version: '0.4.0',
};

const MCP_TOOLS = [
  {
    name: 'scan_inventory',
    description:
      'Read-only scan across 9 AI coding agents (Claude Code, Codex CLI, Cursor, Windsurf, Gemini CLI, OpenCode, Cline/Roo Code, DeepSeek Harness / DSH, Google Antigravity) and ~/.agents/skills. Returns redacted inventory, counts, and agent detection status.',
    inputSchema: {
      type: 'object',
      properties: {
        projectDir: {
          type: 'string',
          description: 'Optional absolute path to a project directory to include project-level agent configs.',
        },
        includeBuiltin: {
          type: 'boolean',
          description: 'Include agent built-in plugins/skills (default false).',
        },
      },
    },
  },
  {
    name: 'get_duplicates_and_conflicts',
    description:
      'Read-only detection of cross-agent duplicate skills/plugins (symlink-aware via realpath) and MCP server config conflicts (secrets redacted).',
    inputSchema: {
      type: 'object',
      properties: {
        projectDir: {
          type: 'string',
          description: 'Optional project directory path.',
        },
      },
    },
  },
  {
    name: 'get_health_issues',
    description:
      'Read-only health check across all agents: broken JSON/TOML/YAML configs, dead paths, unlaunchable MCP commands/scripts, multi-profile version drift, and 90-day stale items.',
    inputSchema: {
      type: 'object',
      properties: {
        projectDir: {
          type: 'string',
          description: 'Optional project directory path.',
        },
      },
    },
  },
  {
    name: 'preview_unify_plan',
    description:
      'Strictly zero-disk-write dry-run preview of the unification plan and redacted diffs for duplicates and MCP conflicts. Never modifies files.',
    inputSchema: {
      type: 'object',
      properties: {
        projectDir: {
          type: 'string',
          description: 'Optional project directory path.',
        },
        mode: {
          type: 'string',
          enum: ['link', 'delete'],
          description: 'Strategy for duplicate skills: "link" (symlink/junction, default) or "delete".',
        },
      },
    },
  },
];

/**
 * Pure JSON-RPC 2.0 handler for read-only MCP tool invocations.
 * Never mutates disk and strictly redacts all sensitive env/header values.
 */
export function handleMcpMessage(
  msg: JsonRpcRequest,
  baseOptions?: ScanOptions,
): JsonRpcResponse | null {
  const id = msg.id ?? null;
  const method = msg.method;

  // Notifications have no id and expect no response
  if (msg.id === undefined && method?.startsWith('notifications/')) {
    return null;
  }

  if (method === 'initialize') {
    const requestedVersion =
      typeof msg.params?.protocolVersion === 'string'
        ? msg.params.protocolVersion
        : '2024-11-05';
    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: requestedVersion,
        capabilities: {
          tools: {},
        },
        serverInfo: SERVER_INFO,
      },
    };
  }

  if (method === 'ping') {
    return { jsonrpc: '2.0', id, result: {} };
  }

  if (method === 'tools/list') {
    return {
      jsonrpc: '2.0',
      id,
      result: { tools: MCP_TOOLS },
    };
  }

  if (method === 'tools/call') {
    const toolName = typeof msg.params?.name === 'string' ? msg.params.name : '';
    const args = (msg.params?.arguments ?? {}) as Record<string, unknown>;
    const scanOpts: ScanOptions = {
      ...baseOptions,
      projectDir:
        typeof args.projectDir === 'string' && args.projectDir.trim()
          ? path.resolve(args.projectDir)
          : baseOptions?.projectDir,
      includeBuiltin:
        typeof args.includeBuiltin === 'boolean'
          ? args.includeBuiltin
          : baseOptions?.includeBuiltin,
    };

    try {
      let payload: unknown;
      if (toolName === 'scan_inventory') {
        const report = runFullScan(scanOpts);
        payload = sanitizeReportForJson(report);
      } else if (toolName === 'get_duplicates_and_conflicts') {
        const report = runFullScan(scanOpts);
        const sanitized = sanitizeReportForJson(report) as Record<string, unknown>;
        payload = {
          generatedAt: report.generatedAt,
          summary: report.summary,
          sharedGroups: sanitized.sharedGroups,
          duplicates: sanitized.duplicates,
          mcpConflicts: sanitized.mcpConflicts,
        };
      } else if (toolName === 'get_health_issues') {
        const report = runFullScan(scanOpts);
        payload = {
          generatedAt: report.generatedAt,
          totalIssues: report.healthIssues.length,
          healthIssues: report.healthIssues,
        };
      } else if (toolName === 'preview_unify_plan') {
        const report = runFullScan(scanOpts);
        const mode = args.mode === 'delete' ? 'delete' : 'link';
        payload = buildUnifyPlan(report, {
          overrides: scanOpts.overrides,
          duplicateMode: mode,
        });
      } else {
        return {
          jsonrpc: '2.0',
          id,
          error: { code: -32601, message: `Unknown tool: ${toolName}` },
        };
      }

      return {
        jsonrpc: '2.0',
        id,
        result: {
          content: [
            {
              type: 'text',
              text: JSON.stringify(payload, null, 2),
            },
          ],
        },
      };
    } catch (err) {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          isError: true,
          content: [
            {
              type: 'text',
              text: `Error: ${err instanceof Error ? err.message : String(err)}`,
            },
          ],
        },
      };
    }
  }

  if (msg.id === undefined) {
    return null;
  }

  return {
    jsonrpc: '2.0',
    id,
    error: { code: -32601, message: `Method not found: ${method ?? '(empty)'}` },
  };
}

/**
 * Start stdio MCP server supporting both newline-delimited JSON-RPC and Content-Length framing.
 */
export function startStdioMcpServer(baseOptions?: ScanOptions): void {
  let buffer = Buffer.alloc(0);
  let useContentLength = false;

  const writeResponse = (resp: JsonRpcResponse): void => {
    const json = JSON.stringify(resp);
    if (useContentLength) {
      const bytes = Buffer.byteLength(json, 'utf8');
      process.stdout.write(`Content-Length: ${bytes}\r\n\r\n${json}`);
    } else {
      process.stdout.write(`${json}\n`);
    }
  };

  const processRawJson = (text: string): void => {
    const trimmed = text.trim();
    if (!trimmed) return;
    try {
      const parsed = JSON.parse(trimmed) as JsonRpcRequest;
      const resp = handleMcpMessage(parsed, baseOptions);
      if (resp) writeResponse(resp);
    } catch {
      writeResponse({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32700, message: 'Parse error' },
      });
    }
  };

  process.stdin.on('data', (chunk: Buffer) => {
    buffer = Buffer.concat([buffer, chunk]);

    while (buffer.length > 0) {
      const strPrefix = buffer.subarray(0, Math.min(buffer.length, 64)).toString('utf8');
      if (/^Content-Length:/i.test(strPrefix)) {
        useContentLength = true;
        const headerEnd = buffer.indexOf('\r\n\r\n');
        if (headerEnd === -1) break;
        const header = buffer.subarray(0, headerEnd).toString('utf8');
        const match = header.match(/Content-Length:\s*(\d+)/i);
        if (!match) {
          buffer = buffer.subarray(headerEnd + 4);
          continue;
        }
        const len = Number(match[1]);
        const totalNeed = headerEnd + 4 + len;
        if (buffer.length < totalNeed) break;
        const body = buffer.subarray(headerEnd + 4, totalNeed).toString('utf8');
        buffer = buffer.subarray(totalNeed);
        processRawJson(body);
      } else {
        const nlIdx = buffer.indexOf('\n');
        if (nlIdx === -1) break;
        const line = buffer.subarray(0, nlIdx).toString('utf8');
        buffer = buffer.subarray(nlIdx + 1);
        processRawJson(line);
      }
    }
  });
}
