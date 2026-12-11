import { createHash } from 'node:crypto';
import type { McpServerSpec, RedactedMcpServerSpec } from '../types.js';

export const REDACTED_VALUE = '***REDACTED***';

const SENSITIVE_KEY_PATTERNS: RegExp[] = [
  /key/i,
  /token/i,
  /secret/i,
  /pass(word|phrase)?/i,
  /auth(orization)?/i,
  /credential/i,
  /cookie/i,
  /private/i,
  /bearer/i,
  /cert(ificate)?/i,
  /session/i,
  /signature/i,
  /jwt/i,
  /oauth/i,
  /pat$/i,
  /api[_-]?id/i,
];

const NON_SENSITIVE_KEY_ALLOWLIST = new Set([
  'NODE_ENV',
  'LOG_LEVEL',
  'DEBUG',
  'PORT',
  'HOST',
  'LANG',
  'TZ',
  'CI',
  'PATH',
  'HOME',
  'USERPROFILE',
  'PYTHONPATH',
  'UV_CACHE_DIR',
  'NPM_CONFIG_REGISTRY',
  'CONTENT-TYPE',
  'ACCEPT',
  'USER-AGENT',
]);

export function isSensitiveKey(key: string): boolean {
  const upper = key.trim().toUpperCase();
  if (NON_SENSITIVE_KEY_ALLOWLIST.has(upper)) {
    return false;
  }
  return SENSITIVE_KEY_PATTERNS.some((re) => re.test(key));
}

export function hashSecretForComparison(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

export function redactRecord(
  record?: Record<string, string>,
): { redacted?: Record<string, string>; sensitiveKeys: string[] } {
  if (!record) {
    return { redacted: undefined, sensitiveKeys: [] };
  }
  const redacted: Record<string, string> = {};
  const sensitiveKeys: string[] = [];
  for (const [k, v] of Object.entries(record)) {
    if (isSensitiveKey(k) || looksLikeSecretValue(v)) {
      redacted[k] = REDACTED_VALUE;
      sensitiveKeys.push(k);
    } else {
      redacted[k] = v;
    }
  }
  return { redacted, sensitiveKeys: sensitiveKeys.sort() };
}

export function looksLikeSecretValue(value: string): boolean {
  if (!value || value.length < 16) return false;
  if (/^(sk-|ghp_|gho_|github_pat_|xox[baprs]-|AIza[0-9A-Za-z_-]{20,}|Bearer\s+\S+)/.test(value)) {
    return true;
  }
  return false;
}

export function redactMcpSpec(spec: McpServerSpec): RedactedMcpServerSpec {
  const envResult = redactRecord(spec.env);
  const headerResult = redactRecord(spec.headers);
  const safeArgs = spec.args?.map((arg) => redactArgIfSensitive(arg));
  return {
    transport: spec.transport,
    ...(spec.command !== undefined ? { command: spec.command } : {}),
    ...(safeArgs !== undefined ? { args: safeArgs } : {}),
    ...(spec.url !== undefined ? { url: redactUrlCredentials(spec.url) } : {}),
    ...(envResult.redacted !== undefined ? { env: envResult.redacted } : {}),
    ...(headerResult.redacted !== undefined ? { headers: headerResult.redacted } : {}),
    ...(spec.disabled !== undefined ? { disabled: spec.disabled } : {}),
    sensitiveEnvKeys: envResult.sensitiveKeys,
    sensitiveHeaderKeys: headerResult.sensitiveKeys,
  };
}

export function redactArgIfSensitive(arg: string): string {
  const eqIdx = arg.indexOf('=');
  if (eqIdx > 0) {
    const keyPart = arg.slice(0, eqIdx).replace(/^-+/, '');
    const valPart = arg.slice(eqIdx + 1);
    if (isSensitiveKey(keyPart) || looksLikeSecretValue(valPart)) {
      return `${arg.slice(0, eqIdx + 1)}${REDACTED_VALUE}`;
    }
  }
  if (looksLikeSecretValue(arg)) {
    return REDACTED_VALUE;
  }
  return arg;
}

export function redactUrlCredentials(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.password) {
      parsed.password = 'REDACTED';
    }
    for (const [k, v] of parsed.searchParams.entries()) {
      if (isSensitiveKey(k) || looksLikeSecretValue(v)) {
        parsed.searchParams.set(k, 'REDACTED');
      }
    }
    return parsed.toString();
  } catch {
    return rawUrl;
  }
}

export function splitSensitiveRecord(record?: Record<string, string>): {
  nonSensitive: Record<string, string>;
  sensitiveKeys: string[];
} {
  const nonSensitive: Record<string, string> = {};
  const sensitiveKeys: string[] = [];
  if (!record) return { nonSensitive, sensitiveKeys };
  for (const [k, v] of Object.entries(record)) {
    if (isSensitiveKey(k) || looksLikeSecretValue(v)) {
      sensitiveKeys.push(k);
    } else {
      nonSensitive[k] = v;
    }
  }
  return { nonSensitive, sensitiveKeys: sensitiveKeys.sort() };
}
