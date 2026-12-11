# 保姆级实战教程 (Step-by-Step Tutorial)

[English](./TUTORIAL.en.md) | **简体中文**

本教程带你从零开始，用 5 分钟把电脑上所有 AI 编程 Agent 的插件、Skill、MCP 盘点清楚，并安全完成去重、冲突修复与一键回滚演练。

---

## 第 1 步：安装与验证环境

确保本机已安装 **Node.js >= 20**：

```bash
node -v
```

克隆仓库并编译：

```bash
git clone https://github.com/qinmanjiang1/agent-plugin-inventory.git
cd agent-plugin-inventory
npm install
npm run build
```

推荐注册为全局命令（可选）：

```bash
npm link
agent-plugin-inventory --help
```

> 不想全局安装时，把下文所有的 `agent-plugin-inventory` 替换成 `node dist/cli.js` 即可。

---

## 第 2 步：第一次只读体检 (`scan`)

直接运行：

```bash
agent-plugin-inventory scan
```

这条命令 **100% 只读**，不会改动任何文件。你会看到 5 个清晰分区：

```text
====================================================================
  Agent 插件全家桶盘点报告 (agent-plugin-inventory)
====================================================================
扫描时间: 2026-12-11T11:09:36.432Z | 平台: win32
已检测 Agent: 3/5 | 条目总数: 92 | 已共享: 3 | 重复项: 1 | MCP 冲突: 1 | 健康问题: 2

【1. Agent 探测状态（按 Agent 分组）】
  - Claude Code [claude-code]: 已安装 (5 项)
  - Codex CLI [codex]: 已安装 (4 项)
  - Cursor [cursor]: 未安装 / 未找到
...
【2. 已通过软链接统一共享 (3 项，不计入重复)】
  - [skill] orca-cli -> Agent: antigravity, shared | 实体路径: ~/.agents/skills/orca-cli

【3. 跨 Agent 重复清单 (1 项)】
  - [skill] code-audit
      * codex: v=2.1.0 | ~/.codex/skills/code-audit [建议保留]
      * claude-code: v=1.0.0 | ~/.claude/skills/code-audit [冗余副本]
      建议理由: 版本更高 (2.1.0)

【4. MCP Server 配置冲突 (1 项)】
  - MCP: github (涉及: claude-code, codex)
      推荐基准源: claude-code
      差异 [args]: claude-code=["-y","@modelcontextprotocol/server-github"] vs codex=["--legacy"]
      差异 [env]: 敏感键 GITHUB_TOKEN 在各 Agent 中值不一致（哈希比对不同，已脱敏）

【5. 健康检查 (2 项)】
  - [错误] (cursor) mcp.json: 坏掉：JSON 配置解析失败
  - [警告] (shared) old-skill: 长期未用：已 120 天未修改且未被显式引用/启用
```

### 进阶扫描参数
- **叠加扫描某个项目的本地配置**（如项目根目录下的 `.mcp.json`、`.claude/`、`.cursor/`）：
  ```bash
  agent-plugin-inventory scan --project /path/to/your-repo
  ```
- **查看系统内置插件与 Skill**（默认过滤，防止刷屏）：
  ```bash
  agent-plugin-inventory scan --include-builtin
  ```
- **导出脱敏 JSON 供其他脚本处理**：
  ```bash
  agent-plugin-inventory scan --json > inventory.json
  ```

---

## 第 3 步：生成可读 Markdown 盘点报告 (`report`)

如果你想存档、发给团队或慢慢查阅：

```bash
agent-plugin-inventory report
```

默认会在当前目录生成 `agent-plugin-report.md`（也可以用 `--out ./reports/2026-12.md` 指定路径）。报告内所有敏感密钥已自动打码为 `***REDACTED***`，可以放心分享。

---

## 第 4 步：预览统一方案，先看再动 (`unify --dry-run`)

```bash
agent-plugin-inventory unify --dry-run
```

