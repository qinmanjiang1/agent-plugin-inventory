import fs from 'node:fs';
import path from 'node:path';
import type {
  AgentId,
  InventoryItem,
  ItemType,
  McpServerSpec,
  ParseErrorRecord,
  SourceType,
} from '../types.js';
import { parseMarkdownFrontmatter } from '../utils/frontmatter.js';
import {
  getLatestMtimeIso,
  inferSourceFromMetadata,
  inspectLink,
  isDirectory,
  isFile,
  normalizeName,
  safeReadDir,
  safeReadJson,
  safeReadText,
} from '../utils/fs-helpers.js';

export function makeItemId(
  agent: AgentId,
  type: ItemType,
  name: string,
  discriminator?: string,
): string {
  const base = `${agent}:${type}:${normalizeName(name)}`;
  return discriminator ? `${base}:${discriminator}` : base;
}

export function scanSkillsDirectory(params: {
  agent: AgentId;
  dirPath: string;
  defaultSource?: SourceType;
  isBuiltin?: boolean;
  isReferenced?: boolean;
  ownedBy?: string;
  lockMeta?: Map<string, { version?: string; source?: string; installedAt?: string; updatedAt?: string }>;
}): InventoryItem[] {
  if (!isDirectory(params.dirPath)) return [];
  const items: InventoryItem[] = [];
  const entries = safeReadDir(params.dirPath);

  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const fullPath = path.join(params.dirPath, entry.name);
    const linkInfo = inspectLink(fullPath);

    // Handle broken symlinks explicitly so health check catches invalid-path
    if (linkInfo.isSymlink && !linkInfo.targetExists) {
      items.push({
        id: makeItemId(params.agent, 'skill', entry.name, fullPath),
        name: entry.name,
        normalizedName: normalizeName(entry.name),
        agent: params.agent,
        type: 'skill',
        source: params.defaultSource ?? 'local',
        version: '未知',
        installPath: fullPath,
        realPath: undefined,
        isSymlink: true,
        symlinkTarget: linkInfo.symlinkTarget,
        isReferenced: params.isReferenced ?? true,
        ownedBy: params.ownedBy,
        notes: ['软链接指向的目标不存在'],
      });
      continue;
    }

    const isEntryDir = isDirectory(fullPath);
    const isMdFile = !isEntryDir && entry.name.toLowerCase().endsWith('.md');
    if (!isEntryDir && !isMdFile) continue;

    let displayName = isMdFile ? entry.name.replace(/\.md$/i, '') : entry.name;
    let version = '未知';
    let sourceMeta: string | undefined;
    let skillMdPath: string | undefined;

    if (isEntryDir) {
      const candidateMd = findSkillMarkdown(fullPath);
      if (candidateMd) {
        skillMdPath = candidateMd;
        const textRes = safeReadText(candidateMd);
        if (textRes.ok) {
          const fm = parseMarkdownFrontmatter(textRes.text);
          if (fm.data.name) displayName = fm.data.name;
          if (fm.data.version) version = fm.data.version;
          if (fm.data.source) sourceMeta = fm.data.source;
        }
      }
      // Also check package.json inside skill dir for version/repo if present
      const pkgPath = path.join(fullPath, 'package.json');
      if (isFile(pkgPath)) {
        const pkgRes = safeReadJson<Record<string, unknown>>(pkgPath);
        if (pkgRes.ok && pkgRes.data) {
          if (version === '未知' && typeof pkgRes.data.version === 'string') {
            version = pkgRes.data.version;
          }
          if (!sourceMeta && typeof pkgRes.data.repository === 'string') {
            sourceMeta = pkgRes.data.repository;
          }
        }
      }
    } else {
      skillMdPath = fullPath;
      const textRes = safeReadText(fullPath);
      if (textRes.ok) {
        const fm = parseMarkdownFrontmatter(textRes.text);
        if (fm.data.name) displayName = fm.data.name;
        if (fm.data.version) version = fm.data.version;
        if (fm.data.source) sourceMeta = fm.data.source;
      }
    }

    const norm = normalizeName(displayName);
    const lock = params.lockMeta?.get(norm) ?? params.lockMeta?.get(normalizeName(entry.name));
    if (version === '未知' && lock?.version) version = lock.version;
    if (!sourceMeta && lock?.source) sourceMeta = lock.source;

    const source: SourceType = params.isBuiltin
      ? 'builtin'
      : params.defaultSource && !sourceMeta
        ? params.defaultSource
        : inferSourceFromMetadata({ source: sourceMeta, isBuiltin: params.isBuiltin });

    items.push({
      id: makeItemId(params.agent, 'skill', displayName, fullPath),
      name: displayName,
      normalizedName: norm,
      agent: params.agent,
      type: 'skill',
      source,
      version,
      installPath: fullPath,
      realPath: linkInfo.realPath,
      isSymlink: linkInfo.isSymlink,
      symlinkTarget: linkInfo.symlinkTarget,
      configPath: skillMdPath,
      lastModified: getLatestMtimeIso(fullPath) ?? lock?.updatedAt ?? lock?.installedAt,
      lastUsed: undefined,
      isReferenced: params.isReferenced ?? true,
      ownedBy: params.ownedBy,
    });
  }

  return items;
}

