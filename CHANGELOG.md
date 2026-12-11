# Changelog

All notable changes to `agent-plugin-inventory` will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.0] - 2026-12-11

### Added
- 独立扫描器支持 5 个 AI 编程 Agent（Claude Code、Codex CLI、DeepSeek Harness / DSH、Google Antigravity、Cursor）及共享池 `~/.agents/skills`
- 跨平台（macOS / Windows / Linux）只读路径探测，未安装如实提示「未安装 / 未找到」
- 物理路径（`realpath`）软链接/Junction 去重：自动区分“已共享（已统一）”与独立副本重复
- MCP Server 配置冲突检测（覆盖 `transport`/`command`/`args`/`url`/`env`/`headers`）与全链路敏感字段脱敏（`***REDACTED***`）
- 健康检查：JSON/TOML/YAML 损坏识别、路径/软链失效、纯静态本地 MCP 启动检查、DSH 多 Profile 版本漂移、90 天长期未用识别（自动保护系统内置项）
- 安全一键统一与回滚：`scan`、`report`、`unify --dry-run`（严格零落盘）、`unify --apply`（强确认 + 备份校验 + TOML 注释与密钥保留 + `history.jsonl` 审计日志）、`restore <时间戳>`
- 零真实环境依赖的单元测试套件（8 项测试，基于临时目录假数据）
