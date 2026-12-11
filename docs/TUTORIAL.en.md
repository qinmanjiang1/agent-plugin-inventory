# Step-by-Step Tutorial

**English** | [简体中文](./TUTORIAL.md)

This guide walks you through installing `agent-plugin-inventory`, running your first read-only audit, understanding duplicate/conflict findings, editing a unification plan, safely applying changes, and restoring from backup.

---

## Step 1: Install & Build

Verify you have **Node.js >= 20**:

```bash
node -v
```

Clone and build the CLI:

```bash
git clone https://github.com/qinmanjiang1/agent-plugin-inventory.git
cd agent-plugin-inventory
npm install
npm run build
```

Optional global command link:

```bash
npm link
agent-plugin-inventory --help
```

> If you skip `npm link`, replace `agent-plugin-inventory` with `node dist/cli.js` in the commands below.

---

## Step 2: Run Your First Read-Only Audit (`scan`)

```bash
agent-plugin-inventory scan
```

This command is **100% read-only**. It outputs 5 sections:
1. **Agent Detection Status & Grouped Inventory** (honestly marks missing agents as `Not installed / Not found`)
2. **Shared via Symlinks / Junctions** (already unified—not flagged as duplicates)
3. **Cross-Agent Duplicate List** (with recommended canonical copy and rationale)
4. **MCP Server Config Conflicts** (redacted diffs across `command`, `args`, `url`, `env`, `headers`)
5. **Health Checks** (broken configs, dead paths, unlaunchable MCPs, profile version drift, 90-day stale items)

### Useful Flags
- Include a specific repository's project-level configs (`.mcp.json`, `.claude/`, `.cursor/`, `.codex/`):
  ```bash
  agent-plugin-inventory scan --project /path/to/your-repo
  ```
- Include agent builtin plugins/skills (filtered out by default):
  ```bash
  agent-plugin-inventory scan --include-builtin
  ```
- Export redacted JSON for scripting:
  ```bash
  agent-plugin-inventory scan --json > inventory.json
  ```

---

## Step 3: Generate a Shareable Markdown Report (`report`)

```bash
agent-plugin-inventory report
# Writes ./agent-plugin-report.md (or use --out ./reports/audit.md)
```

All sensitive environment variables and auth headers are automatically masked as `***REDACTED***`.

---

## Step 4: Preview & Customize the Unification Plan (`unify --dry-run`)

```bash
agent-plugin-inventory unify --dry-run
```

Strict **zero-disk-write** mode—it prints the planned backup directory, file list, and redacted line-by-line diffs without creating or modifying a single file.

To review or edit the plan before applying, export it explicitly:

```bash
agent-plugin-inventory unify --dry-run --save-plan ./my-plan
# Creates ./my-plan/unify-plan.json and ./my-plan/unify-plan.md
```

In `./my-plan/unify-plan.json`, you can:
- Set `"enabled": false` on any action you want to skip.
- Change a duplicate skill action from `"kind": "link-skill"` to `"kind": "delete-duplicate"` if you prefer deletion over symlinking.

---

## Step 5: Apply with Backup & Confirmation (`unify --apply`)

```bash
# Apply live scan plan
agent-plugin-inventory unify --apply

# Or apply your customized plan file
agent-plugin-inventory unify --apply --plan ./my-plan/unify-plan.json
```

You will see the exact file list again and must type `yes` to proceed:
1. Every target file/directory is copied to `~/.agent-plugin-inventory/backups/<timestamp>/` and verified.
2. Duplicate skills are swapped to symlinks (or Windows directory Junctions—no Admin privileges required).
3. JSON and TOML MCP configs are updated cleanly while preserving comments and existing secrets.
4. Every operation is logged to `~/.agent-plugin-inventory/history.jsonl`.

---

## Step 6: Instant Rollback (`restore`)

```bash
# 1. List available backup timestamps
# macOS / Linux:
ls ~/.agent-plugin-inventory/backups/
# Windows PowerShell:
Get-ChildItem "$env:USERPROFILE\.agent-plugin-inventory\backups"

# 2. Preview restore without modifying files
agent-plugin-inventory restore 20261211-193000 --dry-run

# 3. Restore everything to its exact pre-unify state
agent-plugin-inventory restore 20261211-193000
```

---

## FAQ

**Does symlinking skills on Windows require Administrator privileges?**  
No. On Windows the tool uses directory Junctions (`fs.symlinkSync(..., 'junction')`), which work under normal user privileges.

**Will `unify --apply` overwrite or expose my API keys?**  
No. Sensitive keys are redacted everywhere as `***REDACTED***`. When updating a target config file, its existing sensitive values are preserved in place; if a sensitive key is missing on the target agent, the tool warns you to add it manually instead of passing secrets through plan files.

**Will updating Codex `config.toml` wipe my comments?**  
No. The writer performs minimal section replacement around `[mcp_servers.<name>]` and re-parses the entire output with `smol-toml` before writing. If validation fails, the write is aborted safely.