function findSkillMarkdown(dirPath: string): string | undefined {
  for (const fname of ['SKILL.md', 'skill.md', 'README.md']) {
    const p = path.join(dirPath, fname);
    if (isFile(p)) return p;
  }
  return undefined;
}

export function scanCommandsDirectory(params: {
  agent: AgentId;
  dirPath: string;
  type?: 'command' | 'rule';
  defaultSource?: SourceType;
}): InventoryItem[] {
  if (!isDirectory(params.dirPath)) return [];
  const itemType = params.type ?? 'command';
  const items: InventoryItem[] = [];

  for (const entry of safeReadDir(params.dirPath)) {
    if (entry.name.startsWith('.')) continue;
    const fullPath = path.join(params.dirPath, entry.name);
    const linkInfo = inspectLink(fullPath);
    if (!isFile(fullPath) && !linkInfo.isSymlink) continue;

    const name = entry.name.replace(/\.(md|mdc|txt|json|yaml|yml)$/i, '');
    items.push({
      id: makeItemId(params.agent, itemType, name, fullPath),
      name,
      normalizedName: normalizeName(name),
      agent: params.agent,
      type: itemType,
      source: params.defaultSource ?? 'local',
      version: '未知',
      installPath: fullPath,
      realPath: linkInfo.realPath,
      isSymlink: linkInfo.isSymlink,
      symlinkTarget: linkInfo.symlinkTarget,
      configPath: fullPath,
      lastModified: getLatestMtimeIso(fullPath),
      lastUsed: undefined,
      isReferenced: true,
    });
  }
  return items;
}

export function parseMcpServersObject(params: {
  agent: AgentId;
  serversObj: unknown;
  configPath: string;
  configFormat: 'json' | 'toml' | 'yaml';
  source?: SourceType;
  ownedBy?: string;
  version?: string;
}): InventoryItem[] {
  if (
    !params.serversObj ||
    typeof params.serversObj !== 'object' ||
    Array.isArray(params.serversObj)
  ) {
    return [];
  }

  const mtime = getLatestMtimeIso(params.configPath, 0);
  const items: InventoryItem[] = [];

  for (const [serverName, rawVal] of Object.entries(
    params.serversObj as Record<string, unknown>,
  )) {
    if (!rawVal || typeof rawVal !== 'object' || Array.isArray(rawVal)) continue;
    const raw = rawVal as Record<string, unknown>;
    const spec = parseSingleMcpSpec(serverName, raw, params.configFormat);

    items.push({
      id: makeItemId(
        params.agent,
        'mcp',
        serverName,
        params.ownedBy ? `${params.ownedBy}:${params.configPath}` : params.configPath,
      ),
      name: serverName,
      normalizedName: normalizeName(serverName),
      agent: params.agent,
      type: 'mcp',
      source: params.source ?? 'local',
      version: params.version ?? '未知',
      installPath: undefined,
      realPath: undefined,
      isSymlink: false,
      configPath: params.configPath,
      lastModified: mtime,
      lastUsed: undefined,
      isReferenced: spec.disabled !== true,
      ownedBy: params.ownedBy,
      mcp: spec,
    });
  }

  return items;
}

