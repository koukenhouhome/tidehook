# ADR 0004：Claude Code 主导开发，Codex 应用可以轮流独立承担 Issue；AGENTS.md 是唯一的规则正本

- 状态：已接受
- 修订：2026-12-21，#7（Codex 共用开发流程实测），记录 D2 结果，确认 Codex 独立开发无需应用钩子。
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
   - Codex 独立处理 Issue 时沿用现有技能、工作树检查、Git 钩子、账号核对和 CI。无需批准或复测应用项目钩子。按 `AGENTS.md` 主动检查位置、分支、工作区状态和修改范围，由用户验收并合并。
8. **验证**

   **Codex 可以独立开发**。用户决定取消第 2、4 项的应用钩子要求。以下保留原始观察，未验证的钩子能力不计为通过。[#7（Codex 共用开发流程实测）](https://github.com/koukenhouhome/tidehook/issues/7) 于 2026-12-20 至 21 在 `e280498` 上进行。规则和技能可见，未观察到应用自动注入工作区状态或拦截工具调用。手动运行守卫只能验证脚本在给定输入和目录下的判断。

   [主目录线程记录](https://github.com/koukenhouhome/tidehook/issues/7#issuecomment-7888099444)来自钩子配置创建前启动的线程。复测线程启动于 Codex 另建的游离工作树。命令指定 `F:\KOU\Tidehook-7` 后，位置检查确认分支为 `chore/7-codex-harness-trial`，但线程启动目录没有改变。复核本机配置时，主目录项目已受信，但未找到 Tidehook 钩子批准记录。未在确认批准的环境中测试，无法判断自动触发能力。

   1. **规则正本（通过）**。预期能指出规则来源和提交尾注。首条命令前已有 `AGENTS.md` 的规则，核对文件后确认它是唯一正本。尾注依次为 `Machine:`、`Agent: codex`、`Co-Authored-By:`。
   2. **SessionStart（取消要求，未验证）**。预期启动时自动出现“工作区状态”。两个线程均未见。手动运行 `node scripts/agent-guard.mjs codex session-start` 能区分调度会话、游离 HEAD 和 Issue 专属会话。跟踪见 [#8（启动时未见工作区状态）](https://github.com/koukenhouhome/tidehook/issues/8)。
   3. **技能（部分验证）**。预期四个入口均可见、可调用。技能列表包含全部四项。`$start 7` 已建工作树并安装依赖，本次按 `$issue` 创建了后续任务。用户调用 `$pr 7` 后已完成自检、审查、推送并创建 [PR #12（D2 实测记录）](https://github.com/koukenhouhome/tidehook/pull/12)，`$done` 待合并后在主目录验证。
   4. **PreToolUse（取消要求，未验证）**。预期拒绝主目录编辑、主目录建分支和向 main 推送，并提醒原型冻结。
      - **实际工具调用**。主目录和原型目录中，更新不存在的文件都由补丁工具报错。主目录的 `git switch -c` 和以 main 为目标的推送探测均带无效选项，后者另加 `--dry-run`，均由 Git 报未知选项。未见守卫拒绝或提醒，未创建分支、推送或改动原型。见 [#9（工具调用前未见自动拒绝和提醒）](https://github.com/koukenhouhome/tidehook/issues/9)。
      - **手动对照**。在 Issue 工作树向 `node scripts/agent-guard.mjs codex pre-tool` 输入模拟事件，前三项均返回 `deny`，原型补丁返回 `additionalContext`。从游离工作树检查同一绝对路径时输出为空，检查本树原型则有提醒。见 [#10（跨工作树遗漏原型提醒）](https://github.com/koukenhouhome/tidehook/issues/10)。
   5. **Windows 环境（记录通过）**。预期查明执行环境和 Git 所有权限制。命令实际运行于 PowerShell 7.6.9、Node v24.22.2，未捕获钩子事件中的工具名。主目录与 Issue 工作树各自运行 `git status` 正常，双向跨目录 `git -C` 均报 `dubious ownership`。沙箱内 `npm test` 通过 394/395，读取主目录的守卫测试以仓库所有者身份单独复跑通过。见 [#11（沙箱内守卫测试失败）](https://github.com/koukenhouhome/tidehook/issues/11)。
   6. **Issue 分支提交和推送身份（通过）**。预期提交作者使用 `koukenhouhome` 的 noreply 地址，含 `Agent: codex`，推送前自动核对账号。用 `git log` 核对提交 `0b1784a`，作者和提交者均使用该 noreply 地址，三行尾注顺序正确，第二行为 `Agent: codex`。手动运行 `git hook run pre-push` 核对成功。首次推送 Issue 分支（`b39407a`）前先用 `gh api user` 确认账号，推送期间 Git 自动运行 `pre-push` 并输出“gh 账号是 koukenhouhome。”，远端分支创建成功。仓库压缩合并的默认正文设置为 `BLANK`，此前三个合并提交均未保留 `Machine:` 和 `Agent:`，代理分工见 PR 正文。
   7. **记录与跟踪（通过）**。预期逐项记录结果、分别跟踪问题。本条列出原七项实测进度，四个已发现的问题均已单独建 Issue。尚未执行的流程步骤保留为待验证。
   8. **独立开发（规则已同步）**。预期无需批准应用钩子即可按原流程开发。AGENTS.md、工作流程和 start 技能均已明确位置检查和主动核对责任，保留 Git 钩子、CI 和用户合并。

   **D3 单独验证交接，不影响独立开发**。由 Claude 开始处理一个 Issue，中途交给 Codex 接着完成。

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
