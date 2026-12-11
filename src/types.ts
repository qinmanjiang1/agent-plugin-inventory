export type AgentId =
  | 'claude-code'
  | 'codex'
  | 'dsh'
  | 'antigravity'
  | 'cursor'
  | 'windsurf'
  | 'gemini-cli'
  | 'opencode'
  | 'cline'
  | 'shared';

export type RealAgentId = Exclude<AgentId, 'shared'>;

export type ItemType = 'plugin' | 'skill' | 'mcp' | 'command' | 'rule';

export type SourceType = 'official' | 'github' | 'local' | 'builtin' | 'unknown';

export type HealthSeverity = 'error' | 'warning' | 'info';

export type HealthCode =
  | 'broken-config'
  | 'invalid-path'
  | 'cannot-start'
  | 'stale-90d'
  | 'profile-version-drift';

export interface McpServerSpec {
  transport: 'stdio' | 'http' | 'unknown';
  command?: string;
  args?: string[];
  url?: string;
  env?: Record<string, string>;
  headers?: Record<string, string>;
  disabled?: boolean;
  /** Original config format for safe write-back */
  configFormat?: 'json' | 'toml' | 'yaml' | 'custom-json';
  /** Key name in the config file */
  configKey?: string;
}

export interface RedactedMcpServerSpec {
  transport: 'stdio' | 'http' | 'unknown';
  command?: string;
  args?: string[];
  url?: string;
  env?: Record<string, string>;
  headers?: Record<string, string>;
  disabled?: boolean;
  sensitiveEnvKeys: string[];
  sensitiveHeaderKeys: string[];
}

export interface InventoryItem {
  /** Unique deterministic ID for this scan entry */
  id: string;
  /** Canonical display/matching name */
  name: string;
  /** Normalized name for cross-agent duplicate/conflict matching */
  normalizedName: string;
  agent: AgentId;
  type: ItemType;
  source: SourceType;
  version: string;
  /** Install directory or target path (if applicable) */
  installPath?: string;
  /** Resolved physical path via fs.realpathSync (for symlink/junction dedup) */
  realPath?: string;
  /** Whether installPath is a symlink or Windows junction */
  isSymlink: boolean;
  /** Raw link target if isSymlink */
  symlinkTarget?: string;
  /** Config file where this item was declared or loaded from */
  configPath?: string;
  /** ISO string of last modification time */
  lastModified?: string;
  /** ISO string of last used time if reliably known, else undefined ("未知") */
  lastUsed?: string;
  /** Whether this item is explicitly enabled/referenced in agent config */
  isReferenced: boolean;
  /** If bundled inside a parent plugin (e.g., "plugin:figma") */
  ownedBy?: string;
  /** For multi-profile agents (e.g. DSH desktop/acp/web) */
  profiles?: string[];
  /** Per-profile versions when multiple profiles declare different versions */
  profileVersions?: Record<string, string>;
  /** For plugins: list of bundled skill names */
  bundledSkills?: string[];
  /** For MCP items: raw parsed spec (never directly serialized without redaction) */
  mcp?: McpServerSpec;
  /** Non-fatal parse/load notes */
  notes?: string[];
}

export interface ParseErrorRecord {
  agent: AgentId;
  configPath: string;
  format: 'json' | 'toml' | 'yaml' | 'frontmatter';
  message: string;
}

export interface AgentScanResult {
  agent: AgentId;
  displayName: string;
  installed: boolean;
  rootPaths: string[];
  configPaths: string[];
  items: InventoryItem[];
  parseErrors: ParseErrorRecord[];
  notes: string[];
}

export interface SharedGroup {
  normalizedName: string;
  name: string;
  type: ItemType;
  realPath: string;
  agents: AgentId[];
  items: InventoryItem[];
}

export interface DuplicateGroup {
  id: string;
  normalizedName: string;
  name: string;
  type: ItemType;
  agents: AgentId[];
  items: InventoryItem[];
  recommendedKeepId: string;
  recommendedKeepAgent: AgentId;
  recommendedKeepPath: string;
  reason: string;
  /** True if cross-agent plugins are heterogeneous and must not be symlink-merged */
  heterogeneousPlugin: boolean;
}

export interface McpConflictDiff {
  field: 'transport' | 'command' | 'args' | 'url' | 'env' | 'headers';
  detail: string;
}

