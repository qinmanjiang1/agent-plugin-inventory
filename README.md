# Agent Plugin Inventory (`agent-plugin-inventory`)

**English** | [简体中文](./README.zh-CN.md)

[![CI](https://github.com/qinmanjiang1/agent-plugin-inventory/actions/workflows/ci.yml/badge.svg)](https://github.com/qinmanjiang1/agent-plugin-inventory/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/agent-plugin-inventory.svg)](https://www.npmjs.com/package/agent-plugin-inventory)
[![npm downloads](https://img.shields.io/npm/dm/agent-plugin-inventory.svg)](https://www.npmjs.com/package/agent-plugin-inventory)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](./LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D20-339933.svg)](https://nodejs.org/)

> **v0.4.0** · Native DeepSeek Harness (DSH) Plugin + Visual Web Dashboard + Cross-Agent Skill Sync + CLI + Universal Agent Skill + Read-Only MCP Server · Supports **9 AI Coding Agents** + `~/.agents/skills`

<p align="center">
  <img src="./docs/images/dashboard-overview-light.png" alt="Agent Plugin Inventory Visual Dashboard (Light)" width="100%" />
</p>

<details>
<summary><b>More Screenshots: Dark Mode MCP Conflict Diff, Unify Studio & Shareable Audit Card</b></summary>
<br />
<p align="center">
  <img src="./docs/images/dashboard-conflicts-dark.png" alt="Duplicate Comparison & Redacted MCP Conflict Diff (Dark Mode)" width="100%" />
</p>
<p align="center">
  <img src="./docs/images/dashboard-unify-zh.png" alt="Unify Studio with Redacted Diffs & Backup Preview (Chinese UI)" width="100%" />
</p>
<p align="center">
  <img src="./docs/images/demo-audit-card.svg" alt="Anonymous Shareable Audit Card SVG" width="760" />
</p>
</details>

Scan and unify all AI coding agents on your machine (**Claude Code**, **Codex CLI**, **Cursor**, **Windsurf**, **Gemini CLI**, **OpenCode**, **Cline / Roo Code**, **DeepSeek Harness / DSH**, **Google Antigravity**) plus the shared `~/.agents/skills` pool. Instantly inventory every **Plugin / Skill / MCP Server / Command / Rule**, sync skills across agents in one click, catch **duplicates, MCP conflicts, broken configs, dead paths, and 90-day stale items**, and apply a **safe, backed-up unification plan** with one-command rollback.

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
- **Full Panorama across 9 Agents (`ui` / `scan` / `report`)**: Opens a local visual dashboard (or exports an offline HTML/Markdown report) listing every plugin, skill, MCP server, rule, and command in seconds.
- **Cross-Agent Skill Sync (`sync` or Dashboard button)**: Share any installed skill from one agent to others via symlinks/Windows junctions (backing up any existing target first)—turning a periodic audit tool into a daily workflow booster.
- **Duplicate & Conflict Catcher**: Spots redundant skill copies (while recognizing already-symlinked shared skills) and pinpoints line-level MCP config drift without ever exposing API keys.
- **Config Health Check & Shareable Card (`card`)**: Catches broken JSON/TOML/YAML files, dead paths, unlaunchable MCPs, multi-profile drift, and 90-day stale items—plus generates an anonymous SVG/text audit card safe to share on X/GitHub/Reddit.
- **Safe Unify & Instant Undo (`unify` / `restore`)**: Preview first with zero disk writes; after explicit `YES` confirmation, backs up everything before deduplicating skills and syncing MCP configs (preserving comments and secrets)—with one-command rollback anytime.

---

## 10-Second Quick Start

Requires **Node.js >= 20**.

### Zero-Install via `npx` (Recommended)
```bash
# Open the visual web dashboard directly in your browser (100% read-only until confirmed)
npx agent-plugin-inventory ui

# Or run terminal audit / export offline HTML / generate anonymous shareable card
npx agent-plugin-inventory scan
npx agent-plugin-inventory report --html
npx agent-plugin-inventory card --svg
```

### Or Install Globally
```bash
npm install -g agent-plugin-inventory
agent-plugin-inventory ui
```

### Or Run from Source
```bash
git clone https://github.com/qinmanjiang1/agent-plugin-inventory.git
cd agent-plugin-inventory
npm install && npm run build
node dist/cli.js ui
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
| **Windsurf** | `src/scanners/windsurf.ts` | `~/.codeium/windsurf/{mcp_config.json,skills/,memories/}` (`--project` adds `.windsurf/`) | Skills, Rules, Workflows, MCPs | Standard paths + unit tests |
| **Gemini CLI** | `src/scanners/gemini-cli.ts` | `~/.gemini/{settings.json,extensions/,skills/}` (isolated from Antigravity `~/.gemini/config/`) | Extensions, bundled MCPs, Skills, MCPs | Standard paths + unit tests |
| **OpenCode** | `src/scanners/opencode.ts` | `~/.config/opencode/{opencode.json,opencode.jsonc,skills/,plugins/,commands/}` | JSONC MCPs, Plugins, Skills, Commands | Standard paths + unit tests |
| **Cline / Roo Code** | `src/scanners/cline.ts` | VS Code `globalStorage/{saoudrizwan.claude-dev,rooveterinaryinc.roo-cline}/settings/`, `~/.cline/skills/`, `~/.roo/skills/` | MCPs, Skills, `.clinerules` / `.roo/rules` | Standard paths + unit tests |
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

## Connect to Different Harnesses & Agents

Beyond the CLI and browser dashboard, this repository ships **three native adapters** so DeepSeek Harness (DSH) and any other AI coding harness can use it directly:

### Option A: Install as a Native DeepSeek Harness (DSH) Plugin (Recommended for DSH)
Declares `dsh.bundle` + `cordis.patch.yml` and automatically registers the bundled `agent-plugin-inventory` skill plus **7 native tools** (`inventory_scan`, `inventory_duplicates_and_conflicts`, `inventory_health_check`, `inventory_preview_unify`, `inventory_sync_preview`, `inventory_audit_card`, `inventory_dashboard`):
```bash
# Install into a DSH profile (e.g. web, desktop, or acp)
dsh plugin --profile web add agent-plugin-inventory
# Or install directly from a GitHub Release tarball
dsh plugin --profile web add -w "https://github.com/qinmanjiang1/agent-plugin-inventory/releases/download/v0.4.0/agent-plugin-inventory-0.4.0.tgz"
```

### Option B: Install as a Universal Agent Skill (`SKILL.md`)
Copy or symlink [`skills/agent-plugin-inventory`](./skills/agent-plugin-inventory/SKILL.md) into your shared skill pool or any agent's skills folder:
```bash
# Shared pool (works with Antigravity / Orca / multi-agent setups)
cp -r skills/agent-plugin-inventory ~/.agents/skills/

# Or per-agent: ~/.claude/skills/ | ~/.codex/skills/ | ~/.cursor/skills/ | ~/.dsh/skills/
```
Then simply ask your agent: *"Audit my installed AI agent plugins and open the visual dashboard."*

### Option C: Connect as a Read-Only MCP Server (`agent-plugin-inventory mcp`)
Exposes 4 strictly read-only, secret-redacted tools (`scan_inventory`, `get_duplicates_and_conflicts`, `get_health_issues`, `preview_unify_plan`):

- **Claude Code (`~/.claude.json`), Cursor (`~/.cursor/mcp.json`), Windsurf (`~/.codeium/windsurf/mcp_config.json`), Antigravity (`~/.gemini/config/mcp_config.json`)**:
  ```json
  {
    "mcpServers": {
      "agent-plugin-inventory": {
        "command": "npx",
        "args": ["-y", "agent-plugin-inventory", "mcp"]
      }
    }
  }
  ```
- **Codex CLI (`~/.codex/config.toml`)**:
  ```toml
  [mcp_servers.agent-plugin-inventory]
  command = "npx"
  args = ["-y", "agent-plugin-inventory", "mcp"]
  ```

---

## CLI Reference

| Command | Description | Modifies Disk? |
| :--- | :--- | :--- |
| `agent-plugin-inventory ui [--port 4318] [--no-open]` | Starts local visual Web Dashboard on `127.0.0.1` (CSRF + `YES` confirmation for apply/restore) | Only when explicitly confirmed |
| `agent-plugin-inventory scan [--project <dir>] [--include-builtin] [--json]` | Read-only inventory, duplicate/conflict detection, and health checks | No |
| `agent-plugin-inventory report [--html] [--out <file>] [--project <dir>]` | Generates redacted Markdown (`--html` outputs standalone interactive HTML report) | Report file only |
| `agent-plugin-inventory mcp [--project <dir>]` | Starts read-only stdio JSON-RPC 2.0 MCP server for any MCP harness | No |
| `agent-plugin-inventory unify --dry-run [--save-plan <dir>] [--mode link\|delete]` | Prints unification plan & redacted line diffs; pass `--save-plan` to export JSON + Markdown | No (strict zero-write) |
| `agent-plugin-inventory unify --apply [--plan <file>] [--mode link\|delete]` | Prompts for explicit `yes`, backs up & verifies every target, applies changes, and logs to `history.jsonl` | Yes (confirmed) |
| `agent-plugin-inventory sync <skill> --to <a,b> [--dry-run \| --apply]` | Syncs an installed skill to target agents via symlinks/junctions (backs up existing targets first) | `--dry-run`: No / Apply: Yes |
| `agent-plugin-inventory card [--svg] [--out <file>]` | Generates an anonymous shareable audit card (zero paths, zero usernames, zero secrets) | SVG only with `--svg` |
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
