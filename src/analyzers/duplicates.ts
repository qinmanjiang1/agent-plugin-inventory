import type {
  AgentId,
  DuplicateGroup,
  HealthIssue,
  InventoryItem,
  McpConflictDiff,
  McpConflictGroup,
  SharedGroup,
} from '../types.js';
import {
  hashSecretForComparison,
  isSensitiveKey,
  looksLikeSecretValue,
  redactMcpSpec,
  splitSensitiveRecord,
} from '../utils/redact.js';

export interface DuplicateAnalysisResult {
  sharedGroups: SharedGroup[];
  duplicates: DuplicateGroup[];
  mcpConflicts: McpConflictGroup[];
}

export function analyzeDuplicatesAndConflicts(
  allItems: InventoryItem[],
  healthIssues: HealthIssue[],
  includeBuiltin = false,
): DuplicateAnalysisResult {
  const unhealthyItemIds = new Set<string>();
  for (const issue of healthIssues) {
    if (
      issue.itemId &&
      (issue.code === 'broken-config' ||
        issue.code === 'invalid-path' ||
        issue.code === 'cannot-start')
    ) {
      unhealthyItemIds.add(issue.itemId);
    }
  }

  const sharedGroups: SharedGroup[] = [];
  const duplicates: DuplicateGroup[] = [];
  const mcpConflicts: McpConflictGroup[] = [];

  // 1. Non-MCP items: separate shared (same realPath via symlink) from true physical duplicates
  const nonMcpGroups = new Map<string, InventoryItem[]>();
  for (const item of allItems) {
    if (item.type === 'mcp') continue;
    if (!includeBuiltin && item.source === 'builtin') continue;
    // Bundled skills (if ever present) are not deduplicated standalone
    if (item.ownedBy) continue;

    const key = `${item.type}:${item.normalizedName}`;
    const list = nonMcpGroups.get(key) ?? [];
    list.push(item);
    nonMcpGroups.set(key, list);
  }

  for (const groupItems of nonMcpGroups.values()) {
    const distinctAgents = [...new Set(groupItems.map((i) => i.agent))];
    if (distinctAgents.length < 2) continue;

    // Partition by resolved physical realPath
    const byRealPath = new Map<string, InventoryItem[]>();
    const noRealPathItems: InventoryItem[] = [];

    for (const item of groupItems) {
      if (item.realPath) {
        const list = byRealPath.get(item.realPath) ?? [];
        list.push(item);
        byRealPath.set(item.realPath, list);
      } else {
        noRealPathItems.push(item);
      }
    }

    // Record already-shared symlink groups (2+ agents pointing to the same realPath)
    for (const [rp, rpItems] of byRealPath.entries()) {
      const rpAgents = [...new Set(rpItems.map((i) => i.agent))];
      if (rpAgents.length >= 2) {
        sharedGroups.push({
          normalizedName: rpItems[0].normalizedName,
          name: rpItems[0].name,
          type: rpItems[0].type,
          realPath: rp,
          agents: rpAgents,
          items: rpItems,
        });
      }
    }

    // Count distinct physical installations
    const physicalCount = byRealPath.size + noRealPathItems.length;
    if (physicalCount < 2) {
      // Already unified via symlinks to a single physical directory!
      continue;
    }

    // Pick one representative per physical installation to avoid duplicating already-linked entries
    const physicalReps: InventoryItem[] = [];
    for (const rpItems of byRealPath.values()) {
      // Prefer the non-symlink (canonical) entry inside the same physical group
      const nonSym = rpItems.find((i) => !i.isSymlink) ?? rpItems[0];
      physicalReps.push(nonSym);
    }
    physicalReps.push(...noRealPathItems);

    const repAgents = [...new Set(physicalReps.map((i) => i.agent))];
    if (repAgents.length < 2) continue;

    const sorted = [...physicalReps].sort((a, b) =>
      compareCanonicalPriority(a, b, unhealthyItemIds),
    );
    const keep = sorted[0];
    const heterogeneousPlugin =
      keep.type === 'plugin' &&
      repAgents.filter((a) => a !== 'shared').length >= 2;

    duplicates.push({
      id: `dup:${keep.type}:${keep.normalizedName}`,
      normalizedName: keep.normalizedName,
      name: keep.name,
      type: keep.type,
      agents: repAgents,
      items: sorted,
      recommendedKeepId: keep.id,
      recommendedKeepAgent: keep.agent,
      recommendedKeepPath: keep.installPath ?? keep.configPath ?? '(未知路径)',
      reason: explainKeepReason(keep, sorted.slice(1), unhealthyItemIds),
      heterogeneousPlugin,
    });
  }

  // 2. MCP servers: group by normalizedName across agents/configs and inspect config differences
  const mcpGroups = new Map<string, InventoryItem[]>();
  for (const item of allItems) {
    if (item.type !== 'mcp' || !item.mcp) continue;
    if (!includeBuiltin && item.source === 'builtin') continue;

    const list = mcpGroups.get(item.normalizedName) ?? [];
    list.push(item);
    mcpGroups.set(item.normalizedName, list);
  }

  for (const groupItems of mcpGroups.values()) {
    if (groupItems.length < 2) continue;
    const distinctAgents = [...new Set(groupItems.map((i) => i.agent))];
    // Check conflicts across >=2 agents OR multiple config files for the same server name
    const distinctConfigs = new Set(groupItems.map((i) => i.configPath ?? i.id));
    if (distinctAgents.length < 2 && distinctConfigs.size < 2) continue;

    const diffs = detectMcpDifferences(groupItems);
    const sorted = [...groupItems].sort((a, b) =>
      compareMcpCanonicalPriority(a, b, unhealthyItemIds),
    );
    const canonical = sorted[0];

    if (diffs.length > 0) {
      const canonicalSpec = canonical.mcp!;
      const canonicalSensitiveEnv = splitSensitiveRecord(canonicalSpec.env).sensitiveKeys;
      const canonicalSensitiveHeaders = splitSensitiveRecord(
        canonicalSpec.headers,
      ).sensitiveKeys;

      const missingSensitiveKeysByAgent: Record<string, string[]> = {};
      for (const item of sorted.slice(1)) {
        const missing: string[] = [];
        for (const k of canonicalSensitiveEnv) {
          if (!item.mcp?.env || !(k in item.mcp.env)) {
            missing.push(`env.${k}`);
          }
        }
        for (const k of canonicalSensitiveHeaders) {
          if (!item.mcp?.headers || !(k in item.mcp.headers)) {
            missing.push(`headers.${k}`);
          }
        }
        if (missing.length > 0) {
          missingSensitiveKeysByAgent[item.agent] = missing;
        }
      }

      mcpConflicts.push({
        id: `mcp-conflict:${canonical.normalizedName}`,
        normalizedName: canonical.normalizedName,
        name: canonical.name,
        agents: distinctAgents,
        items: sorted,
        differences: diffs,
        recommendedSourceId: canonical.id,
        recommendedSourceAgent: canonical.agent,
        unifiedRedacted: redactMcpSpec(canonicalSpec),
        missingSensitiveKeysByAgent,
      });
    }
  }

  duplicates.sort((a, b) => a.normalizedName.localeCompare(b.normalizedName));
  mcpConflicts.sort((a, b) => a.normalizedName.localeCompare(b.normalizedName));
  sharedGroups.sort((a, b) => a.normalizedName.localeCompare(b.normalizedName));

  return { sharedGroups, duplicates, mcpConflicts };
}