这一步**严格零落盘**，只会在终端打印：
1. 预计备份目录路径（`~/.agent-plugin-inventory/backups/<时间戳>/`）
2. 每一个重复 Skill 的保留主副本与待替换为软链接（Windows 为 Junction）的目标路径
3. 每一个冲突 MCP 的**脱敏行级 Diff**（明确标出删了哪几行、加了哪几行）
4. 需要人工处理的提示（例如某 Agent 缺失了敏感 API Key，或跨 Agent 异构插件不自动合并）

### 想只执行其中一部分操作怎么办？

把方案保存成 JSON + Markdown 文件，手工编辑后再执行：

```bash
agent-plugin-inventory unify --dry-run --save-plan ./my-plan
```

打开 `./my-plan/unify-plan.json`：
- 不想执行某一条？把该条的 `"enabled": true` 改成 `"enabled": false`。
- 想把某条重复 Skill 从“替换为软链接”改为“直接删除副本”？把 `"kind": "link-skill"` 改成 `"kind": "delete-duplicate"`。

---

## 第 5 步：确认执行 (`unify --apply`)

确认预览无误后，执行：

```bash
# 直接执行当前实时方案
agent-plugin-inventory unify --apply

# 或执行你刚才编辑过的方案文件
agent-plugin-inventory unify --apply --plan ./my-plan/unify-plan.json
```

终端会再次打印完整清单，并要求你手动输入 `yes` 才会开始操作：
1. 先把所有将要修改/删除的文件或目录完整备份到 `~/.agent-plugin-inventory/backups/<时间戳>/` 并校验完整性；
2. 校验通过后才执行替换软链或回写 JSON/TOML（自动保留原注释和目标文件原有密钥）；
3. 每一步结果追加写入 `~/.agent-plugin-inventory/history.jsonl`；
4. 最后打印对应的**一键恢复命令**（记下这个时间戳即可）。

---

## 第 6 步：后悔了怎么一键恢复 (`restore`)

随时可以通过备份时间戳无损回滚：

```bash
# 1. 先查看历史备份时间戳
# macOS / Linux:
ls ~/.agent-plugin-inventory/backups/
# Windows PowerShell:
Get-ChildItem "$env:USERPROFILE\.agent-plugin-inventory\backups"

# 2. 先预览将恢复哪些文件（不改磁盘）
agent-plugin-inventory restore 20261211-193000 --dry-run

# 3. 确认一键还原
agent-plugin-inventory restore 20261211-193000
```

---

## 常见问题 FAQ

**Q1：Windows 上替换 Skill 为软链接需要管理员权限吗？**  
不需要。Windows 平台默认使用目录 **Junction**（`fs.symlinkSync(..., 'junction')`），普通用户权限即可直接创建，所有主流 Agent 均可透明读取。

**Q2：统一 MCP 配置时会不会把我的 API Key 覆盖或泄露？**  
不会。统一方案 JSON、终端输出、Markdown 报告、Diff 与操作日志全链路打码为 `***REDACTED***`；回写配置文件时会保留目标文件里原有的敏感键值。如果目标 Agent 原本就没有某个敏感键，工具会提示你手动补填，绝不通过方案文件中转明文密钥。

**Q3：为什么我的 `~/.gemini/config/skills/xxx` 没有被标成重复？**  
如果它本身是指向 `~/.agents/skills/xxx` 的软链接/Junction，工具通过 `realpath` 解析后会判定为“**已共享（已统一）**”，专门列在第 2 节而不会误报为重复副本。

**Q4：修改 Codex 的 `config.toml` 会把我写的注释弄丢吗？**  
不会。工具对 TOML 采用最小区间局部替换，只更新目标 `[mcp_servers.<name>]` 区块，完整保留文件里的注释与其他表配置，并在写入前用 `smol-toml` 重新做语法校验，校验不通过直接拒绝写入。
