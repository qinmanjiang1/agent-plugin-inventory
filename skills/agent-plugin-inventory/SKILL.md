---
name: agent-plugin-inventory
version: 0.4.0
description: Audit, visualize, sync, deduplicate, and safely unify plugins, skills, and MCP servers across 9 AI coding agents (Claude Code, Codex CLI, Cursor, Windsurf, Gemini CLI, OpenCode, Cline/Roo Code, DeepSeek Harness / DSH, Google Antigravity). Use when the user asks to inventory AI agent plugins/skills/MCPs, sync a skill across agents, find duplicates or MCP conflicts, check broken configs, open the visual dashboard, or generate an HTML/Markdown/SVG audit report.
---

# Agent Plugin Inventory Skill

Use this skill whenever the user wants to understand, audit, visualize, or safely unify their AI coding agent plugins, skills, commands, rules, and MCP servers across all 9 supported harnesses (**Claude Code**, **Codex CLI**, **Cursor**, **Windsurf**, **Gemini CLI**, **OpenCode**, **Cline / Roo Code**, **DeepSeek Harness / DSH**, **Google Antigravity**) plus `~/.agents/skills`.

## Safety Discipline (Mandatory)
1. **Always start read-only** (`inventory_scan`, `scan`, `report`, `report --html`, `unify --dry-run`, or `ui`).
2. **Never auto-run `unify --apply --yes` or `sync --apply`** without first showing the user the dry-run file list and getting explicit confirmation.
3. **Never inspect or expose `.env`, `.ssh`, `.git`, or raw API keys/tokens**—the tool redacts sensitive fields as `***REDACTED***`.

## Native DeepSeek Harness (DSH) Tools
When installed as a DSH plugin (`dsh plugin add agent-plugin-inventory`), prefer calling the built-in read-only tools directly:
- `inventory_scan` — full redacted inventory across all 9 AI coding agents + `~/.agents/skills`.
- `inventory_duplicates_and_conflicts` — symlink-aware duplicate skills/plugins and secret-redacted MCP config conflicts.
- `inventory_health_check` — broken JSON/TOML/YAML configs, invalid paths, unlaunchable MCPs, DSH multi-profile drift, and 90-day stale items.
- `inventory_preview_unify` — zero-disk-write dry-run unification plan and redacted diffs (`link` or `delete` mode).
- `inventory_sync_preview` — zero-disk-write preview for syncing a skill to target agents via symlinks/junctions.
- `inventory_audit_card` — anonymous, zero-path, zero-secret shareable text audit card.
- `inventory_dashboard` — start, check status, or stop the loopback-only (`127.0.0.1`) visual web dashboard.

## Quick Commands

If `agent-plugin-inventory` is globally linked (`npm link`), call it directly; otherwise run `node <repo>/dist/cli.js <cmd>`.

### 1. Open the Visual Dashboard (Best for Interactive Exploration)
```bash
agent-plugin-inventory ui
```
Opens a loopback-only (`127.0.0.1`) visual web dashboard where the user can filter by agent/type/status, inspect side-by-side duplicate comparisons and colorized redacted MCP diffs, run checked unification actions with `YES` confirmation, or restore past backups from the Backup Time Machine.

### 2. Generate a Standalone Offline Interactive HTML Report
```bash
agent-plugin-inventory report --html
# Writes ./agent-plugin-report.html (zero external dependencies, double-click to open)
```

### 3. Terminal Read-Only Inventory & Markdown Report
```bash
agent-plugin-inventory scan
agent-plugin-inventory report --out ./agent-plugin-report.md
```

### 4. Preview & Apply Unification (Backup-First)
```bash
# Strictly zero disk writes:
agent-plugin-inventory unify --dry-run

# Interactive confirmation required; backs up to ~/.agent-plugin-inventory/backups/<timestamp>/ first:
agent-plugin-inventory unify --apply

# Instant rollback if needed:
agent-plugin-inventory restore <timestamp> --dry-run
agent-plugin-inventory restore <timestamp>
```

## Read-Only MCP Mode
Any MCP-capable harness can register `agent-plugin-inventory mcp` (stdio JSON-RPC 2.0) to query `scan_inventory`, `get_duplicates_and_conflicts`, `get_health_issues`, and `preview_unify_plan` directly in conversation.
