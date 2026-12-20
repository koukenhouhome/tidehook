# ADR 0004：Claude Code 主导开发，Codex 应用可以轮流独立承担 Issue；AGENTS.md 是唯一的规则正本

- 状态：已接受
- 日期：2026-12-19
- 关联：建仓前起草，随初始化提交进入仓库；dotfiles#8（Codex 开关）

## 背景

- 用户以 Claude Code 为主力。Codex 不是常用的开发代理，订阅可能随时取消。
- 订阅期间，用户希望能直接在 Codex 应用里打开本仓库，按同一套流程（Issue → 工作树 → PR → 用户验收）完成开发。两个代理错开使用，不同时工作。
- Claude 是否调用 Codex（跨模型审查、委派实现），由 dotfiles 的开关 `.chezmoidata/codex.yaml` 决定（dotfiles#8，2026-12-19）。dotfiles 不维护 Codex 的全局规则，所以 Codex 只知道仓库里写了什么。
- albion-gather-lab 的 ADR 0007 做法相反：CLAUDE.md 是规则正本，AGENTS.md 只有一行指针，Codex 只当助手。这种结构下，技能和钩子对 Codex 都不存在，支撑不了 Codex 独立承担一个 Issue。
- 工具现状（2026-12-19 查官方文档和公开资料）：
  - Codex 读取 `AGENTS.md`；仓库级技能放在 `.agents/skills/`；项目钩子 `.codex/hooks.json` 只在项目被信任时生效。另有第三方报告：它的 PreToolUse 只拦截简单的 shell 命令。
  - Claude Code 读取 `CLAUDE.md`，只在没有 `CLAUDE.md` 时才回退读取 `AGENTS.md`；技能只从 `.claude/skills/` 读取。
- 本机实测（2026-12-19）：没有 Claude 会话的环境变量时，全局 Git 作者是用户的另一个 GitHub 账号，邮箱也不是 noreply 地址；`gh` 同时登录了 `koukenhouhome`（活动账号）和那个账号。Claude 会话靠 `~/.claude/settings.json` 里的环境变量固定身份，Codex 应用没有这些变量。

## 决定

1. **角色**
   - Claude Code 是主力。Codex 应用只在用户亲自打开时工作，可以独立承担整个 Issue，走同一套流程，PR 同样由用户验收后合并。
   - Claude 调用 Codex 时遵守 dotfiles 的开关，开关关闭时不调用。PR 的“AI 审查”一节允许写“无（原因）”。
   - 仓库不依赖 Codex：取消订阅后流程不变，只是少了一个入口。
2. **规则来源**
   - `AGENTS.md` 是唯一的规则正本（跨工具的通用格式），写全部项目规则。
   - 用户全局 CLAUDE.md 里、会留在仓库记录里的规则，也写进 `AGENTS.md`：GitHub 账号核对、提交尾注、Issue 和 PR 用中文、编号引用的格式。
   - `CLAUDE.md` 只有 `@AGENTS.md` 和 Claude 专用的说明，例如桌面应用的开会话和归档工具。
3. **技能**：正本放在 `.agents/skills/`，由脚本生成 `.claude/skills/`，不用符号链接；`npm run verify` 检查两边一致。技能只写通用步骤，两个代理不同的地方单列小节。
4. **防护分层**
   - 提醒层：一份共用的 `scripts/agent-guard.mjs`，由 `.claude/settings.json` 和 `.codex/hooks.json` 分别调用。它只是提醒，不当作防线。
   - 强制层（和代理无关）：Git 钩子（拒绝在 `main` 上提交、拒绝推送到 `main`、推送前核对 GitHub 账号）、CI，以及服务器端规则集 `protect-main`（公开仓库可以免费使用，ADR 0002）。
5. **身份**
   - 建仓时在仓库的本地配置（`.git/config`，所有工作树共用）里写入 `user.name` 和 `user.email`，用 `koukenhouhome` 的 noreply 地址。这样任何代理和用户本人提交时，作者都一致，也不会在公开仓库里暴露真实邮箱（ADR 0002）。
   - 推送凭据统一走 `gh`，`pre-push` 钩子用 `gh api user` 核对账号（ADR 0003 第 4 条）。
6. **轮流的规则**
   - 同一时间，一个 Issue 只归一个代理；同一个工作树里，不能两个代理都有未提交的改动。
   - 交接时：先提交并推送到 Issue 分支，再在 Issue 里写一条交接评论，开头写 `[kou-01][claude]` 或 `[kou-01][codex]`，写明做到哪、还有什么没做、下一步是什么。
   - 接手的一方先读 Issue 和最新评论，运行 `workspace check <编号>`，确认 `git status` 干净后再动手。
   - 提交尾注在 `Machine:` 后面加一行 `Agent: claude` 或 `Agent: codex`。PR 正文写明哪些部分由哪个代理完成。
7. **Codex 的边界**
   - 用 Codex 应用默认的沙箱（`workspace-write`，断网），不用 `danger-full-access`。
   - 需要联网或写 `.git` 的命令（提交、推送、`gh`），由 Codex 发起申请，用户逐次批准。
   - 实际行为在第 8 条的实验里确认。
8. **验证**：harness 建好后做两个小实验，结论写回本 ADR：
   - Codex 能读到 `AGENTS.md`、技能和钩子；
   - Claude 做到一半的 Issue，交给 Codex 接着完成。

## 备选方案

| 方案                                                        | 优点                       | 缺点                                             | 为什么没选                    |
| ----------------------------------------------------------- | -------------------------- | ------------------------------------------------ | ----------------------------- |
| CLAUDE.md 是正本，AGENTS.md 只有一行指针（albion ADR 0007） | 和 albion 一致             | Codex 要自己跟着指针去读；技能和钩子对它都不存在 | 支撑不了 Codex 独立承担 Issue |
| 两个代理各维护一份规则                                      | 每个代理都拿到专门的说明   | 两份迟早各自过时                                 | 维护成本高                    |
| 在 dotfiles 里给 Codex 维护全局规则                         | Codex 也遵守用户的个人偏好 | 偶尔才用的工具也要长期维护                       | 用户 2026-12-19 决定不做      |
| Codex 不参与开发                                            | 最简单                     | 订阅期间少了第二个开发入口                       | 用户希望保留                  |
| 技能用符号链接共享                                          | 不需要同步脚本             | Windows 上要开发者模式和 `core.symlinks`         | 不稳定                        |

## 后果

- 好处：
  - 规则只有一份，两个代理读到的一样。
  - 取消 Codex 订阅不影响仓库和流程。
  - 关键限制由 Git 钩子、CI 和规则集强制，不靠代理自觉。
  - 作者身份由仓库配置固定，不再依赖代理的环境变量。
- 代价和风险：
  - 用户全局 CLAUDE.md 里只影响对话的规则（纠正提示词、术语标注、回复结构），Codex 不会遵守，接受这一点。
  - 结构和 Wakarito、albion-gather-lab 不同，将来抽成共享插件时要统一。
  - 同步脚本和一致性检查需要维护。
  - Codex 的钩子在 Windows 上可能不可靠，只能当提醒。
- 以后什么情况下应该重新考虑：
  - 实验发现 Codex 读不到技能或钩子。
  - Claude Code 原生支持 `.agents/skills/` 时，去掉同步脚本。
  - 需要两个代理并行工作时，要更严格的文件归属规则。
