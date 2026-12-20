@AGENTS.md

## Claude Code 专用

以上是两个代理共用的规则（正本是 `AGENTS.md`，只在那里改）。下面只写 Claude Code 才有的东西。

- **技能**：Claude Code 只从 `.claude/skills/` 读技能，那里是 `.agents/skills/` 的副本。改技能时改 `.agents/skills/`，再运行 `npm run sync:skills`。
- **钩子**：`.claude/settings.json` 调用 `node scripts/agent-guard.mjs claude <pre-tool|session-start>`；编辑 `prototype/` 前会弹出确认（`permissionDecision: ask`）。
- **会话**：在桌面应用里，`start` 技能用 `start_session` 在工作树目录里新开专属会话（`cwd` 填工作树目录，`use_worktree: false`）；`done` 技能用 `mcp__ccd_session_mgmt__list_sessions` 和 `archive_session` 归档专属会话后再删除工作树。具体步骤在技能的“Claude Code”小节。
- **审查**：`pr` 技能里用 `/code-review`；用户开启 Codex 跨模型审查时再运行 `/codex:review`，每条意见由 Claude 核实后处理（ADR 0004 第 1 条）。这只是用 Codex CLI 做审查，和 Codex 应用接手 Issue 是两回事。
- **提交尾注**：`Agent: claude`。