export interface McpConflictGroup {
  id: string;
  normalizedName: string;
  name: string;
  agents: AgentId[];
  items: InventoryItem[];
  differences: McpConflictDiff[];
  recommendedSourceId: string;
  recommendedSourceAgent: AgentId;
  /** Unified non-sensitive template (sensitive values redacted) */
  unifiedRedacted: RedactedMcpServerSpec;
  /** Sensitive keys missing in specific target agents */
  missingSensitiveKeysByAgent: Record<string, string[]>;
}

export interface HealthIssue {
  id: string;
  code: HealthCode;
  severity: HealthSeverity;
  agent: AgentId;
  itemId?: string;
  itemName: string;
  itemType?: ItemType;
  path?: string;
  message: string;
}

export interface ScanSummary {
  totalAgentsSupported: number;
  installedAgents: number;
  totalItems: number;
  byAgent: Record<string, number>;
  byType: Record<string, number>;
  sharedGroups: number;
  duplicateGroups: number;
  mcpConflicts: number;
  healthIssues: number;
}

export interface ScanReport {
  generatedAt: string;
  platform: NodeJS.Platform;
  projectDir?: string;
  agents: AgentScanResult[];
  items: InventoryItem[];
  sharedGroups: SharedGroup[];
  duplicates: DuplicateGroup[];
  mcpConflicts: McpConflictGroup[];
  healthIssues: HealthIssue[];
  summary: ScanSummary;
}

export type UnifyActionKind =
  | 'link-skill'
  | 'delete-duplicate'
  | 'manual-plugin-review'
  | 'update-mcp-config';

export interface UnifyAction {
  id: string;
  kind: UnifyActionKind;
  itemName: string;
  itemType: ItemType;
  targetAgent: AgentId;
  targetPath: string;
  /** Source path to link to (for link-skill) or reference from */
  canonicalPath?: string;
  /** Backup destination relative path inside backup root */
  backupRelativePath: string;
  /** Human-readable explanation */
  reason: string;
  /** Whether this action modifies files automatically on --apply */
  executable: boolean;
  /** For update-mcp-config: redacted unified diff lines */
  diffPreview?: string;
  /** For update-mcp-config: non-sensitive spec to write (sensitive keys preserved from target) */
  mcpWriteSpec?: {
    configFormat: 'json' | 'toml' | 'yaml' | 'custom-json';
    configKey: string;
    transport: 'stdio' | 'http' | 'unknown';
    command?: string;
    args?: string[];
    url?: string;
    nonSensitiveEnv: Record<string, string>;
    nonSensitiveHeaders: Record<string, string>;
    missingSensitiveEnvKeys: string[];
    missingSensitiveHeaderKeys: string[];
  };
  /** User can toggle enabled=false in plan JSON to skip */
  enabled: boolean;
}

export interface UnifyPlan {
  schemaVersion: 1;
  generatedAt: string;
  backupRootPreview: string;
  actions: UnifyAction[];
  warnings: string[];
}

export interface BackupEntry {
  actionId: string;
  originalPath: string;
  backupPath: string;
  entryType: 'file' | 'directory' | 'symlink';
  originalSymlinkTarget?: string;
  operation: UnifyActionKind;
}

export interface BackupManifest {
  schemaVersion: 1;
  timestamp: string;
  createdAt: string;
  backupDir: string;
  entries: BackupEntry[];
}

export interface HistoryEntry {
  timestamp: string;
  action: string;
  path: string;
  result: 'ok' | 'skipped' | 'error';
  detail?: string;
  backupDir?: string;
}

export interface AgentPathOverrides {
  homeDir?: string;
  appDataDir?: string;
  localAppDataDir?: string;
  claudeDir?: string;
  claudeJsonPath?: string;
  codexDir?: string;
  dshDir?: string;
  geminiDir?: string;
  cursorDir?: string;
  cursorUserDir?: string;
  windsurfDir?: string;
  opencodeDir?: string;
  clineDir?: string;
  rooDir?: string;
  vscodeUserDir?: string;
  sharedAgentsDir?: string;
  stateDir?: string;
}

export interface ScanOptions {
  projectDir?: string;
  includeBuiltin?: boolean;
  now?: Date;
  staleDays?: number;
  overrides?: AgentPathOverrides;
  /** Optional override for PATH env in unit tests */
  pathEnv?: string;
}
