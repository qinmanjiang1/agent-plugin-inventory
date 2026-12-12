import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runFullScan } from './analyzers/index.js';
import { renderShareableTextCard } from './reporters/card.js';
import { sanitizeReportForJson } from './reporters/console.js';
import type { AgentId, ScanOptions, ScanReport } from './types.js';
import { startDashboardServer, type RunningDashboardServer } from './ui/server.js';
import { buildUnifyPlan } from './unify/planner.js';
import { buildSkillSyncPlan } from './unify/sync.js';
import { parseMarkdownFrontmatter } from './utils/frontmatter.js';

export interface DshContentBlock {
  type: 'text';
  text: string;
}

export interface DshJsonSchemaNode {
  type?: 'object' | 'array' | 'string' | 'number' | 'integer' | 'boolean' | 'null';
  oneOf?: DshJsonSchemaNode[];
  properties?: Record<string, DshJsonSchemaNode>;
  required?: string[];
  additionalProperties?: boolean;
  items?: DshJsonSchemaNode;
  enum?: Array<string | number | boolean | null>;
  const?: string | number | boolean | null;
  description?: string;
  title?: string;
  default?: unknown;
}

export interface DshToolDefinition {
  name: string;
  description: string;
  parameters: DshJsonSchemaNode & { type: 'object' };
  output: {
    schema: DshJsonSchemaNode;
    render: (args: unknown, value: unknown) => DshContentBlock[];
  };
  execute: (args: unknown, exec?: unknown) => Promise<unknown>;
  isConcurrencySafe?: (args: unknown) => boolean;
  timeoutMs?: number;
}

export interface DshSkillRegistration {
  name: string;
  description: string;
  content: string;
  source: string;
  resourceBase?: {
    kind: 'directory';
    path: string;
  };
}

export interface DshCordisContext {
  tools?: {
    register: (definition: DshToolDefinition, options?: Record<string, unknown>) => () => void;
  };
  skills?: {
    register: (skill: DshSkillRegistration) => () => void;
  };
  logger?: {
    info?: (message: string) => void;
    warn?: (message: string) => void;
    error?: (message: string) => void;
  };
  effect?: (callback: () => (() => void) | void) => void;
  on?: (event: string, listener: () => void) => void;
}

export interface DshPluginConfig {
  /** Optional default project directory to include when scanning. */
  projectDir?: string;
  /** Default port when opening the local loopback visual dashboard (default 4318). */
  dashboardPort?: number;
  /** Whether inventory_dashboard auto-opens the system browser by default (default true). */
  openBrowser?: boolean;
  /** Include built-in items by default when scanning (default false). */
  includeBuiltin?: boolean;
  /** Internal scan path overrides (primarily for testing). */
  scanOptions?: ScanOptions;
}

const VALID_AGENT_IDS: readonly AgentId[] = [
  'claude-code',
  'codex',
  'dsh',
  'antigravity',
  'cursor',
  'windsurf',
  'gemini-cli',
  'opencode',
  'cline',
  'shared',
];

const VALID_AGENT_SET = new Set<string>(VALID_AGENT_IDS);

const OBJECT_RESULT_SCHEMA: DshJsonSchemaNode = {
  type: 'object',
  additionalProperties: true,
};

/** Cordis plugin name. */
export const name = 'agent-plugin-inventory';

/** DSH host services required by this plugin. */
export const inject = ['tools', 'skills'] as const;

function oneText(text: string): DshContentBlock[] {
  return [{ type: 'text', text }];
}

function toLosslessJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function resolveScanOptions(
  config: DshPluginConfig,
  args: Record<string, unknown>,
): ScanOptions {
  const base = config.scanOptions ?? {};
  const projectDir =
    typeof args.projectDir === 'string' && args.projectDir.trim()
      ? path.resolve(args.projectDir.trim())
      : typeof config.projectDir === 'string' && config.projectDir.trim()
        ? path.resolve(config.projectDir.trim())
        : base.projectDir;

  const includeBuiltin =
    typeof args.includeBuiltin === 'boolean'
      ? args.includeBuiltin
      : typeof config.includeBuiltin === 'boolean'
        ? config.includeBuiltin
        : base.includeBuiltin;

  return {
    ...base,
    ...(projectDir ? { projectDir } : {}),
    ...(includeBuiltin !== undefined ? { includeBuiltin } : {}),
  };
}

