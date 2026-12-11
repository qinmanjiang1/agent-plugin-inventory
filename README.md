# Agent Plugin Inventory (`agent-plugin-inventory`)

**English** | [简体中文](./README.zh-CN.md)

[![CI](https://github.com/qinmanjiang1/agent-plugin-inventory/actions/workflows/ci.yml/badge.svg)](https://github.com/qinmanjiang1/agent-plugin-inventory/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](./LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D20-339933.svg)](https://nodejs.org/)

> **v0.1.0 Public Beta** · TypeScript + Node.js CLI · Cross-platform (macOS / Windows / Linux) · Read-only by default · Zero secret leaks · Backup-first unification & instant rollback

Scan all AI coding agents on your machine (**Claude Code**, **Codex CLI**, **DeepSeek Harness / DSH**, **Google Antigravity**, **Cursor**) plus the shared `~/.agents/skills` pool. Instantly inventory every **Plugin / Skill / MCP Server / Command**, detect **duplicate installs, MCP config conflicts, broken configs, dead paths, and 90-day stale items**, and apply a **safe, backed-up unification plan** with one-command rollback.

> **Scope & Safety Boundary**: Built strictly for inventory and config unification—not general disk cleanup. Never touches `.env`, `.ssh`, `.git`, private keys, or your project source code.

---

## Why This Tool?

If you run 2–5 AI coding agents side-by-side, config drift builds up fast:
- The same Skill gets copied into Claude Code, Codex, DSH, and Antigravity—then diverges across versions.
- The same MCP server is configured with different `args` or environment variables across agents, breaking silently in one of them.
- A broken comma in `mcp_config.json` or invalid TOML in `config.toml` hides until a session fails.
- Cleaning up manually is risky—deleting a copy can break another agent, or overwrite API keys and comments in your config files.

`agent-plugin-inventory` turns this into a deterministic, auditable workflow: **Scan → Dry-Run Diff → Verified Backup → Confirmed Apply → Instant Restore**.

### What It Does in Plain English
- **Full Panorama (`scan` / `report`)**: Lists every plugin, skill, MCP server, and command installed across all 5 agents in seconds—and exports a clean, redacted Markdown report.
- **Duplicate & Conflict Catcher**: Spots redundant skill copies (while recognizing already-symlinked shared skills) and pinpoints line-level MCP config drift without ever exposing API keys.
- **Config Health Check**: Catches broken JSON/TOML/YAML files, dead paths, unlaunchable MCP commands/scripts, multi-profile version drift, and 90-day stale items.
- **Safe Unify & Instant Undo (`unify` / `restore`)**: Preview first with zero disk writes; after you confirm `yes`, backs up everything before deduplicating skills via symlinks/junctions and syncing MCP configs (preserving comments and secrets)—with one-command rollback anytime.

---

## 30-Second Quick Start

Requires **Node.js >= 20**.

```bash
# 1. Clone and build
git clone https://github.com/qinmanjiang1/agent-plugin-inventory.git
cd agent-plugin-inventory
npm install
npm run build

# 2. Run a 100% read-only inventory scan (writes nothing to disk)
node dist/cli.js scan

# 3. Generate a redacted Markdown report (./agent-plugin-report.md)
node dist/cli.js report

# 4. Preview the unification plan & redacted diff (strictly zero disk writes)
node dist/cli.js unify --dry-run
```

Optionally link globally to invoke `agent-plugin-inventory` from anywhere:

```bash
npm link
agent-plugin-inventory scan
```

> Full walkthrough, custom plan editing, and FAQ: **[Step-by-Step Tutorial (docs/TUTORIAL.en.md)](./docs/TUTORIAL.en.md)** | **[中文教程 (docs/TUTORIAL.md)](./docs/TUTORIAL.md)**

---

## Supported Agents & Probe Paths

**Zero-guessing policy**: Each scanner probes real cross-platform paths and reports `Not installed / Not found` when absent.

| Agent | Scanner | Cross-Platform Default Paths | Discovered Items | Verification |
| :--- | :--- | :--- | :--- | :--- |
| **Claude Code** | `src/scanners/claude-code.ts` | `~/.claude.json`, `~/.claude/{settings.json,plugins/,skills/,commands/}` (`--project` adds `.mcp.json`, `.claude/`) | Plugins, bundled MCPs, Skills, Commands, user MCPs | Standard paths + unit tests |
| **Codex CLI** | `src/scanners/codex.ts` | `~/.codex/{config.toml,plugins/,skills/}` (`--project` adds `.codex/`) | Plugins, Skills (separating `.system` builtins), MCPs | Live Windows + unit tests |
| **DeepSeek Harness (DSH)** | `src/scanners/dsh.ts` | `~/.dsh/{skills/,plugins/,profiles/*/{package.json,cordis.yml,cordis.patch.yml},storages/mcp_connector.json}` | Multi-profile aggregated plugins, profile version drift, Skills, MCPs | Live Windows + unit tests |
| **Google Antigravity** | `src/scanners/antigravity.ts` | `~/.gemini/config/{mcp_config.json,plugins/,skills/}` (plus `~/.gemini/antigravity/mcp_config.json`) | Plugins, bundled MCPs & Skill counts, standalone Skills, MCPs | Live Windows + unit tests |
| **Cursor** | `src/scanners/cursor.ts` | `~/.cursor/{mcp.json,skills/,rules/,extensions/}` + OS `Cursor/User` config dir | Extensions, Skills, Rules, MCPs | Standard paths + unit tests |
| **Shared Skill Pool** | `src/scanners/shared-agents.ts` | `~/.agents/skills/`, `~/.agents/.skill-lock.json` | Canonical shared skills (`realpath` symlink/junction aware) | Live Windows + unit tests |

---

## Core Capabilities

1. **Full Inventory (`scan` & `report`)**: Lists name, type, source (`official` / `github` / `local` / `builtin`), version, install/config path, last modified date, and last used date (`Unknown` when unavailable). Groups by agent and aggregates by name.
2. **Symlink-Aware Duplicate Detection**: Uses `fs.realpathSync` so skills already symlinked or Windows-junctioned to `~/.agents/skills` are recognized as **Shared (Already Unified)** instead of false duplicates. True physical duplicates are ranked by **health → SemVer → shared pool → newest mtime**.
3. **MCP Conflict Detection with Secret Redaction**: Compares `transport`, `command`, `args`, `url`, `env`, and `headers`. Sensitive keys (`*_KEY`, `*_TOKEN`, `*_SECRET`, `*_PASSWORD`, `Authorization`, etc.) are compared via in-memory SHA-256 hashes only and rendered as `***REDACTED***` across stdout, Markdown, JSON plans, diffs, and logs.
4. **Health Checks**:
   - **Broken config**: JSON / TOML / YAML parse errors without crashing the scan.
   - **Invalid path**: Missing install directories or dangling symlinks.
   - **Cannot start**: Static local check for missing executables (`PATH` + Windows extensions) or missing local script arguments (never spawns MCP processes, never makes network requests).
   - **Profile version drift**: Detects mismatched plugin versions across DSH profiles (`acp`, `desktop`, `web`).
   - **Stale (90+ days)**: Flags unmodified, unreferenced items older than 90 days while protecting agent builtins.
5. **Safe Unification & One-Command Rollback (`unify` & `restore`)**:
   - Duplicate **Skills** default to `link` mode (keeps the canonical copy and replaces redundant folders with symlinks, or directory Junctions on Windows without needing Admin rights); switchable to `--mode delete`.
   - Cross-agent heterogeneous **Plugins** are never blindly merged—marked for manual review instead.
   - TOML configs (e.g., Codex `config.toml`) use minimal section replacement + `smol-toml` syntax re-validation to preserve existing comments, unrelated tables, and existing secret values.

---

## CLI Reference

| Command | Description | Modifies Disk? |
| :--- | :--- | :--- |
| `agent-plugin-inventory scan [--project <dir>] [--include-builtin] [--json]` | Read-only inventory, duplicate/conflict detection, and health checks | No |
| `agent-plugin-inventory report [--out <file>] [--project <dir>]` | Generates a redacted Markdown report (default `./agent-plugin-report.md`) | Report file only |
| `agent-plugin-inventory unify --dry-run [--save-plan <dir>] [--mode link\|delete]` | Prints unification plan & redacted line diffs; pass `--save-plan` to export JSON + Markdown | No (strict zero-write) |
| `agent-plugin-inventory unify --apply [--plan <file>] [--mode link\|delete]` | Prompts for explicit `yes`, backs up & verifies every target, applies changes, and logs to `history.jsonl` | Yes (confirmed) |
| `agent-plugin-inventory restore <timestamp> [--dry-run]` | Restores files, directories, and symlinks from a backup batch | `--dry-run`: No / Apply: Yes |

---

## Backups, Audit Logs & Recovery

- **Backup Directory**:
  - macOS / Linux: `~/.agent-plugin-inventory/backups/<YYYYMMDD-HHmmss>/`
  - Windows: `%USERPROFILE%\.agent-plugin-inventory\backups\<YYYYMMDD-HHmmss>\`
  - Every batch writes a `manifest.json` and verifies backup integrity **before** any delete, symlink swap, or config edit proceeds.
- **Audit Log**: `~/.agent-plugin-inventory/history.jsonl` (timestamp, action, path, result, backup directory).
- **One-Command Restore**:
  ```bash
  # Preview what will be restored (read-only)
  agent-plugin-inventory restore 20261211-193000 --dry-run

  # Restore original files, directories, and configs
  agent-plugin-inventory restore 20261211-193000
  ```
- **Manual Restore**: Open `manifest.json` inside the backup folder and copy each `backupPath` back to its `originalPath`.

---

## Safety Guardrails

1. **Read-only by default**: `scan` and `unify --dry-run` touch zero files; non-interactive shells reject `unify --apply` unless explicitly confirmed.
2. **Hard path blocklist**: Built-in `isForbiddenPath` / `assertSafePath` guardrails block access to `.env*`, `.ssh`, `.git`, `.gnupg`, `.aws`, `.kube`, `*.pem`, `*.key`, and `credentials.*`.
3. **Zero plaintext secret output**: Secrets are never written into reports, JSON plans, diffs, or logs; config write-backs preserve existing secret values on target files and flag missing sensitive keys for manual entry.

---

## Development, Testing & Contributing

Unit tests run in isolated temp directories using mock fixtures—never touching your real machine configs:

```bash
npm run typecheck
npm test
```

- English Tutorial: [docs/TUTORIAL.en.md](./docs/TUTORIAL.en.md)
- Chinese Tutorial: [docs/TUTORIAL.md](./docs/TUTORIAL.md)
- Contributing & Adding a New Agent Scanner: [CONTRIBUTING.md](./CONTRIBUTING.md)
- Changelog: [CHANGELOG.md](./CHANGELOG.md)
- License: [MIT](./LICENSE)