function compareCanonicalPriority(
  a: InventoryItem,
  b: InventoryItem,
  unhealthyItemIds: Set<string>,
): number {
  // 1. Healthy first
  const aUnhealthy = unhealthyItemIds.has(a.id) ? 1 : 0;
  const bUnhealthy = unhealthyItemIds.has(b.id) ? 1 : 0;
  if (aUnhealthy !== bUnhealthy) return aUnhealthy - bUnhealthy;

  // 2. Higher SemVer first
  const semverCmp = compareSemverDesc(a.version, b.version);
  if (semverCmp !== 0) return semverCmp;

  // 3. Shared pool (~/.agents/skills) preferred
  const aShared = a.agent === 'shared' ? 0 : 1;
  const bShared = b.agent === 'shared' ? 0 : 1;
  if (aShared !== bShared) return aShared - bShared;

  // 4. Newer lastModified first
  const aMs = a.lastModified ? Date.parse(a.lastModified) : 0;
  const bMs = b.lastModified ? Date.parse(b.lastModified) : 0;
  if (aMs !== bMs) return bMs - aMs;

  return a.agent.localeCompare(b.agent);
}

function compareMcpCanonicalPriority(
  a: InventoryItem,
  b: InventoryItem,
  unhealthyItemIds: Set<string>,
): number {
  // 1. Healthy first
  const aUnhealthy = unhealthyItemIds.has(a.id) ? 1 : 0;
  const bUnhealthy = unhealthyItemIds.has(b.id) ? 1 : 0;
  if (aUnhealthy !== bUnhealthy) return aUnhealthy - bUnhealthy;

  // 2. Enabled first
  const aDisabled = a.mcp?.disabled ? 1 : 0;
  const bDisabled = b.mcp?.disabled ? 1 : 0;
  if (aDisabled !== bDisabled) return aDisabled - bDisabled;

  // 3. Standalone user config over plugin-bundled if both healthy
  const aBundled = a.ownedBy ? 1 : 0;
  const bBundled = b.ownedBy ? 1 : 0;
  if (aBundled !== bBundled) return aBundled - bBundled;

  // 4. Higher SemVer first
  const semverCmp = compareSemverDesc(a.version, b.version);
  if (semverCmp !== 0) return semverCmp;

  // 5. Newer mtime first
  const aMs = a.lastModified ? Date.parse(a.lastModified) : 0;
  const bMs = b.lastModified ? Date.parse(b.lastModified) : 0;
  if (aMs !== bMs) return bMs - aMs;

  return a.agent.localeCompare(b.agent);
}