/**
 * Parse a bundled SKILL.md into frontmatter metadata + markdown body.
 */
export function parseSkillMarkdown(raw: string): {
  name: string;
  description: string;
  content: string;
} {
  const normalized = raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const parsed = parseMarkdownFrontmatter(normalized);
  const match = /^---\n[\s\S]*?\n---\n?/.exec(normalized);
  const body = match ? normalized.slice(match[0].length).trimStart() : normalized.trimStart();
  return {
    name: parsed.data.name?.trim() ?? '',
    description: parsed.data.description?.trim() ?? '',
    content: body,
  };
}

/**
 * Resolve the bundled `skills/agent-plugin-inventory` directory shipped with the package.
 */
export function bundledSkillDir(): string {
  return fileURLToPath(new URL('../skills/agent-plugin-inventory', import.meta.url));
}

/**
 * Register the bundled `agent-plugin-inventory` skill with DSH's `ctx.skills` registry.
 */
export function registerBundledSkill(ctx: DshCordisContext): () => void {
  if (!ctx.skills || typeof ctx.skills.register !== 'function') {
    return () => {};
  }
  const dir = bundledSkillDir();
  const skillFile = path.join(dir, 'SKILL.md');
  const raw = fs.readFileSync(skillFile, 'utf8');
  const parsed = parseSkillMarkdown(raw);
  if (!parsed.name || !parsed.description || !parsed.content) {
    throw new Error(
      `Invalid bundled SKILL.md frontmatter in ${skillFile}: name, description, and content are required.`,
    );
  }
  return ctx.skills.register({
    name: parsed.name,
    description: parsed.description,
    content: parsed.content,
    resourceBase: { kind: 'directory', path: dir },
    source: 'bundled',
  });
}

function renderScanSummary(value: unknown): DshContentBlock[] {
  const report = asRecord(value);
  const summary = asRecord(report.summary);
  const byType = asRecord(summary.byType);
  const agents = Array.isArray(report.agents) ? report.agents : [];
  const installedAgents = agents
    .map(asRecord)
    .filter((a) => a.installed === true)
    .map((a) => {
      const items = Array.isArray(a.items) ? a.items.length : 0;
      return `- ${String(a.displayName ?? a.agent)}: ${items} items`;
    });

  const lines = [
    `Agent Plugin Inventory Scan (${String(report.generatedAt ?? '')})`,
    `Detected agents: ${String(summary.installedAgents ?? 0)}/${String(summary.totalAgentsSupported ?? 9)}`,
    `Total extensions: ${String(summary.totalItems ?? 0)} (plugins: ${String(byType.plugin ?? 0)}, skills: ${String(byType.skill ?? 0)}, mcp: ${String(byType.mcp ?? 0)}, rules: ${String(byType.rule ?? 0)}, commands: ${String(byType.command ?? 0)})`,
    `Symlink-shared groups: ${String(summary.sharedGroups ?? 0)} | Duplicates: ${String(summary.duplicateGroups ?? 0)} | MCP conflicts: ${String(summary.mcpConflicts ?? 0)} | Health alerts: ${String(summary.healthIssues ?? 0)}`,
    '',
    'Installed Agents:',
    ...(installedAgents.length > 0 ? installedAgents : ['- None detected']),
  ];
  return oneText(lines.join('\n'));
}

