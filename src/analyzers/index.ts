import { scanAllAgents } from '../scanners/index.js';
import type { InventoryItem, ScanOptions, ScanReport, ScanSummary } from '../types.js';
import { analyzeDuplicatesAndConflicts } from './duplicates.js';
import { analyzeHealth } from './health.js';

export function runFullScan(options?: ScanOptions): ScanReport {
  const generatedAt = (options?.now ?? new Date()).toISOString();
  const agentResults = scanAllAgents(options);

  const includeBuiltin = options?.includeBuiltin ?? false;
  const filteredAgents = agentResults.map((ar) => ({
    ...ar,
    items: includeBuiltin
      ? ar.items
      : ar.items.filter((i) => i.source !== 'builtin'),
  }));

  const allItems: InventoryItem[] = filteredAgents.flatMap((a) => a.items);

  const healthIssues = analyzeHealth(filteredAgents, allItems, options);
  const { sharedGroups, duplicates, mcpConflicts } = analyzeDuplicatesAndConflicts(
    allItems,
    healthIssues,
    includeBuiltin,
  );

  const byAgent: Record<string, number> = {};
  const byType: Record<string, number> = {};
  for (const ar of filteredAgents) {
    byAgent[ar.agent] = ar.items.length;
  }
  for (const item of allItems) {
    byType[item.type] = (byType[item.type] ?? 0) + 1;
  }

  const realAgents = filteredAgents.filter((a) => a.agent !== 'shared');
  const summary: ScanSummary = {
    totalAgentsSupported: realAgents.length,
    installedAgents: realAgents.filter((a) => a.installed).length,
    totalItems: allItems.length,
    byAgent,
    byType,
    sharedGroups: sharedGroups.length,
    duplicateGroups: duplicates.length,
    mcpConflicts: mcpConflicts.length,
    healthIssues: healthIssues.length,
  };

  return {
    generatedAt,
    platform: process.platform,
    projectDir: options?.projectDir,
    agents: filteredAgents,
    items: allItems,
    sharedGroups,
    duplicates,
    mcpConflicts,
    healthIssues,
    summary,
  };
}

export { analyzeHealth } from './health.js';
export { analyzeDuplicatesAndConflicts } from './duplicates.js';