function explainKeepReason(
  keep: InventoryItem,
  others: InventoryItem[],
  unhealthyItemIds: Set<string>,
): string {
  const reasons: string[] = [];
  const keepHealthy = !unhealthyItemIds.has(keep.id);
  const anyOtherUnhealthy = others.some((o) => unhealthyItemIds.has(o.id));
  if (keepHealthy && anyOtherUnhealthy) reasons.push('状态健康');

  const keepVer = parseSemver(keep.version);
  if (keepVer && others.some((o) => compareSemverDesc(keep.version, o.version) < 0)) {
    reasons.push(`版本更高 (${keep.version})`);
  }
  if (keep.agent === 'shared') {
    reasons.push('位于共享池 ~/.agents/skills');
  }
  if (reasons.length === 0 && keep.lastModified) {
    reasons.push(`修改时间最新 (${keep.lastModified.slice(0, 10)})`);
  }
  if (reasons.length === 0) {
    reasons.push('按默认规则选定主副本');
  }
  return reasons.join('，');
}

export function detectMcpDifferences(items: InventoryItem[]): McpConflictDiff[] {
  const diffs: McpConflictDiff[] = [];

  const transports = new Set(items.map((i) => i.mcp?.transport ?? 'unknown'));
  if (transports.size > 1) {
    diffs.push({
      field: 'transport',
      detail: items
        .map((i) => `${i.agent}=${i.mcp?.transport ?? 'unknown'}`)
        .join(' vs '),
    });
  }

  const commands = new Set(items.map((i) => i.mcp?.command ?? ''));
  if (commands.size > 1) {
    diffs.push({
      field: 'command',
      detail: items
        .map((i) => `${i.agent}=${i.mcp?.command ?? '(无)'}`)
        .join(' vs '),
    });
  }

  const argsSigs = new Set(items.map((i) => JSON.stringify(i.mcp?.args ?? [])));
  if (argsSigs.size > 1) {
    diffs.push({
      field: 'args',
      detail: items
        .map((i) => `${i.agent}=${JSON.stringify(i.mcp?.args ?? [])}`)
        .join(' vs '),
    });
  }

  const urls = new Set(items.map((i) => i.mcp?.url ?? ''));
  if (urls.size > 1) {
    diffs.push({
      field: 'url',
      detail: items
        .map((i) => `${i.agent}=${i.mcp?.url ?? '(无)'}`)
        .join(' vs '),
    });
  }

  const envDiffs = compareRedactedKeyValueMaps(
    items.map((i) => ({ agent: i.agent, map: i.mcp?.env })),
    'env',
  );
  diffs.push(...envDiffs);

  const headerDiffs = compareRedactedKeyValueMaps(
    items.map((i) => ({ agent: i.agent, map: i.mcp?.headers })),
    'headers',
  );
  diffs.push(...headerDiffs);

  return diffs;
}