function renderDuplicatesAndConflicts(value: unknown): DshContentBlock[] {
  const data = asRecord(value);
  const sharedGroups = Array.isArray(data.sharedGroups) ? data.sharedGroups : [];
  const duplicates = Array.isArray(data.duplicates) ? data.duplicates : [];
  const mcpConflicts = Array.isArray(data.mcpConflicts) ? data.mcpConflicts : [];

  const lines: string[] = [
    `Symlink-shared groups: ${sharedGroups.length} | Physical duplicates: ${duplicates.length} | MCP conflicts: ${mcpConflicts.length}`,
  ];

  if (duplicates.length > 0) {
    lines.push('', 'Duplicates:');
    for (const entry of duplicates.slice(0, 20)) {
      const d = asRecord(entry);
      const agents = Array.isArray(d.agents) ? d.agents.map(String).join(', ') : '';
      const totalCopies = Array.isArray(d.items) ? d.items.length : 0;
      lines.push(
        `- [${String(d.type ?? 'item')}] ${String(d.name ?? d.normalizedName ?? '')}: keep ${String(d.recommendedKeepAgent ?? 'unknown')} (${totalCopies} copies across ${agents})`,
      );
    }
    if (duplicates.length > 20) {
      lines.push(`...and ${duplicates.length - 20} more duplicate group(s).`);
    }
  }

  if (mcpConflicts.length > 0) {
    lines.push('', 'MCP Conflicts (secrets redacted):');
    for (const entry of mcpConflicts.slice(0, 20)) {
      const c = asRecord(entry);
      const diffs = Array.isArray(c.differences)
        ? c.differences.map((diff) => String(asRecord(diff).field ?? '')).filter(Boolean).join(', ')
        : '';
      lines.push(
        `- ${String(c.name ?? c.normalizedName ?? '')}: differing fields [${diffs}] (recommended source: ${String(c.recommendedSourceAgent ?? 'unknown')})`,
      );
    }
    if (mcpConflicts.length > 20) {
      lines.push(`...and ${mcpConflicts.length - 20} more MCP conflict(s).`);
    }
  }

  if (duplicates.length === 0 && mcpConflicts.length === 0) {
    lines.push('No duplicate skills/plugins or MCP config conflicts detected.');
  }

  return oneText(lines.join('\n'));
}

function renderHealthIssues(value: unknown): DshContentBlock[] {
  const data = asRecord(value);
  const issues = Array.isArray(data.healthIssues) ? data.healthIssues : [];
  if (issues.length === 0) {
    return oneText('Health check passed: 0 issues detected across all scanned agents.');
  }
  const lines = [`Health check found ${issues.length} issue(s):`];
  for (const entry of issues.slice(0, 30)) {
    const issue = asRecord(entry);
    lines.push(
      `- [${String(issue.severity ?? 'warning').toUpperCase()}][${String(issue.code ?? 'issue')}] (${String(issue.agent ?? '')}) ${String(issue.itemName ?? '')}: ${String(issue.message ?? '')}`,
    );
  }
  if (issues.length > 30) {
    lines.push(`...and ${issues.length - 30} more issue(s).`);
  }
  return oneText(lines.join('\n'));
}

function renderUnifyPreview(value: unknown): DshContentBlock[] {
  const plan = asRecord(value);
  const actions = Array.isArray(plan.actions) ? plan.actions : [];
  const warnings = Array.isArray(plan.warnings) ? plan.warnings.map(String) : [];
  const executableCount = actions.filter((a) => asRecord(a).executable === true).length;
  const manualCount = actions.length - executableCount;
  const lines = [
    `Unify Plan Preview (read-only dry-run):`,
    `Proposed actions: ${actions.length} (${executableCount} auto-executable, ${manualCount} manual review)`,
  ];
  for (const entry of actions.slice(0, 20)) {
    const a = asRecord(entry);
    lines.push(
      `- [${String(a.kind ?? '')}] ${String(a.itemName ?? '')} (${String(a.targetAgent ?? '')}): ${String(a.reason ?? '')}`,
    );
  }
  if (actions.length > 20) {
    lines.push(`...and ${actions.length - 20} more action(s).`);
  }
  if (warnings.length > 0) {
    lines.push('', 'Warnings:');
    for (const w of warnings.slice(0, 10)) {
      lines.push(`- ${w}`);
    }
  }
  lines.push(
    '',
    'No files were modified. To apply safely with automatic backup and YES confirmation, run `npx agent-plugin-inventory unify --apply` or use the interactive dashboard via `inventory_dashboard`.',
  );
  return oneText(lines.join('\n'));
}

function renderSyncPreview(value: unknown): DshContentBlock[] {
  const plan = asRecord(value);
  const targets = Array.isArray(plan.targets) ? plan.targets : [];
  const targetNames = targets.map((t) => String(asRecord(t).targetAgent ?? '')).filter(Boolean);
  const lines = [
    `Skill Sync Preview (read-only dry-run):`,
    `Skill: ${String(plan.skillName ?? '')} (source: ${String(plan.sourceAgent ?? '')} -> ${String(plan.sourcePath ?? '')})`,
    'Targets:',
  ];
  for (const entry of targets) {
    const t = asRecord(entry);
    lines.push(
      `- ${String(t.targetAgent ?? '')}: [${String(t.status ?? '')}] ${String(t.targetPath ?? '')} (${String(t.reason ?? '')})`,
    );
  }
  if (targetNames.length > 0) {
    lines.push(
      '',
      `No files were modified. Apply with: npx agent-plugin-inventory sync ${String(plan.skillName ?? '')} --to ${targetNames.join(',')} --apply`,
    );
  }
  return oneText(lines.join('\n'));
}

