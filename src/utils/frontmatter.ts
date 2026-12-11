export interface SkillFrontmatter {
  name?: string;
  version?: string;
  description?: string;
  source?: string;
}

/**
 * Zero-dependency lightweight YAML frontmatter extractor for SKILL.md / rule markdown files.
 */
export function parseMarkdownFrontmatter(content: string): {
  ok: boolean;
  data: SkillFrontmatter;
  error?: string;
} {
  const normalized = content.replace(/^\uFEFF/, '');
  const match = normalized.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!match) {
    return { ok: true, data: {} };
  }

  const block = match[1];
  const data: SkillFrontmatter = {};
  const lines = block.split(/\r?\n/);

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    // Skip indented continuation lines (multiline descriptions)
    if (/^\s+/.test(rawLine)) continue;

    const colonIdx = rawLine.indexOf(':');
    if (colonIdx === -1) continue;

    const key = rawLine.slice(0, colonIdx).trim().toLowerCase();
    let val = rawLine.slice(colonIdx + 1).trim();

    if (val === '|' || val === '>' || val === '|-' || val === '>-') {
      const multiLines: string[] = [];
      while (i + 1 < lines.length && /^\s+/.test(lines[i + 1])) {
        i++;
        multiLines.push(lines[i].trim());
      }
      val = multiLines.join(' ');
    } else {
      val = stripQuotes(val);
    }

    if (key === 'name' && val) data.name = val;
    else if (key === 'version' && val) data.version = val;
    else if (key === 'description' && val) data.description = val;
    else if ((key === 'source' || key === 'repository') && val) data.source = val;
  }

  return { ok: true, data };
}

function stripQuotes(value: string): string {
  if (
    (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
    (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
  ) {
    return value.slice(1, -1);
  }
  return value;
}