function compareRedactedKeyValueMaps(
  entries: Array<{ agent: AgentId; map?: Record<string, string> }>,
  field: 'env' | 'headers',
): McpConflictDiff[] {
  const allKeys = new Set<string>();
  for (const e of entries) {
    if (!e.map) continue;
    for (const k of Object.keys(e.map)) allKeys.add(k);
  }

  const diffs: McpConflictDiff[] = [];
  for (const key of [...allKeys].sort()) {
    const anySensitive =
      isSensitiveKey(key) ||
      entries.some((e) => e.map?.[key] !== undefined && looksLikeSecretValue(e.map[key]));

    if (anySensitive) {
      const presence = entries.map((e) => ({
        agent: e.agent,
        present: e.map !== undefined && key in e.map,
        hash:
          e.map !== undefined && key in e.map
            ? hashSecretForComparison(e.map[key])
            : null,
      }));
      const missingAgents = presence.filter((p) => !p.present).map((p) => p.agent);
      const uniqueHashes = new Set(
        presence.filter((p) => p.hash !== null).map((p) => p.hash),
      );
      if (missingAgents.length > 0) {
        diffs.push({
          field,
          detail: `敏感键 ${key} 在 [${missingAgents.join(', ')}] 中缺失（值已脱敏）`,
        });
      } else if (uniqueHashes.size > 1) {
        diffs.push({
          field,
          detail: `敏感键 ${key} 在各 Agent 中值不一致（哈希比对不同，已脱敏）`,
        });
      }
    } else {
      const vals = new Set(
        entries.map((e) => (e.map && key in e.map ? e.map[key] : '__MISSING__')),
      );
      if (vals.size > 1) {
        const desc = entries
          .map((e) =>
            `${e.agent}=${e.map && key in e.map ? JSON.stringify(e.map[key]) : '(缺失)'}`,
          )
          .join(' vs ');
        diffs.push({
          field,
          detail: `${key}: ${desc}`,
        });
      }
    }
  }
  return diffs;
}

interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  prerelease: string;
}

export function parseSemver(raw: string): ParsedSemver | null {
  if (!raw || raw === '未知') return null;
  const cleaned = raw.trim().replace(/^[\^~>=<vV\s]+/, '');
  const m = cleaned.match(/^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?/);
  if (!m) return null;
  return {
    major: Number(m[1]),
    minor: Number(m[2]),
    patch: Number(m[3]),
    prerelease: m[4] ?? '',
  };
}

/** Descending order: returns < 0 if `a` is a newer version than `b`. */
export function compareSemverDesc(a: string, b: string): number {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (pa && !pb) return -1;
  if (!pa && pb) return 1;
  if (!pa || !pb) return 0;

  if (pa.major !== pb.major) return pb.major - pa.major;
  if (pa.minor !== pb.minor) return pb.minor - pa.minor;
  if (pa.patch !== pb.patch) return pb.patch - pa.patch;
  // Release beats prerelease
  if (!pa.prerelease && pb.prerelease) return -1;
  if (pa.prerelease && !pb.prerelease) return 1;
  return pb.prerelease.localeCompare(pa.prerelease);
}
