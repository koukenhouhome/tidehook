# ADR 0003：沿用 albion-gather-lab 的 Issue → 工作树 → PR → 用户验收流程，改造成 Claude Code 和 Codex 共用的 harness；暂不抽成共享插件

- 状态：已接受
- 日期：2026-12-19
- 关联：建仓前起草，随初始化提交进入仓库；ADR 0002（公开仓库）、ADR 0004（两个代理的分工）、ADR 0005（技术栈和原型）

## 背景

- 用户在 Wakarito 建立并实际使用了一套开发流程，albion-gather-lab 在 2026-12-10 复制过去并调整（albion ADR 0003）。入口是 `/issue`、`/start`、`/pr`、`/done` 四个技能，背后是 Git 钩子、Claude 钩子和几个 Node 脚本。
- 比较两份副本（2026-12-19）：
  - albion 后来又修了几次流程问题，例如 `done` 接受本地分支落后于已合并 PR（albion #23）；Wakarito 的流程文件从 2026-12-10 起没有再改。
  - `git-hooks.mjs`、`lint-workflows.mjs` 两边完全相同；`claude-hooks.mjs`、`check-pr.mjs`、`evidence-md.mjs` 只差项目名、环境变量前缀和 ADR 编号；`workspace.mjs` 是 albion 的更新，多出的部分包括 Python 专用的 `uv sync`。
  - Wakarito 独有的脚本（发布、干净机器测试、变异测试、运维）都是 Wakarito 产品专用的。
- 本项目和两份副本的不同：TypeScript 游戏项目（ADR 0005）；Codex 应用可以轮流独立承担 Issue（ADR 0004），所以 harness 要两个代理都能用。
- `claude-hooks.mjs` 的核心是几个纯函数（`refuseCommand`、`refuseEdit`、`describeRole`），只有入口函数 `main()` 读取 Claude 的输入格式。
- Codex 钩子的接口（官方文档，2026-12-19 查）：
  - 和 Claude Code 几乎相同：stdin 的 JSON 里有 `tool_name` 和 `tool_input`，拒绝时输出 `hookSpecificOutput.permissionDecision: "deny"`，`SessionStart` 可以用 `additionalContext` 补充说明。
  - 不同之处：改文件的工具是 `apply_patch`，没有文件路径字段，路径写在补丁正文里；项目钩子要项目被信任，钩子文件每改一次都要重新批准。
  - 文档自己说，工具钩子是护栏，不是完整的强制边界。
  - Windows 上 `Bash` 工具实际用哪种 shell，文档没有写。
- Tidehook 是这套流程的第三份复制。albion ADR 0003 约定，重复变多时再抽成共享插件。

## 决定

1. **流程不变**：
   - 一个 Issue 对应一个分支、一个同级工作树（`F:\KOU\Tidehook-<编号>`）、一个 PR；主目录永远停在 `main`。
   - 用户验收后，由用户用压缩合并（squash merge）合并。
   - 影响长期的决定写 ADR，每份只记一个决定。
   - 初始化提交直接提交到 `main`，这是唯一一次例外。
   - 四个入口：Claude Code 里是 `/issue`、`/start`、`/pr`、`/done`，Codex 里是 `$issue`、`$start`、`$pr`、`$done`。
2. **从哪里拿**：
   - albion-gather-lab：流程脚本和它们的测试、Issue 表单、PR 模板、ADR 模板、`docs/WORKFLOW.md`、四个技能。去掉 Python 部分，环境变量前缀改成 `TIDEHOOK_*`，标签改成本项目的模块。
   - Wakarito：ESLint、`tsconfig.base.json`、Vitest 的配置，按游戏项目调整。
   - 用户另一个以 Codex 为主的本机项目：只借鉴双代理的目录结构（`.agents/skills/`、`.codex/hooks.json`），不搬内容。
3. **改造成两个代理共用**（规则来源见 ADR 0004）：
   - `claude-hooks.mjs` 改名为 `scripts/agent-guard.mjs`，加一层适配：Claude 的 `Edit`/`Write` 和 Codex 的 `apply_patch` 都转换成“要改哪些文件”，命令都转换成“命令文字和 shell 类型”。`.claude/settings.json` 和 `.codex/hooks.json` 都调用它。
   - 技能的正本放在 `.agents/skills/`，由脚本同步到 `.claude/skills/`。只有 Claude 能做的步骤（开新会话、归档会话）单列小节；Codex 对应的做法是请用户在工作树目录里新开线程。
