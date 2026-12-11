# Agent 插件全家桶盘点器 (`agent-plugin-inventory`)

> **版本状态：`v0.1.0 Public Beta`（Node.js CLI 工具，需 Node.js >= 20）**
> - 已在 Windows 真机实测验证：**Codex CLI**、**DeepSeek Harness (DSH)**、**Google Antigravity** 及共享池 `~/.agents/skills`。
> - 已通过跨平台标准路径实现与 Mock 单元测试验证：**Claude Code**、**Cursor**（如在 macOS / Linux 或新版客户端遇到路径差异，欢迎提 Issue 反馈）。
> - 默认只读；执行 `unify --apply` 前请务必先核对 `unify --dry-run` 输出。

扫描本机所有 AI 编程 Agent 的插件、Skill、MCP Server 与命令配置，识别跨 Agent 重复副本、MCP 配置冲突与健康问题，并给出带安全备份和一键恢复的统一方案。

> 只做盘点和整合，不做通用磁盘清理，绝不删代码、绝不碰用户项目源码或密钥文件。

---

## 支持的 Agent（第一版）

探测原则：**只读真实存在的路径，绝不编造路径**；未检测到时如实输出「未安装 / 未找到」。

| Agent | 扫描器文件 | 跨平台默认探测路径 | 盘点内容 |
| :--- | :--- | :--- | :--- |
| **Claude Code** | `src/scanners/claude-code.ts` | `~/.claude.json`、`~/.claude/{settings.json,plugins/,skills/,commands/}`（`--project` 加扫 `.mcp.json`、`.claude/`） | 插件（含插件内嵌 `.mcp.json`）、Skill、命令、MCP Server |
| **Codex CLI** | `src/scanners/codex.ts` | `~/.codex/{config.toml,plugins/,skills/}`（`--project` 加扫 `.codex/`） | 插件（含市场缓存与内置区分）、Skill（区分 `.system`）、MCP Server |
| **DeepSeek Harness (DSH)** | `src/scanners/dsh.ts` | `~/.dsh/{skills/,plugins/,profiles/*/{package.json,cordis.yml,cordis.patch.yml},storages/mcp_connector.json}` | 多 Profile 聚合插件（不重复计数，检测 Profile 版本漂移）、Skill、MCP |
| **Google Antigravity** | `src/scanners/antigravity.ts` | `~/.gemini/config/{mcp_config.json,plugins/,skills/}`、兼容 `~/.gemini/antigravity/mcp_config.json`（`--project` 加扫 `.agent/skills`） | 插件（含 `plugin.json`、内嵌 MCP 与内嵌 Skill 统计）、Skill、MCP Server |
| **Cursor** | `src/scanners/cursor.ts` | `~/.cursor/{mcp.json,skills/,rules/,extensions/}` 及平台 `Cursor/User`（Windows `%APPDATA%\Cursor\User` / macOS `~/Library/Application Support/Cursor/User` / Linux `~/.config/Cursor/User`） | 扩展插件、Skill、规则、MCP Server |
| **共享 Skill 池** | `src/scanners/shared-agents.ts` | `~/.agents/skills/`、`~/.agents/.skill-lock.json` | 跨 Agent 共享 Skill 源（按 `realpath` 识别软链接/Junction，已统一共享不误报重复） |

---

## 安装

环境要求：**Node.js >= 20**。

```bash
cd agent-plugin-inventory
npm install
npm run build
```

可选：注册全局命令 `agent-plugin-inventory`（之后在任意目录均可直接调用）：

```bash
npm link
```

不全局 link 时，也可直接用 `node dist/cli.js <command>` 运行。

---

## 使用方式

### 1. 只读扫描盘点 (`scan`)

```bash
agent-plugin-inventory scan
```

常用参数：
- `--project <dir>`：叠加扫描指定项目目录中的项目级配置（默认仅扫用户全局路径）
- `--include-builtin`：把 Agent 系统内置项（如 Codex `.system`、`openai-bundled`）纳入输出
- `--json`：输出脱敏后的 JSON 结果

### 2. 生成 Markdown 盘点报告 (`report`)

```bash
agent-plugin-inventory report
# 默认生成当前目录下的 ./agent-plugin-report.md

agent-plugin-inventory report --out ./my-report.md
```

报告包含：Agent 探测状态、按 Agent 分组总表、按名称汇总表、软链已共享清单、重复清单、MCP 冲突与脱敏统一建议、健康检查清单与统一方案预览。

### 3. 预览一键统一方案 (`unify --dry-run`)

```bash
agent-plugin-inventory unify --dry-run
```

- **严格零落盘**：不修改、不删除、不创建任何文件（连 `history.jsonl` 和备份目录都不创建）。
- 重复 **Skill** 默认策略为 `link`（保留健康/版本更高/共享池优先的主副本，将其他重复目录替换为软链接；Windows 下使用目录 Junction 无需管理员权限）。如需改为移除多余副本，可传 `--mode delete`。
- 跨 Agent **异构插件**（如 DSH 与 Antigravity 同名插件）不强制合并目录，仅输出人工审查建议。
- 如需把方案保存为 JSON + Markdown 供手工核对或调整（例如修改某条动作的 `"enabled": false`），显式加 `--save-plan <dir>`：

