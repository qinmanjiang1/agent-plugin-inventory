# 贡献指南 (Contributing Guide)

欢迎通过 Issue 或 Pull Request 一起完善 `agent-plugin-inventory`，尤其欢迎补充 **macOS / Linux 实机路径验证** 或 **接入新的 AI 编程 Agent**。

## 本地开发

```bash
npm install
npm run typecheck
npm test
```

## 如何新增一个 Agent 扫描器

本项目采用模块化扫描器架构，每个 Agent 独立一个文件：

1. 在 `src/types.ts` 的 `AgentId` 联合类型中加入新 Agent 标识（例如 `'windsurf'`）。
2. 在 `src/utils/fs-helpers.ts` 的 `AgentPathOverrides` 和 `resolveEnvPaths` 中补充新 Agent 的跨平台默认路径与可注入覆盖项。
3. 在 `src/scanners/` 下新建 `<agent>.ts`，实现 `scan<Agent>(envPaths, projectDir?) => AgentScanResult`：
   - **严禁编造路径**：所有目录/文件必须先检查真实存在再读取；不存在时返回 `installed: false`。
   - **严禁崩溃**：统一使用 `safeReadJson` / `safeReadToml` / `safeReadYaml`，解析失败记入 `parseErrors`。
   - **严禁触碰敏感路径**：自动经过 `isForbiddenPath` 守卫（绝不碰 `.env`、`.ssh`、`.git`、私钥）。
4. 在 `src/scanners/index.ts` 中注册该扫描器。
5. 在 `src/test/` 下补充基于临时目录（`fs.mkdtempSync`）的假数据单元测试，不依赖真实本机环境。
6. 运行 `npm run typecheck && npm test` 全部通过后提交 PR。

## 提交规范
- 保持默认只读安全红线，任何写入路径必须支持 `--dry-run` 零落盘与备份回滚。
- 严禁在测试数据或日志中使用真实 API Key / Token。