export interface DashboardRuntimeState {
  running: RunningDashboardServer | null;
}

/**
 * Build the native DSH tool definitions backed by `agent-plugin-inventory`.
 * All audit/preview tools are strictly read-only and redact secrets; the dashboard
 * tool manages a loopback-only (127.0.0.1) CSRF-protected local web UI on demand.
 */
export function buildDshInventoryTools(
  config: DshPluginConfig = {},
  dashboardState: DashboardRuntimeState = { running: null },
): DshToolDefinition[] {
  const runScan = (args: Record<string, unknown>): ScanReport =>
    runFullScan(resolveScanOptions(config, args));

  return [
    {
      name: 'inventory_scan',
      description:
        'Read-only scan across 9 AI coding agents (Claude Code, Codex CLI, Cursor, Windsurf, Gemini CLI, OpenCode, Cline/Roo Code, DeepSeek Harness / DSH, Google Antigravity) plus ~/.agents/skills. Returns secret-redacted plugins, skills, MCP servers, rules, commands, and summary counts.',
      parameters: {
        type: 'object',
        properties: {
          projectDir: {
            type: 'string',
            description:
              'Optional absolute path to a project directory to include project-level agent configs.',
          },
          includeBuiltin: {
            type: 'boolean',
            description: 'Include agent built-in plugins/skills (default false).',
          },
        },
        additionalProperties: false,
      },
      output: {
        schema: OBJECT_RESULT_SCHEMA,
        render: (_args, value) => renderScanSummary(value),
      },
      isConcurrencySafe: () => true,
      timeoutMs: 30_000,
      async execute(rawArgs) {
        const args = asRecord(rawArgs);
        const report = runScan(args);
        return toLosslessJson(sanitizeReportForJson(report));
      },
    },
    {
      name: 'inventory_duplicates_and_conflicts',
      description:
        'Read-only detection of cross-agent duplicate skills/plugins (realpath symlink/junction aware) and MCP server config conflicts across all 9 AI coding agents, with sensitive env vars and headers redacted.',
      parameters: {
        type: 'object',
        properties: {
          projectDir: {
            type: 'string',
            description: 'Optional project directory path to include in the scan.',
          },
        },
        additionalProperties: false,
      },
      output: {
        schema: OBJECT_RESULT_SCHEMA,
        render: (_args, value) => renderDuplicatesAndConflicts(value),
      },
      isConcurrencySafe: () => true,
      timeoutMs: 30_000,
      async execute(rawArgs) {
        const args = asRecord(rawArgs);
        const report = runScan(args);
        const sanitized = sanitizeReportForJson(report) as Record<string, unknown>;
        return toLosslessJson({
          generatedAt: report.generatedAt,
          summary: report.summary,
          sharedGroups: sanitized.sharedGroups,
          duplicates: sanitized.duplicates,
          mcpConflicts: sanitized.mcpConflicts,
        });
      },
    },
    {
      name: 'inventory_health_check',
      description:
        'Read-only config health audit across all 9 AI coding agents: catches broken JSON/TOML/YAML syntax, invalid or dangling paths, unlaunchable MCP executables/scripts, DSH multi-profile version drift, and 90-day stale items.',
      parameters: {
        type: 'object',
        properties: {
          projectDir: {
            type: 'string',
            description: 'Optional project directory path to include in the health check.',
          },
        },
        additionalProperties: false,
      },
      output: {
        schema: OBJECT_RESULT_SCHEMA,
        render: (_args, value) => renderHealthIssues(value),
      },
      isConcurrencySafe: () => true,
      timeoutMs: 30_000,
      async execute(rawArgs) {
        const args = asRecord(rawArgs);
        const report = runScan(args);
        return toLosslessJson({
          generatedAt: report.generatedAt,
          totalIssues: report.healthIssues.length,
          healthIssues: report.healthIssues,
        });
      },
    },
    {
      name: 'inventory_preview_unify',
      description:
        'Zero-disk-write dry-run preview of a unification plan and secret-redacted config diffs for duplicate skills and MCP conflicts. Never modifies files.',
      parameters: {
        type: 'object',
        properties: {
          projectDir: {
            type: 'string',
            description: 'Optional project directory path.',
          },
          mode: {
            type: 'string',
            enum: ['link', 'delete'],
            description:
              'Strategy for duplicate skills: "link" (symlink/Windows junction, default) or "delete".',
          },
        },
        additionalProperties: false,
      },
      output: {
        schema: OBJECT_RESULT_SCHEMA,
        render: (_args, value) => renderUnifyPreview(value),
      },
      isConcurrencySafe: () => true,
      timeoutMs: 30_000,
      async execute(rawArgs) {
        const args = asRecord(rawArgs);
        const scanOpts = resolveScanOptions(config, args);
        const report = runFullScan(scanOpts);
        const duplicateMode = args.mode === 'delete' ? 'delete' : 'link';
        const plan = buildUnifyPlan(report, {
          overrides: scanOpts.overrides,
          duplicateMode,
        });
        return toLosslessJson(plan);
      },
    },
    {
      name: 'inventory_sync_preview',
      description:
        'Zero-disk-write dry-run preview for syncing an installed skill from one agent to other agents via symlinks/Windows junctions. Never modifies files.',
      parameters: {
        type: 'object',
        properties: {
          skill: {
            type: 'string',
            description: 'Name of the installed skill to sync.',
          },
          targets: {
            type: 'array',
            items: {
              type: 'string',
              enum: [...VALID_AGENT_IDS],
            },
            description:
              'Target agent IDs to sync the skill to (e.g. ["claude-code", "codex", "cursor", "dsh"]).',
          },
          source: {
            type: 'string',
            enum: [...VALID_AGENT_IDS],
            description: 'Optional explicit source agent ID.',
          },
          projectDir: {
            type: 'string',
            description: 'Optional project directory path.',
          },
        },
        required: ['skill', 'targets'],
        additionalProperties: false,
      },
      output: {
        schema: OBJECT_RESULT_SCHEMA,
        render: (_args, value) => renderSyncPreview(value),
      },
      isConcurrencySafe: () => true,
      timeoutMs: 30_000,
      async execute(rawArgs) {
        const args = asRecord(rawArgs);
        const skill = typeof args.skill === 'string' ? args.skill.trim() : '';
        if (!skill) {
          throw new Error('`skill` must be a non-empty skill name.');
        }
        const rawTargets = Array.isArray(args.targets) ? args.targets : [];
        const targets = rawTargets
          .filter((item): item is string => typeof item === 'string')
          .map((item) => item.trim())
          .filter((item): item is AgentId => VALID_AGENT_SET.has(item));
        if (targets.length === 0) {
          throw new Error(
            `\`targets\` must include at least one valid agent ID: ${VALID_AGENT_IDS.join(', ')}`,
          );
        }
        const sourceAgent =
          typeof args.source === 'string' && VALID_AGENT_SET.has(args.source.trim())
            ? (args.source.trim() as AgentId)
            : undefined;
        const scanOpts = resolveScanOptions(config, args);
        const report = runFullScan(scanOpts);
        const plan = buildSkillSyncPlan(report, skill, targets, {
          overrides: scanOpts.overrides,
          sourceAgent,
        });
        return toLosslessJson(plan);
      },
    },
    {
      name: 'inventory_audit_card',
      description:
        'Generate an anonymous, privacy-safe shareable text audit card summarizing installed agents, extensions, conflicts, and health alerts with zero file paths, zero usernames, and zero secrets.',
      parameters: {
        type: 'object',
        properties: {
          projectDir: {
            type: 'string',
            description: 'Optional project directory path.',
          },
          includeBuiltin: {
            type: 'boolean',
            description: 'Include built-in items in counts (default false).',
          },
        },
        additionalProperties: false,
      },
      output: {
        schema: OBJECT_RESULT_SCHEMA,
        render: (_args, value) => {
          const data = asRecord(value);
          return oneText(String(data.card ?? ''));
        },
      },
      isConcurrencySafe: () => true,
      timeoutMs: 30_000,
      async execute(rawArgs) {
        const args = asRecord(rawArgs);
        const report = runScan(args);
        const card = renderShareableTextCard(report);
        return toLosslessJson({
          generatedAt: report.generatedAt,
          summary: report.summary,
          card,
        });
      },
    },
    {
      name: 'inventory_dashboard',
      description:
        'Start, inspect status, or stop the local loopback-only (127.0.0.1) Agent Plugin Inventory visual web dashboard. All mutating actions in the dashboard require a per-session CSRF token and explicit YES confirmation.',
      parameters: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: ['start', 'status', 'stop'],
            description: 'Lifecycle action: "start" (default), "status", or "stop".',
          },
          port: {
            type: 'integer',
            description: 'Optional loopback port to listen on (default 4318; falls back to an available port if unspecified and occupied).',
          },
          openBrowser: {
            type: 'boolean',
            description: 'Whether to open the system browser when starting (default true).',
          },
          projectDir: {
            type: 'string',
            description: 'Optional project directory path to include in the dashboard scan.',
          },
        },
        additionalProperties: false,
      },
      output: {
        schema: OBJECT_RESULT_SCHEMA,
        render: (_args, value) => {
          const data = asRecord(value);
          if (data.running === true && typeof data.url === 'string') {
            return oneText(
              `Agent Plugin Inventory dashboard is running at ${data.url} (loopback 127.0.0.1 only, CSRF + YES confirmation protected).`,
            );
          }
          return oneText(String(data.message ?? 'Agent Plugin Inventory dashboard is stopped.'));
        },
      },
      isConcurrencySafe: () => false,
      timeoutMs: 30_000,
      async execute(rawArgs) {
        const args = asRecord(rawArgs);
        const action =
          args.action === 'stop' || args.action === 'status' ? args.action : 'start';

        if (action === 'status') {
          if (dashboardState.running) {
            return {
              running: true,
              url: dashboardState.running.url,
              port: dashboardState.running.port,
              message: `Dashboard running at ${dashboardState.running.url}`,
            };
          }
          return {
            running: false,
            message: 'Dashboard is not currently running.',
          };
        }

        if (action === 'stop') {
          if (!dashboardState.running) {
            return {
              running: false,
              message: 'Dashboard was already stopped.',
            };
          }
          const active = dashboardState.running;
          dashboardState.running = null;
          await active.close();
          return {
            running: false,
            message: `Stopped dashboard that was listening on ${active.url}.`,
          };
        }

        if (dashboardState.running) {
          return {
            running: true,
            url: dashboardState.running.url,
            port: dashboardState.running.port,
            alreadyRunning: true,
            message: `Dashboard is already running at ${dashboardState.running.url}`,
          };
        }

        const requestedPort =
          typeof args.port === 'number' && Number.isInteger(args.port) && args.port >= 0 && args.port <= 65535
            ? args.port
            : config.dashboardPort;
        const openBrowser =
          typeof args.openBrowser === 'boolean'
            ? args.openBrowser
            : config.openBrowser ?? true;
        const scanOptions = resolveScanOptions(config, args);

        const started = await startDashboardServer({
          port: requestedPort,
          openBrowser,
          scanOptions,
        });
        dashboardState.running = started;

        return {
          running: true,
          url: started.url,
          port: started.port,
          alreadyRunning: false,
          message: `Dashboard started at ${started.url}`,
        };
      },
    },
  ];
}

