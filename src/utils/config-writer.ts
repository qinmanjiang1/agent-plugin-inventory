import fs from 'node:fs';
import { parse as parseToml } from 'smol-toml';
import type { UnifyAction } from '../types.js';
import { assertSafePath, safeReadText } from './fs-helpers.js';
import { isSensitiveKey, looksLikeSecretValue, REDACTED_VALUE } from './redact.js';

export interface ConfigUpdatePreview {
  ok: boolean;
  error?: string;
  /** New full file content to write (contains preserved target secrets) */
  newContent?: string;
  /** Redacted diff suitable for stdout, Markdown report, and plan JSON */
  redactedDiff?: string;
}

/**
 * Compute updated MCP config file content while:
 * 1. Preserving all unrelated entries and (for TOML) comments outside the target MCP section.
 * 2. Preserving existing sensitive env/header values on the target file without copying secrets into plan JSON.
 * 3. Producing a fully redacted line-by-line diff preview.
 */
export function computeMcpConfigUpdate(action: UnifyAction): ConfigUpdatePreview {
  if (action.kind !== 'update-mcp-config' || !action.mcpWriteSpec) {
    return { ok: false, error: '不是有效的 MCP 配置更新动作' };
  }

  assertSafePath(action.targetPath, '计算配置更新');
  const readRes = safeReadText(action.targetPath);
  if (!readRes.ok) {
    return { ok: false, error: `读取目标配置失败: ${readRes.error}` };
  }

  const spec = action.mcpWriteSpec;
  if (spec.configFormat === 'json') {
    return computeJsonMcpUpdate(readRes.text, spec);
  }
  if (spec.configFormat === 'toml') {
    return computeTomlMcpUpdate(readRes.text, spec);
  }
  if (spec.configFormat === 'custom-json') {
    return {
      ok: false,
      error: '目标配置为 Agent 专用嵌套 JSON 结构（如 DSH mcp_connector.json），为防止结构不兼容不自动改写，请参考统一方案手动修改',
    };
  }
  return {
    ok: false,
    error: `暂不支持自动改写 ${spec.configFormat} 格式配置，请参考方案手动修改`,
  };
}