export function parseSingleMcpSpec(
  configKey: string,
  raw: Record<string, unknown>,
  configFormat: 'json' | 'toml' | 'yaml' | 'custom-json',
): McpServerSpec {
  const command = typeof raw.command === 'string' ? raw.command : undefined;
  const args = Array.isArray(raw.args) ? raw.args.map((a) => String(a)) : undefined;
  const url =
    typeof raw.url === 'string'
      ? raw.url
      : typeof raw.serverUrl === 'string'
        ? raw.serverUrl
        : typeof raw.endpoint === 'string'
          ? raw.endpoint
          : undefined;

  const env = toOptionalStringRecord(raw.env);
  const headers = toOptionalStringRecord(raw.headers ?? raw.http_headers);

  let transport: 'stdio' | 'http' | 'unknown' = 'unknown';
  if (command) transport = 'stdio';
  else if (url) transport = 'http';
  else if (typeof raw.type === 'string') {
    const t = raw.type.toLowerCase();
    if (t === 'stdio') transport = 'stdio';
    else if (t === 'http' || t === 'sse' || t === 'streamable-http') transport = 'http';
  }

  const disabled =
    raw.disabled === true || raw.enabled === false ? true : undefined;

  return {
    transport,
    ...(command !== undefined ? { command } : {}),
    ...(args !== undefined ? { args } : {}),
    ...(url !== undefined ? { url } : {}),
    ...(env !== undefined ? { env } : {}),
    ...(headers !== undefined ? { headers } : {}),
    ...(disabled !== undefined ? { disabled } : {}),
    configFormat,
    configKey,
  };
}

function toOptionalStringRecord(val: unknown): Record<string, string> | undefined {
  if (!val || typeof val !== 'object' || Array.isArray(val)) return undefined;
  const entries = Object.entries(val as Record<string, unknown>);
  if (entries.length === 0) return undefined;
  const out: Record<string, string> = {};
  for (const [k, v] of entries) {
    if (v !== undefined && v !== null) {
      out[k] = String(v);
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function scanJsonMcpFile(params: {
  agent: AgentId;
  filePath: string;
  source?: SourceType;
  ownedBy?: string;
  version?: string;
  parseErrors: ParseErrorRecord[];
}): InventoryItem[] {
  if (!isFile(params.filePath)) return [];
  const res = safeReadJson<Record<string, unknown>>(params.filePath);
  if (!res.ok) {
    params.parseErrors.push({
      agent: params.agent,
      configPath: params.filePath,
      format: 'json',
      message: res.error,
    });
    return [];
  }
  const serversObj =
    res.data && typeof res.data === 'object'
      ? (res.data.mcpServers ?? res.data.mcp_servers ?? res.data.servers)
      : undefined;
  return parseMcpServersObject({
    agent: params.agent,
    serversObj,
    configPath: params.filePath,
    configFormat: 'json',
    source: params.source,
    ownedBy: params.ownedBy,
    version: params.version,
  });
}

export function listBundledSkillNames(dirPath: string): string[] {
  if (!isDirectory(dirPath)) return [];
  const names: string[] = [];
  for (const entry of safeReadDir(dirPath)) {
    if (entry.name.startsWith('.')) continue;
    const full = path.join(dirPath, entry.name);
    if (isDirectory(full) || entry.name.toLowerCase().endsWith('.md')) {
      names.push(entry.name.replace(/\.md$/i, ''));
    }
  }
  return names.sort();
}

export function dirHasAnyFile(dirPath: string): boolean {
  try {
    return fs.readdirSync(dirPath).length > 0;
  } catch {
    return false;
  }
}
