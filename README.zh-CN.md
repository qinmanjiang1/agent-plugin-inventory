# Agent 插件全家桶盘点器 (`agent-plugin-inventory`)

[English](./README.md) | **简体中文**

[![CI](https://github.com/qinmanjiang1/agent-plugin-inventory/actions/workflows/ci.yml/badge.svg)](https://github.com/qinmanjiang1/agent-plugin-inventory/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/agent-plugin-inventory.svg)](https://www.npmjs.com/package/agent-plugin-inventory)
[![npm downloads](https://img.shields.io/npm/dm/agent-plugin-inventory.svg)](https://www.npmjs.com/package/agent-plugin-inventory)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](./LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D20-339933.svg)](https://nodejs.org/)

> **v0.4.0** · 原生 DeepSeek Harness (DSH) 插件 + 本地 Web 可视化看板 + 跨 Agent 一键同步 Skill + 离线交互 HTML + 通用 Skill + 只读 MCP Server · 支持 **9 大主流 AI 编程 Agent** + `~/.agents/skills`

<p align="center">
  <img src="./docs/images/dashboard-unify-zh.png" alt="Agent 插件全家桶可视化看板（中文界面与脱敏 Diff 预览）" width="100%" />
</p>

<details>
<summary><b>查看更多界面截图：浅色全景总览、暗色 MCP 冲突对比与匿名晒图体检卡</b></summary>
<br />
<p align="center">
  <img src="./docs/images/dashboard-overview-light.png" alt="可视化全景盘点总览（浅色模式）" width="100%" />
</p>
<p align="center">
  <img src="./docs/images/dashboard-conflicts-dark.png" alt="重复 Skill 对比与 MCP 红绿 Diff（暗色模式）" width="100%" />
</p>
<p align="center">
  <img src="./docs/images/demo-audit-card.svg" alt="匿名可分享体检摘要卡 SVG" width="760" />
</p>
</details>

扫描并统一你电脑上所有 AI 编程 Agent（**Claude Code / Codex CLI / Cursor / Windsurf / Gemini CLI / OpenCode / Cline & Roo Code / DeepSeek Harness (DSH) / Google Antigravity**）及共享池 `~/.agents/skills`，一眼看清装了哪些 **插件 / Skill / MCP / 命令 / 规则**，支持**跨 Agent 一键同步 Skill**，自动揪出**重复副本、MCP 配置冲突、坏掉的配置、路径失效与 90 天僵尸项**，并提供**带完整备份与一键恢复**的安全统一方案。

> **设计原则**：只做盘点和整合，不做通用磁盘清理；绝不删代码、绝不碰 `.env` / `.ssh` / `.git` / 私钥或用户项目源码。

---

## 为什么做这个工具？

同时用 2～5 个 AI 编程 Agent 时，很快就会遇到这些真实痛点：
- 同一个 Skill 在 Claude Code、Codex、DSH、Antigravity 里各拷了一份，改了一个忘了同步另外三个；
- 同一个 MCP Server 在不同工具里 `args` / 环境变量写法漂移，其中一个悄悄起不来；
- 手改 `mcp_config.json` 或 `config.toml` 少了个逗号，找半天不知道坏在哪；
- 想清理又不敢随便删，怕删完另一个 Agent 挂掉、或者把原配置文件里的 API Key 和注释搞丢。

`agent-plugin-inventory` 专门把这件事做成**先体检、再干跑预览、再备份执行、随时一键回滚**的工程化流程。

---

## 核心功能：它具体能帮你做什么？

一句话说，它是你电脑里所有 AI 编程助手的 **“插件大管家 + 体检仪”**：

1. **一键全盘摸底（`scan` / `report`）**  
   几秒钟扫完本机 5 个主流 AI 编程工具和共享目录 `~/.agents/skills`，把装了哪些 **插件 / Skill / MCP Server / 命令**、各自版本、来源、安装路径和最后修改时间列成一张清楚的总表，也能一键导出成可分享的脱敏 Markdown 报告。
2. **专抓“装重了”和“配置打架”**  
   - **智能去重**：同一份 Skill 在多个工具里各有独立副本时自动拎出来，并按“健康 > 新版本 > 共享池 > 最近修改”推荐留哪一份；如果本来就通过软链接/快捷方式共享同一份目录，会自动标为**已共享**，绝不误报。
   - **MCP 冲突检测**：自动发现同名 MCP 在不同工具里的命令、参数、URL、环境变量或请求头不一致；所有密钥类字段（API Key / Token / Secret）仅做内存哈希比对并全程打码为 `***REDACTED***`。
3. **配置健康体检**  
   一口气查出 5 类隐患：**JSON/TOML/YAML 语法坏掉**（且扫描绝不崩溃）、**路径或软链失效**、**MCP 命令或本地脚本找不到（无法启动）**、**同工具多 Profile 版本不一致**、以及 **90 天未修改且未引用的吃灰项**（自动跳过系统内置项）。
4. **跨 Agent 一键同步 Skill + 匿名体检晒图卡（`sync` / `card`）**  
   - **一键同步**：把在 Claude Code 里装好的好用 Skill，通过软链接/Junction 一键同步给 Codex、Cursor、Windsurf、Antigravity 等其他 Agent（已有同名目录会先完整备份，随时可回滚）；
   - **匿名晒图卡**：一键导出不含任何本地路径、用户名和密钥的精致 SVG/文本体检卡，直接发 X / 即刻 / V2EX / GitHub 分享。
5. **安全“合二为一”+ 后悔一键撤回（`unify` / `restore`）**  
   - `unify --dry-run` 严格零落盘，先打印拟改动文件清单和脱敏行级 Diff；
   - `unify --apply` 必须人工输入 `yes` 确认，**先完整备份并校验成功再动手**：重复 Skill 默认保留主副本并把其他位置换成软链接（Windows 为目录 Junction，无需管理员权限），冲突 MCP 自动对齐并保留原注释与原密钥，全程记入操作日志 `history.jsonl`；
   - 改完不满意？一条 `restore <时间戳>` 命令**原样恢复如初**。

---

## 10 秒快速上手

环境要求：**Node.js >= 20**

### 方式一：一行 `npx` 免安装直开（推荐）
```bash
# 直接在浏览器打开本机可视化看板（仅监听 127.0.0.1，默认只读）
npx agent-plugin-inventory ui

# 或命令行体检 / 导出离线交互 HTML / 生成匿名晒图 SVG 卡片
npx agent-plugin-inventory scan
npx agent-plugin-inventory report --html
npx agent-plugin-inventory card --svg
```

### 方式二：全局安装
```bash
npm install -g agent-plugin-inventory
agent-plugin-inventory ui
```

### 方式三：从源码运行
```bash
git clone https://github.com/qinmanjiang1/agent-plugin-inventory.git
cd agent-plugin-inventory
npm install && npm run build
node dist/cli.js ui
```

想要在任意目录直接输入 `agent-plugin-inventory`，运行一次全局链接即可：

```bash
npm link
agent-plugin-inventory scan
```

> 详细图文实战步骤、自定义编辑方案与 FAQ 请看：**[保姆级实战教程 (docs/TUTORIAL.md)](./docs/TUTORIAL.md)**

---

## 真实终端效果一览

```text
====================================================================
  Agent 插件全家桶盘点报告 (agent-plugin-inventory)
====================================================================
扫描时间: 2026-12-11T11:09:36.432Z | 平台: win32
已检测 Agent: 3/5 | 条目总数: 92 | 已共享: 3 | 重复项: 0 | MCP 冲突: 0 | 健康问题: 5

【1. Agent 探测状态（按 Agent 分组）】
  - Claude Code [claude-code]: 未安装 / 未找到
  - Codex CLI [codex]: 已安装 (1 项)
  - DeepSeek Harness (DSH) [dsh]: 已安装 (39 项)
  - Google Antigravity [antigravity]: 已安装 (16 项)
  - Cursor [cursor]: 未安装 / 未找到
  - 共享 Skill 池 (~/.agents) [shared]: 已安装 (36 项)

【2. 已通过软链接统一共享 (3 项，不计入重复)】
  - [skill] orca-cli -> Agent: antigravity, shared | 实体路径: ~/.agents/skills/orca-cli

【5. 健康检查 (5 项)】
  - [警告] (dsh) dsh-browser-cdp: 同 Agent 多 Profile 版本不一致 (acp=1.27.4, desktop=1.28.0)
  - [警告] (shared) motion-web: 长期未用：已 90 天未修改且未被显式引用/启用
```

---

## 支持的 Agent 与探测路径

探测原则：**只读真实存在的路径，绝不编造路径**；未检测到时如实标「未安装 / 未找到」。

| Agent | 独立扫描器 | 跨平台探测路径 | 盘点内容 | 当前验证状态 |
| :--- | :--- | :--- | :--- | :--- |
| **Claude Code** | `src/scanners/claude-code.ts` | `~/.claude.json`、`~/.claude/{settings.json,plugins/,skills/,commands/}`（`--project` 加扫 `.mcp.json`、`.claude/`） | 插件、内嵌 MCP、Skill、命令、用户 MCP | 标准路径 + 单元测试 |
| **Codex CLI** | `src/scanners/codex.ts` | `~/.codex/{config.toml,plugins/,skills/}`（`--project` 加扫 `.codex/`） | 插件、Skill（区分 `.system` 内置）、MCP | Windows 真机实测 + 单测 |
| **DeepSeek Harness (DSH)** | `src/scanners/dsh.ts` | `~/.dsh/{skills/,plugins/,profiles/*/{package.json,cordis.yml,cordis.patch.yml},storages/mcp_connector.json}` | 多 Profile 聚合插件、Profile 版本漂移、Skill、MCP | Windows 真机实测 + 单测 |
| **Google Antigravity** | `src/scanners/antigravity.ts` | `~/.gemini/config/{mcp_config.json,plugins/,skills/}`、兼容 `~/.gemini/antigravity/mcp_config.json` | 插件、内嵌 MCP、内嵌 Skill 统计、独立 Skill、MCP | Windows 真机实测 + 单测 |
| **Cursor** | `src/scanners/cursor.ts` | `~/.cursor/{mcp.json,skills/,rules/,extensions/}` 及平台 `Cursor/User` 目录 | 扩展、Skill、规则、MCP | 标准路径 + 单元测试 |
| **Windsurf** | `src/scanners/windsurf.ts` | `~/.codeium/windsurf/{mcp_config.json,skills/,memories/}`（`--project` 加扫 `.windsurf/`） | Skill、规则、工作流、MCP | 标准路径 + 单元测试 |
| **Gemini CLI** | `src/scanners/gemini-cli.ts` | `~/.gemini/{settings.json,extensions/,skills/}`（与 Antigravity `~/.gemini/config/` 隔离不重算） | 扩展、内嵌 MCP、Skill、MCP | 标准路径 + 单元测试 |
| **OpenCode** | `src/scanners/opencode.ts` | `~/.config/opencode/{opencode.json,opencode.jsonc,skills/,plugins/,commands/}` | JSONC MCP、插件、Skill、命令 | 标准路径 + 单元测试 |
| **Cline / Roo Code** | `src/scanners/cline.ts` | VS Code `globalStorage/{saoudrizwan.claude-dev,rooveterinaryinc.roo-cline}/settings/`、`~/.cline/skills/`、`~/.roo/skills/` | MCP、Skill、`.clinerules` / `.roo/rules` | 标准路径 + 单元测试 |
| **共享 Skill 池** | `src/scanners/shared-agents.ts` | `~/.agents/skills/`、`~/.agents/.skill-lock.json` | 跨 Agent 共享源（按 `realpath` 识别软链/Junction） | Windows 真机实测 + 单测 |

---

## 适配不同的 Harness / Agent（一装多用）

除了命令行和浏览器可视化看板，本项目内置了**三套原生适配方式**，可直接装入 DeepSeek Harness (DSH) 或其他主流 AI 编程工具：

### 方式一：原生 DeepSeek Harness (DSH) 插件（DSH 用户推荐）
仓库已声明标准 `dsh.bundle` 与 `cordis.patch.yml`，安装即自动注册 `agent-plugin-inventory` 技能与 **7 个原生工具**（`inventory_scan`、`inventory_duplicates_and_conflicts`、`inventory_health_check`、`inventory_preview_unify`、`inventory_sync_preview`、`inventory_audit_card`、`inventory_dashboard`）：
```bash
# 安装到指定 DSH Profile（如 web / desktop / acp）
dsh plugin --profile web add agent-plugin-inventory
# 或直接使用 GitHub Release 预构建包安装
dsh plugin --profile web add -w "https://github.com/qinmanjiang1/agent-plugin-inventory/releases/download/v0.4.0/agent-plugin-inventory-0.4.0.tgz"
```

### 方式二：装成通用 Agent Skill（`SKILL.md`）
将 [`skills/agent-plugin-inventory`](./skills/agent-plugin-inventory/SKILL.md) 复制或软链到共享池或对应 Agent 的 skills 目录：
```bash
# 放进公共池（Antigravity / 多 Agent 共享）
cp -r skills/agent-plugin-inventory ~/.agents/skills/

# 或按需放进各 Agent 目录：~/.claude/skills/ | ~/.codex/skills/ | ~/.cursor/skills/ | ~/.dsh/skills/
```
之后在任意 Agent 对话框里说“帮我盘点本机所有 AI 插件并打开可视化看板”即可直接调用。

### 方式三：接入只读 MCP Server（`agent-plugin-inventory mcp`）
内置 4 个 100% 只读且全脱敏的工具（`scan_inventory`、`get_duplicates_and_conflicts`、`get_health_issues`、`preview_unify_plan`）：

- **Claude Code（`~/.claude.json`）、Cursor（`~/.cursor/mcp.json`）、Windsurf（`~/.codeium/windsurf/mcp_config.json`）、Antigravity（`~/.gemini/config/mcp_config.json`）**：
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
- **Codex CLI（`~/.codex/config.toml`）**：
  ```toml
  [mcp_servers.agent-plugin-inventory]
  command = "npx"
  args = ["-y", "agent-plugin-inventory", "mcp"]
  ```

---

## 完整命令速查

| 命令 | 说明 | 是否修改磁盘 |
| :--- | :--- | :--- |
| `agent-plugin-inventory ui [--port 4318] [--no-open]` | 启动本机可视化 Web 看板（仅监听 `127.0.0.1`，写操作需 CSRF + 输入 `YES` 确认，带备份时光机） | 仅在二次确认后 |
| `agent-plugin-inventory scan [--project <dir>] [--include-builtin] [--json]` | 只读扫描并输出总表、重复清单、MCP 冲突与健康检查 | 否（只读） |
| `agent-plugin-inventory report [--html] [--out <file>] [--project <dir>]` | 生成完整脱敏报告（默认 Markdown；加 `--html` 生成单文件离线交互网页） | 仅写报告文件 |
| `agent-plugin-inventory mcp [--project <dir>]` | 启动只读 stdio MCP Server，供各大 Harness 在对话中直接查询 | 否（只读） |
| `agent-plugin-inventory unify --dry-run [--save-plan <dir>] [--mode link\|delete]` | 预览统一方案与脱敏行级 Diff；加 `--save-plan` 才导出 JSON+MD 方案 | 否（默认严格零落盘） |
| `agent-plugin-inventory unify --apply [--plan <file>] [--mode link\|delete]` | 交互输入 `yes` 确认后：先备份校验 → 执行软链/去重/无损更新 MCP → 记审计日志 | 是（需人工确认） |
| `agent-plugin-inventory sync <skill> --to <a,b> [--dry-run \| --apply]` | 跨 Agent 一键软链同步 Skill（已有同名目录先备份） | `--dry-run` 否 / 确认后是 |
| `agent-plugin-inventory card [--svg] [--out <file>]` | 生成不含路径/用户名/密钥的匿名体检摘要卡（支持 SVG 晒图） | 仅 `--svg` 写卡片 |
| `agent-plugin-inventory restore <时间戳> [--dry-run]` | 从指定备份批次一键原样还原目录、软链与配置文件 | `--dry-run` 否 / 确认后是 |

---

## 备份位置、审计日志与一键恢复

- **自动备份目录**：
  - macOS / Linux：`~/.agent-plugin-inventory/backups/<YYYYMMDD-HHmmss>/`
  - Windows：`%USERPROFILE%\.agent-plugin-inventory\backups\<YYYYMMDD-HHmmss>\`
  - 每次执行前完整复制原文件/目录并生成 `manifest.json`，**备份完整性校验通过后才允许修改或删除**。
- **操作审计日志**：`~/.agent-plugin-inventory/history.jsonl`（每条记录时间、动作、路径、结果与备份目录）。
- **一键恢复**：
  ```bash
  # 先干跑确认恢复清单
  agent-plugin-inventory restore 20261211-193000 --dry-run
  # 确认无损还原
  agent-plugin-inventory restore 20261211-193000
  ```
- **手动恢复**：打开对应备份目录下的 `manifest.json`，将 `backupPath` 复制回 `originalPath` 即可。

---

## 安全红线与脱敏机制

1. **默认只读**：`scan` 与 `unify --dry-run` 严格零落盘；非交互终端默认拒绝 `--apply`。
2. **敏感路径硬拦截**：内置 `isForbiddenPath` / `assertSafePath` 守卫，严禁触碰 `.env*`、`.ssh`、`.git`、`.gnupg`、`.aws`、`.kube`、`*.pem`、`*.key`、`credentials.*`。
3. **密钥零泄露**：MCP 的 `env` / `headers` 中所有敏感键仅在内存中做 SHA-256 哈希比对，所有输出、报告、方案 JSON、Diff 和日志一律打码为 `***REDACTED***`；回写配置时保留目标文件原有密钥，缺失的敏感键仅提醒用户手动补填。
4. **保注释防损写回**：Codex `config.toml` 采用最小区间替换 + `smol-toml` 二次语法校验；DSH 非标准嵌套结构 `mcp_connector.json` 与跨 Agent 异构插件默认仅输出人工建议，绝不盲目覆盖。

---

## 运行单元测试与参与贡献

单元测试完全基于系统临时目录构造假数据，不触碰真实配置：

```bash
npm run typecheck
npm test
```

- 实战教程：[docs/TUTORIAL.md](./docs/TUTORIAL.md)
- 贡献与新增 Agent 指南：[CONTRIBUTING.md](./CONTRIBUTING.md)
- 更新日志：[CHANGELOG.md](./CHANGELOG.md)
- 开源协议：[MIT License](./LICENSE)