function computeJsonMcpUpdate(
  originalText: string,
  spec: NonNullable<UnifyAction['mcpWriteSpec']>,
): ConfigUpdatePreview {
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(originalText.replace(/^\uFEFF/, '')) as Record<string, unknown>;
  } catch (err) {
    return {
      ok: false,
      error: `目标 JSON 配置解析失败，拒绝改写: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  const containerKey =
    typeof parsed.mcpServers === 'object' && parsed.mcpServers !== null
      ? 'mcpServers'
      : 'mcpServers';
  const servers =
    typeof parsed[containerKey] === 'object' && parsed[containerKey] !== null
      ? ({ ...(parsed[containerKey] as Record<string, unknown>) } as Record<string, unknown>)
      : {};

  const existingEntry =
    typeof servers[spec.configKey] === 'object' && servers[spec.configKey] !== null
      ? (servers[spec.configKey] as Record<string, unknown>)
      : {};

  const updatedEntry: Record<string, unknown> = { ...existingEntry };

  if (spec.transport === 'http') {
    delete updatedEntry.command;
    delete updatedEntry.args;
    if ('serverUrl' in existingEntry && !('url' in existingEntry)) {
      updatedEntry.serverUrl = spec.url;
    } else {
      updatedEntry.url = spec.url;
    }
    const mergedHeaders = mergePreservingSecrets(
      toStringRecord(existingEntry.headers),
      spec.nonSensitiveHeaders,
    );
    if (Object.keys(mergedHeaders).length > 0) {
      updatedEntry.headers = mergedHeaders;
    } else {
      delete updatedEntry.headers;
    }
  } else {
    delete updatedEntry.url;
    delete updatedEntry.serverUrl;
    if (spec.command !== undefined) updatedEntry.command = spec.command;
    if (spec.args !== undefined) updatedEntry.args = spec.args;
    const mergedEnv = mergePreservingSecrets(
      toStringRecord(existingEntry.env),
      spec.nonSensitiveEnv,
    );
    if (Object.keys(mergedEnv).length > 0) {
      updatedEntry.env = mergedEnv;
    } else {
      delete updatedEntry.env;
    }
  }

  servers[spec.configKey] = updatedEntry;
  const nextDoc = { ...parsed, [containerKey]: servers };
  const newContent = `${JSON.stringify(nextDoc, null, 2)}\n`;

  const oldRedactedBlock = JSON.stringify(
    redactEntryForDiff(existingEntry),
    null,
    2,
  );
  const newRedactedBlock = JSON.stringify(
    redactEntryForDiff(updatedEntry),
    null,
    2,
  );
  const redactedDiff = createLineDiff(
    `${spec.configKey} (before)`,
    oldRedactedBlock,
    `${spec.configKey} (after)`,
    newRedactedBlock,
  );

  return { ok: true, newContent, redactedDiff };
}

function computeTomlMcpUpdate(
  originalText: string,
  spec: NonNullable<UnifyAction['mcpWriteSpec']>,
): ConfigUpdatePreview {
  let parsed: Record<string, unknown>;
  try {
    parsed = parseToml(originalText.replace(/^\uFEFF/, '')) as Record<string, unknown>;
  } catch (err) {
    return {
      ok: false,
      error: `目标 TOML 配置解析失败，拒绝改写: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  const mcpServers =
    typeof parsed.mcp_servers === 'object' && parsed.mcp_servers !== null
      ? (parsed.mcp_servers as Record<string, unknown>)
      : {};
  const existingEntry =
    typeof mcpServers[spec.configKey] === 'object' && mcpServers[spec.configKey] !== null
      ? (mcpServers[spec.configKey] as Record<string, unknown>)
      : {};

  const mergedEnv = mergePreservingSecrets(
    toStringRecord(existingEntry.env),
    spec.nonSensitiveEnv,
  );
  const mergedHeaders = mergePreservingSecrets(
    toStringRecord(existingEntry.http_headers ?? existingEntry.headers),
    spec.nonSensitiveHeaders,
  );

  const eol = originalText.includes('\r\n') ? '\r\n' : '\n';
  const lines = originalText.split(/\r?\n/);

  const tablePrefix = formatTomlMcpHeaderPrefix(spec.configKey);
  const ranges = findTomlSectionLineRanges(lines, spec.configKey);

  const newBlockLines = renderTomlMcpBlock(
    spec.configKey,
    spec,
    mergedEnv,
    mergedHeaders,
    false,
  );
  const redactedNewBlockLines = renderTomlMcpBlock(
    spec.configKey,
    spec,
    mergedEnv,
    mergedHeaders,
    true,
  );

  let oldBlockLines: string[] = [];
  let updatedLines: string[];

  if (ranges.length === 0) {
    updatedLines = [...lines];
    if (updatedLines.length > 0 && updatedLines[updatedLines.length - 1].trim() !== '') {
      updatedLines.push('');
    }
    updatedLines.push(...newBlockLines);
  } else {
    // Replace first matched section with complete new block, remove any separated sub-tables of the same server
    const firstStart = ranges[0].start;
    oldBlockLines = ranges.flatMap((r) => lines.slice(r.start, r.end));
    const removedLineIndices = new Set<number>();
    for (const r of ranges) {
      for (let i = r.start; i < r.end; i++) {
        removedLineIndices.add(i);
      }
    }

    updatedLines = [];
    let inserted = false;
    for (let i = 0; i < lines.length; i++) {
      if (i === firstStart && !inserted) {
        updatedLines.push(...newBlockLines);
        inserted = true;
      }
      if (!removedLineIndices.has(i)) {
        updatedLines.push(lines[i]);
      }
    }
  }

  const newContent = updatedLines.join(eol);

  // Safety validation: parse the newly constructed TOML to verify zero syntax breakage.
  try {
    parseToml(newContent);
  } catch (err) {
    return {
      ok: false,
      error: `TOML 局部替换后校验未通过（已拒绝写入以保护原文件）: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  const redactedOldText = oldBlockLines.map((l) => redactTomlLine(l)).join('\n');
  const redactedNewText = redactedNewBlockLines.join('\n');
  const redactedDiff = createLineDiff(
    `${tablePrefix} (before)`,
    redactedOldText,
    `${tablePrefix} (after)`,
    redactedNewText,
  );

  return { ok: true, newContent, redactedDiff };
}

function formatTomlKey(key: string): string {
  return /^[A-Za-z0-9_-]+$/.test(key) ? key : JSON.stringify(key);
}

function formatTomlMcpHeaderPrefix(key: string): string {
  return `[mcp_servers.${formatTomlKey(key)}]`;
}

function renderTomlMcpBlock(
  key: string,
  spec: NonNullable<UnifyAction['mcpWriteSpec']>,
  env: Record<string, string>,
  headers: Record<string, string>,
  redact: boolean,
): string[] {
  const k = formatTomlKey(key);
  const out: string[] = [`[mcp_servers.${k}]`];
  if (spec.transport === 'http') {
    if (spec.url !== undefined) {
      out.push(`url = ${JSON.stringify(spec.url)}`);
    }
    if (Object.keys(headers).length > 0) {
      out.push('');
      out.push(`[mcp_servers.${k}.http_headers]`);
      for (const [hk, hv] of Object.entries(headers).sort(([a], [b]) => a.localeCompare(b))) {
        const displayVal = redact && (isSensitiveKey(hk) || looksLikeSecretValue(hv)) ? REDACTED_VALUE : hv;
        out.push(`${formatTomlKey(hk)} = ${JSON.stringify(displayVal)}`);
      }
    }
  } else {
    if (spec.command !== undefined) {
      out.push(`command = ${JSON.stringify(spec.command)}`);
    }
    if (spec.args !== undefined) {
      out.push(`args = [${spec.args.map((a) => JSON.stringify(a)).join(', ')}]`);
    }
    if (Object.keys(env).length > 0) {
      out.push('');
      out.push(`[mcp_servers.${k}.env]`);
      for (const [ek, ev] of Object.entries(env).sort(([a], [b]) => a.localeCompare(b))) {
        const displayVal = redact && (isSensitiveKey(ek) || looksLikeSecretValue(ev)) ? REDACTED_VALUE : ev;
        out.push(`${formatTomlKey(ek)} = ${JSON.stringify(displayVal)}`);
      }
    }
  }
  out.push('');
  return out;
}

function findTomlSectionLineRanges(
  lines: string[],
  serverKey: string,
): Array<{ start: number; end: number }> {
  const ranges: Array<{ start: number; end: number }> = [];
  let activeStart: number | null = null;

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    const headerMatch = trimmed.match(/^\[([^\[\]]+)\]\s*(?:#.*)?$/);
    if (headerMatch) {
      const headerBody = headerMatch[1].trim();
      const belongs = isMcpServerTomlHeader(headerBody, serverKey);
      if (belongs && activeStart === null) {
        activeStart = i;
      } else if (!belongs && activeStart !== null) {
        ranges.push({ start: activeStart, end: i });
        activeStart = null;
      }
    }
  }
  if (activeStart !== null) {
    ranges.push({ start: activeStart, end: lines.length });
  }
  return ranges;
}

function isMcpServerTomlHeader(headerBody: string, serverKey: string): boolean {
  const parts = splitTomlHeaderParts(headerBody);
  if (parts.length < 2) return false;
  return parts[0] === 'mcp_servers' && parts[1] === serverKey;
}

function splitTomlHeaderParts(header: string): string[] {
  const parts: string[] = [];
  let cur = '';
  let quote: '"' | "'" | null = null;
  let escape = false;

  for (let i = 0; i < header.length; i++) {
    const ch = header[i];
    if (escape) {
      cur += ch;
      escape = false;
      continue;
    }
    if (quote) {
      if (quote === '"' && ch === '\\') {
        escape = true;
      } else if (ch === quote) {
        quote = null;
      } else {
        cur += ch;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '.') {
      parts.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  if (cur.trim().length > 0 || parts.length > 0) {
    parts.push(cur.trim());
  }
  return parts;
}

function redactTomlLine(line: string): string {
  const eqIdx = line.indexOf('=');
  if (eqIdx <= 0) return line;
  const key = line.slice(0, eqIdx).trim().replace(/^["']|["']$/g, '');
  const val = line.slice(eqIdx + 1).trim();
  const unquoted = val.replace(/^["']|["']$/g, '');
  if (isSensitiveKey(key) || looksLikeSecretValue(unquoted)) {
    return `${line.slice(0, eqIdx + 1)} ${JSON.stringify(REDACTED_VALUE)}`;
  }
  return line;
}

function mergePreservingSecrets(
  existing: Record<string, string>,
  incomingNonSensitive: Record<string, string>,
): Record<string, string> {
  const merged: Record<string, string> = {};
  // Keep all existing sensitive values untouched
  for (const [k, v] of Object.entries(existing)) {
    if (isSensitiveKey(k) || looksLikeSecretValue(v)) {
      merged[k] = v;
    }
  }
  // Apply unified non-sensitive values
  for (const [k, v] of Object.entries(incomingNonSensitive)) {
    if (!isSensitiveKey(k) && !looksLikeSecretValue(v)) {
      merged[k] = v;
    }
  }
  return merged;
}

function toStringRecord(val: unknown): Record<string, string> {
  if (!val || typeof val !== 'object' || Array.isArray(val)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
    if (v !== undefined && v !== null) {
      out[k] = String(v);
    }
  }
  return out;
}

function redactEntryForDiff(entry: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(entry)) {
    if ((k === 'env' || k === 'headers') && v && typeof v === 'object' && !Array.isArray(v)) {
      const safeRec: Record<string, string> = {};
      for (const [rk, rv] of Object.entries(v as Record<string, unknown>)) {
        const strVal = String(rv ?? '');
        safeRec[rk] =
          isSensitiveKey(rk) || looksLikeSecretValue(strVal) ? REDACTED_VALUE : strVal;
      }
      out[k] = safeRec;
    } else {
      out[k] = v;
    }
  }
  return out;
}

export function createLineDiff(
  oldLabel: string,
  oldText: string,
  newLabel: string,
  newText: string,
): string {
  const oldLines = oldText ? oldText.split(/\r?\n/) : [];
  const newLines = newText ? newText.split(/\r?\n/) : [];
  const out: string[] = [`--- ${oldLabel}`, `+++ ${newLabel}`];

  // LCS-based minimal diff for clean line-level display
  const m = oldLines.length;
  const n = newLines.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (oldLines[i] === newLines[j]) dp[i][j] = dp[i + 1][j + 1] + 1;
      else dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }

  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (oldLines[i] === newLines[j]) {
      out.push(`  ${oldLines[i]}`);
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      out.push(`- ${oldLines[i]}`);
      i++;
    } else {
      out.push(`+ ${newLines[j]}`);
      j++;
    }
  }
  while (i < m) {
    out.push(`- ${oldLines[i++]}`);
  }
  while (j < n) {
    out.push(`+ ${newLines[j++]}`);
  }
  return out.join('\n');
}

export function atomicWriteText(targetPath: string, content: string): void {
  assertSafePath(targetPath, '写入配置文件');
  fs.writeFileSync(targetPath, content, 'utf8');
}
