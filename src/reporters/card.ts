import type { ScanReport } from '../types.js';

/**
 * Generates an anonymous, privacy-safe shareable summary card (zero paths, zero usernames, zero secrets).
 * Ideal for sharing audit snapshots on X/Twitter, GitHub, Reddit, or V2EX.
 */
export function renderShareableTextCard(report: ScanReport): string {
  const s = report.summary;
  const installedList = report.agents
    .filter((a) => a.installed && a.agent !== 'shared')
    .map((a) => `${a.displayName} (${a.items.length})`)
    .join(' · ');

  const lines = [
    '┌──────────────────────────────────────────────────────────────┐',
    '│  AI Coding Agent Setup Audit · agent-plugin-inventory        │',
    '├──────────────────────────────────────────────────────────────┤',
    `│  Agents Installed : ${s.installedAgents}/${s.totalAgentsSupported}`,
    `│  Total Extensions : ${s.totalItems} (plugins:${s.byType.plugin ?? 0}, skills:${s.byType.skill ?? 0}, mcp:${s.byType.mcp ?? 0})`,
    `│  Symlink Shared   : ${s.sharedGroups}  |  Duplicates: ${s.duplicateGroups}  |  MCP Conflicts: ${s.mcpConflicts}`,
    `│  Health Alerts    : ${s.healthIssues}`,
    `│  Active Stack     : ${installedList || 'None detected'}`,
    '├──────────────────────────────────────────────────────────────┤',
    '│  Audit yours: npx agent-plugin-inventory ui                  │',
    '└──────────────────────────────────────────────────────────────┘',
  ];
  return lines.join('\n');
}

export function renderShareableSvgCard(report: ScanReport): string {
  const s = report.summary;
  const activeAgents = report.agents
    .filter((a) => a.installed && a.agent !== 'shared')
    .map((a) => `${a.displayName} (${a.items.length})`)
    .join(' · ');
  const stackLine = escapeXml(
    activeAgents.length > 76 ? `${activeAgents.slice(0, 73)}...` : activeAgents || 'No agents detected',
  );
  const dupConf = s.duplicateGroups + s.mcpConflicts;
  const healthColor = s.healthIssues > 0 ? '#f87171' : '#34d399';
  const conflictColor = dupConf > 0 ? '#fbbf24' : '#34d399';

  return `<svg xmlns="http://www.w3.org/2000/svg" width="760" height="270" viewBox="0 0 760 270" role="img" aria-label="Agent Plugin Inventory Audit Card">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#0f172a"/>
      <stop offset="100%" stop-color="#1e293b"/>
    </linearGradient>
  </defs>
  <rect width="760" height="270" rx="16" fill="url(#bg)"/>
  <rect x="1" y="1" width="758" height="268" rx="15" fill="none" stroke="#334155" stroke-width="1.5"/>

  <rect x="28" y="24" width="36" height="36" rx="9" fill="#2563eb"/>
  <text x="46" y="48" text-anchor="middle" fill="#ffffff" font-family="system-ui, -apple-system, sans-serif" font-size="15" font-weight="800">AI</text>
  <text x="76" y="40" fill="#f8fafc" font-family="system-ui, -apple-system, sans-serif" font-size="17" font-weight="700">My AI Coding Agent Setup Audit</text>
  <text x="76" y="58" fill="#94a3b8" font-family="ui-monospace, Menlo, Consolas, monospace" font-size="11">Anonymous snapshot · zero paths · zero secrets · ${escapeXml(report.generatedAt.slice(0, 10))}</text>

  <g transform="translate(28, 82)">
    <rect width="166" height="86" rx="10" fill="#131c2e" stroke="#26354d"/>
    <text x="14" y="24" fill="#94a3b8" font-family="system-ui, sans-serif" font-size="11">DETECTED AGENTS</text>
    <text x="14" y="60" fill="#60a5fa" font-family="system-ui, sans-serif" font-size="30" font-weight="800">${s.installedAgents}/${s.totalAgentsSupported}</text>
    <text x="14" y="76" fill="#64748b" font-family="ui-monospace, monospace" font-size="10">supported harnesses</text>
  </g>

  <g transform="translate(208, 82)">
    <rect width="166" height="86" rx="10" fill="#131c2e" stroke="#26354d"/>
    <text x="14" y="24" fill="#94a3b8" font-family="system-ui, sans-serif" font-size="11">TOTAL EXTENSIONS</text>
    <text x="14" y="60" fill="#f8fafc" font-family="system-ui, sans-serif" font-size="30" font-weight="800">${s.totalItems}</text>
    <text x="14" y="76" fill="#64748b" font-family="ui-monospace, monospace" font-size="10">P:${s.byType.plugin ?? 0} · S:${s.byType.skill ?? 0} · MCP:${s.byType.mcp ?? 0}</text>
  </g>

  <g transform="translate(388, 82)">
    <rect width="166" height="86" rx="10" fill="#131c2e" stroke="#26354d"/>
    <text x="14" y="24" fill="#94a3b8" font-family="system-ui, sans-serif" font-size="11">DUP &amp; CONFLICTS</text>
    <text x="14" y="60" fill="${conflictColor}" font-family="system-ui, sans-serif" font-size="30" font-weight="800">${dupConf}</text>
    <text x="14" y="76" fill="#64748b" font-family="ui-monospace, monospace" font-size="10">${s.sharedGroups} shared · ${s.duplicateGroups} dup · ${s.mcpConflicts} mcp</text>
  </g>

  <g transform="translate(568, 82)">
    <rect width="164" height="86" rx="10" fill="#131c2e" stroke="#26354d"/>
    <text x="14" y="24" fill="#94a3b8" font-family="system-ui, sans-serif" font-size="11">HEALTH ALERTS</text>
    <text x="14" y="60" fill="${healthColor}" font-family="system-ui, sans-serif" font-size="30" font-weight="800">${s.healthIssues}</text>
    <text x="14" y="76" fill="#64748b" font-family="ui-monospace, monospace" font-size="10">broken / stale / drift</text>
  </g>

  <text x="28" y="200" fill="#cbd5e1" font-family="system-ui, sans-serif" font-size="12" font-weight="600">Active Stack: <tspan fill="#94a3b8" font-weight="400">${stackLine}</tspan></text>

  <line x1="28" y1="220" x2="732" y2="220" stroke="#26354d"/>
  <text x="28" y="246" fill="#94a3b8" font-family="ui-monospace, Menlo, Consolas, monospace" font-size="12">Audit yours: <tspan fill="#38bdf8" font-weight="600">npx agent-plugin-inventory ui</tspan></text>
  <text x="732" y="246" text-anchor="end" fill="#64748b" font-family="ui-monospace, monospace" font-size="11">github.com/qinmanjiang1/agent-plugin-inventory</text>
</svg>
`;
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}