/**
 * Cordis plugin entry point for DeepSeek Harness (DSH).
 * Registers the bundled `agent-plugin-inventory` skill and 7 native `inventory_*` tools.
 */
export function apply(ctx: DshCordisContext, config: DshPluginConfig = {}): () => void {
  const disposers: Array<() => void> = [];
  const dashboardState: DashboardRuntimeState = { running: null };
  const warn = (message: string): void => {
    ctx.logger?.warn?.(message);
  };

  try {
    disposers.push(registerBundledSkill(ctx));
  } catch (err) {
    warn(
      `[agent-plugin-inventory] Failed to register bundled skill: ${
        err instanceof Error ? err.message : String(err)
      }`,
    );
  }

  if (ctx.tools && typeof ctx.tools.register === 'function') {
    const tools = buildDshInventoryTools(config, dashboardState);
    for (const definition of tools) {
      disposers.push(ctx.tools.register(definition));
    }
  }

  let disposed = false;
  const cleanup = (): void => {
    if (disposed) return;
    disposed = true;
    for (const dispose of disposers.splice(0).reverse()) {
      try {
        dispose();
      } catch {
        // Ignore teardown errors during host shutdown
      }
    }
    if (dashboardState.running) {
      const server = dashboardState.running;
      dashboardState.running = null;
      void server.close().catch(() => {});
    }
  };

  ctx.effect?.(() => cleanup);
  ctx.on?.('dispose', cleanup);

  return cleanup;
}