```bash
agent-plugin-inventory unify --dry-run --save-plan ./plan-output
# 生成 ./plan-output/unify-plan.json 与 ./plan-output/unify-plan.md
```

### 4. 用户确认后执行统一 (`unify --apply`)

```bash
# 方式 A：实时扫描 -> 展示完整文件清单与脱敏 Diff -> 输入 yes 确认执行
agent-plugin-inventory unify --apply

# 方式 B：基于已核对/手动编辑过的 unify-plan.json 执行
agent-plugin-inventory unify --apply --plan ./plan-output/unify-plan.json
```

> 非交互终端默认拒绝执行，绝不静默改写配置。

---

## 备份位置、审计日志与一键恢复

### 删改前备份在哪？

每次执行 `unify --apply` 时，工具会先将每个待改动/删除的文件或目录**原样完整备份**到：

- **macOS / Linux**：`~/.agent-plugin-inventory/backups/<YYYYMMDD-HHmmss>/`
- **Windows**：`%USERPROFILE%\.agent-plugin-inventory\backups\<YYYYMMDD-HHmmss>\`

备份目录下同时生成 `manifest.json`，记录每一项的原路径、备份路径、条目类型（file / directory / symlink）与操作类型。**只有备份完整性校验通过后，才允许执行删除、建软链或改写配置**。

### 操作日志在哪？

每次执行修改或恢复都会追加记录到：

- `~/.agent-plugin-inventory/history.jsonl`（JSON Lines 格式，含 `timestamp`、`action`、`path`、`result`、`detail`、`backupDir`）。

### 怎么恢复？

#### 方式一：使用内置一键恢复命令（推荐）

先查看有哪些备份批次（目录名即时间戳）：

```bash
# macOS / Linux
ls ~/.agent-plugin-inventory/backups/

# Windows (PowerShell)
Get-ChildItem "$env:USERPROFILE\.agent-plugin-inventory\backups"
```

预览还原清单（不改磁盘）：

```bash
agent-plugin-inventory restore 20261211-193000 --dry-run
```

确认后执行一键还原：

```bash
agent-plugin-inventory restore 20261211-193000
```

还原后，被替换成软链接的目录会恢复为原独立目录，被更新的 JSON / TOML 配置文件会恢复为修改前的原始文件（包含原有注释与密钥）。

#### 方式二：手动恢复

打开 `~/.agent-plugin-inventory/backups/<时间戳>/manifest.json`，按其中每条记录的 `backupPath` 复制覆盖回 `originalPath` 即可。

---

## 安全红线与脱敏机制

1. **默认只读**：`scan`、`report`、`unify --dry-run` 不修改任何 Agent 配置。
2. **敏感路径硬拦截**：内置 `isForbiddenPath` / `assertSafePath` 护栏，拒绝读取或操作 `.env*`、`.ssh`、`.git`、`.gnupg`、`.aws`、`.kube`、`*.pem`、`*.key`、`credentials.*` 等路径。
3. **密钥零泄露**：MCP 的 `env` / `headers` 中匹配 `KEY` / `TOKEN` / `SECRET` / `PASSWORD` / `AUTH` / `CREDENTIAL` 等敏感字段时，冲突检测仅做内存 SHA-256 哈希比对；所有终端输出、Markdown 报告、JSON 方案、Diff 预览与 `history.jsonl` 一律打码为 `***REDACTED***`。
4. **回写保密钥与注释**：统一 MCP 配置时，保留目标文件原有敏感键值，缺失的敏感键仅提示用户人工补填；对 Codex `config.toml` 采用最小区间替换并用 `smol-toml` 二次语法校验，保留原文件注释与其他配置。

---

## 单元测试与扩展新 Agent

运行全部单元测试（基于系统临时目录构造假数据，不触碰用户真实配置）：

```bash
npm test
```

测试覆盖：
- `src/test/duplicates.test.ts`：多 Agent 准确计数、重复 Skill 检测与版本优选、软链接共享不误报重复、DSH 多 Profile 聚合与版本漂移、异构插件保守处理
- `src/test/conflicts-and-health.test.ts`：MCP 冲突检测与全链路密钥脱敏、损坏 JSON/TOML 不崩溃、路径失效、静态命令无法启动、90 天长期未用与系统内置保护
- `src/test/unify-and-restore.test.ts`：`unify --dry-run` 严格零落盘、`unify --apply` 备份与 TOML 注释/密钥保留、一键 `restore` 完整回滚、安全红线路径拦截

新增其他 Agent 支持时，只需在 `src/scanners/` 下新建 `<agent>.ts` 并注册到 `src/scanners/index.ts` 与 `src/types.ts` 的 `AgentId` 即可。