4. **新增的部分**：
   - 守卫脚本在修改 `prototype/` 下的文件时提醒（ADR 0005 第 7 条）。
   - 身份：
     - 仓库本地配置固定提交作者为 `koukenhouhome` 的 noreply 地址；
     - 推送凭据统一走 `gh`；
     - `pre-push` 钩子用 `gh api user` 核对账号。
   - 防止泄露：
     - GitHub 的秘密扫描和推送保护（开启时确认公开仓库是否免费）；
     - `pre-commit` 钩子检查提交作者是不是 noreply 地址，暂存的内容里有没有非 noreply 的邮箱地址；
     - 如果要按个人信息清单扫描，清单放在本机仓库外面，不进仓库。
   - 规则集 `protect-main` 写成 `.github/rulesets/protect-main.json`，用 `gh api` 应用，改动要走 PR。
   - CI：
     - PR 标题和正文格式、Prettier、ESLint、`tsc`、Vitest、流程脚本测试、`node prototype/check.cjs`、actionlint；
     - 流程脚本测试另在 Windows 上跑一份。
   - PR 模板：
     - 加“代理分工”一节；
     - “AI 审查”允许写“无（原因）”，例如“无（Codex 审查已关闭）”。
   - `npm run verify` 包含以上所有本地能跑的检查，外加“两边技能一致”的检查。
5. **测试框架按目录分开**：`scripts/` 的流程脚本继续用 `node:test`，原样带上 albion 的测试；`packages/`、`apps/` 的游戏代码用 Vitest。
6. **暂不抽成共享插件**：双代理结构还没有在任何仓库里跑通过，先在本仓库验证。D3 交接演练通过、结构稳定之后，再评估把流程脚本做成共享的 npm 包，两个代理都能用。

## 备选方案

| 方案                                        | 优点                | 缺点                                       | 为什么没选                                      |
| ------------------------------------------- | ------------------- | ------------------------------------------ | ----------------------------------------------- |
| 以 Wakarito 为底座                          | 同样是 TypeScript   | 流程脚本是较旧的版本，缺 albion 后来的修复 | 流程部分 albion 更新；TS 配置单独从 Wakarito 拿 |
| 照搬另一个以 Codex 为主的本机项目的 harness | 本来就是 Codex 优先 | 流程和规则体系和 Wakarito、albion 不同     | 用户熟悉的是 Wakarito 和 albion 这一套          |
| 现在就抽成共享插件或 npm 包                 | 三个仓库只维护一处  | 双代理结构还没验证，容易抽错               | 先在本仓库跑通                                  |
| Claude 和 Codex 各写一份钩子脚本            | 每份都简单          | 规则逻辑重复，迟早不一致                   | 适配层只要处理一处差别                          |
| 流程脚本的测试也改用 Vitest                 | 只有一个测试框架    | 要改写 albion 的全部测试，移植风险大       | 按目录分开，边界清楚                            |

## 后果

- 好处：
  - 用户和 Claude 都熟悉这套流程，Codex 也能按同一套规则工作。
  - 关键限制在和代理无关的层强制：Git 钩子、CI、规则集、推送保护。
  - 作者身份和推送账号由仓库配置和钩子固定，不依赖代理的环境变量。
- 代价和风险：
  - 三个仓库各维护一份流程，一边的改进不会自动同步到另外两边。
  - 适配层和技能同步需要测试和维护。
  - Codex 的钩子每次修改都要重新批准；Windows 上的 shell 类型要在 D2 实验里确认。
  - Node 项目要维护两个测试框架。
- 以后什么情况下应该重新考虑：
  - D3 交接演练通过后，评估抽成共享的 npm 包。
  - 三个仓库的流程改动开始频繁重复或冲突时，提前抽取。
  - Claude Code 原生支持 `.agents/skills/` 时，去掉技能同步。
