# Changelog

All notable changes to `agent-plugin-inventory` will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.4.0] - 2026-12-12

### Added
- **Native DeepSeek Harness (DSH) Plugin Support (`dsh.bundle` + `cordis.patch.yml`)**: Directly installable via `dsh plugin add` without native build scripts or conflicting peer dependencies
- **7 Native DSH Tools (`src/dsh-plugin.ts`)**: Registers `inventory_scan`, `inventory_duplicates_and_conflicts`, `inventory_health_check`, `inventory_preview_unify`, `inventory_sync_preview`, `inventory_audit_card`, and `inventory_dashboard` on DSH's `ctx.tools` registry with strict DSH JSON Schema compliance and automatic secret redaction
- **Auto-Registered Bundled DSH Skill**: Registers `skills/agent-plugin-inventory/SKILL.md` directly into DSH's `ctx.skills` registry on startup and disposes cleanly on unload
- **Storefront Screenshots Manifest (`screenshots.json`)**: Exposes the 3 PNG dashboard screenshots for `dsh-market` detail pages
- Added unit tests (`src/test/dsh-plugin.test.ts`) and verified live installation & execution on DSH `0.2.2-rc.5` (15/15 passing tests)

## [0.3.0] - 2026-12-11

### Added
- **Expanded from 5 to 9 AI Coding Agents**: Added independent scanners for **Windsurf** (`scanners/windsurf.ts`), **Gemini CLI** (`scanners/gemini-cli.ts`, isolated from Antigravity), **OpenCode** (`scanners/opencode.ts`, with JSONC comment support), and **Cline / Roo Code** (`scanners/cline.ts`)
- **Cross-Agent One-Click Skill Sync (`sync` CLI & Dashboard UI)**: Share any installed skill across other agents via symlinks / Windows junctions with automatic pre-change backup, audit logging, and rollback support
- **Anonymous Shareable Audit Card (`card` / `card --svg` & Dashboard button)**: Generates privacy-safe text or dark-themed SVG summary cards with zero local paths, usernames, or secrets
- **High-DPI Demo Screenshots in README**: Added Light Mode Overview, Dark Mode MCP Conflict Diff, Chinese Unify Studio, and Demo Audit Card visuals under `docs/images/`
- **npm Publish Readiness**: Configured `exports`, `publishConfig`, `files`, and verified clean 89 KB tarball via `npm pack --dry-run`
- Expanded test suite to 14 passing unit tests

## [0.2.0] - 2026-12-11

### Added
- **Visual Web Dashboard (`agent-plugin-inventory ui`)**: Loopback-only (`127.0.0.1`) interactive dashboard with Light/Dark themes, English/Chinese toggle, live search & agent/type/status filters, side-by-side duplicate comparison, colorized redacted MCP diffs, checked unification apply (protected by CSRF token + explicit `YES` confirmation), and a **Backup Time Machine** tab for one-click restore
- **Standalone Offline HTML Report (`agent-plugin-inventory report --html`)**: Zero-CDN single-file interactive HTML report (`agent-plugin-report.html`) with built-in XSS escaping and secret redaction
- **Read-Only MCP Server (`agent-plugin-inventory mcp`)**: Zero-dependency stdio JSON-RPC 2.0 MCP server exposing `scan_inventory`, `get_duplicates_and_conflicts`, `get_health_issues`, and `preview_unify_plan` for any MCP-capable harness
- **Universal Agent Skill (`skills/agent-plugin-inventory/SKILL.md`)**: Ready-to-install skill adapter compatible with Claude Code, Codex CLI, DSH, Google Antigravity, Cursor, and `~/.agents/skills`
- Unit tests covering offline HTML redaction/XSS safety, dashboard CSRF & `YES` confirmation enforcement, apply/restore API flow, and MCP JSON-RPC protocol (11/11 passing)

## [0.1.0] - 2026-12-11

### Added
- 独立扫描器支持 5 个 AI 编程 Agent（Claude Code、Codex CLI、DeepSeek Harness / DSH、Google Antigravity、Cursor）及共享池 `~/.agents/skills`
- 跨平台（macOS / Windows / Linux）只读路径探测，未安装如实提示「未安装 / 未找到」
- 物理路径（`realpath`）软链接/Junction 去重：自动区分“已共享（已统一）”与独立副本重复
- MCP Server 配置冲突检测（覆盖 `transport`/`command`/`args`/`url`/`env`/`headers`）与全链路敏感字段脱敏（`***REDACTED***`）
- 健康检查：JSON/TOML/YAML 损坏识别、路径/软链失效、纯静态本地 MCP 启动检查、DSH 多 Profile 版本漂移、90 天长期未用识别（自动保护系统内置项）
- 安全一键统一与回滚：`scan`、`report`、`unify --dry-run`（严格零落盘）、`unify --apply`（强确认 + 备份校验 + TOML 注释与密钥保留 + `history.jsonl` 审计日志）、`restore <时间戳>`
- 零真实环境依赖的单元测试套件（8 项测试，基于临时目录假数据）
