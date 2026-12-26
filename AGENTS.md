# Tidehook 的代理规则

这是本仓库唯一的规则正本（ADR 0004 第 2 条），Claude Code 和 Codex 都按它工作。Claude Code 通过 `CLAUDE.md` 里的 `@AGENTS.md` 读到它；`CLAUDE.md` 只补充 Claude 专用的说明。改规则只改这里。

Tidehook 是固定两人合作的横屏摆钩游戏，优先发布日本 LINE MINI App（ADR 0006），用 TypeScript 重写冻结在 `prototype/` 的原型（ADR 0001、0005）。本仓库公开（ADR 0002）。

## 文档

- 流程的完整说明：`docs/WORKFLOW.md`。本文件只列规则，细节和原因以它为准。
- 长期决定：`docs/adr/`（规则见 `docs/adr/README.md`）。设计文档：`docs/Tidehook-GDD.md`。

## 语言

- Issue、PR 的正文和评论用中文；代码、代码注释、提交信息、PR 标题括号前的部分用英文。
- 区分“已验证（附依据）”“推测”“建议”。

## 工作流程

一个 Issue → 一个分支和同级工作树 → 一个 PR → 用户验收 → 用户压缩合并 → 收尾（ADR 0003 第 1 条）。四个入口是技能：

| 做什么                         | Claude Code     | Codex           |
| ------------------------------ | --------------- | --------------- |
| 创建或更新 Issue               | `/issue`        | `$issue`        |
| 开始处理：指派、建工作树、交接 | `/start <编号>` | `$start <编号>` |
| 自检、审查、推送、创建 PR      | `/pr`           | `$pr`           |
| 合并后收尾                     | `/done <编号>`  | `$done <编号>`  |

- **先讲解、再动手**：实现之前用例子讲解 Issue，每条验收标准配一个“操作 → 看到什么”；Issue 里没定的实现决策用选项询问（推荐项排第一，写出业界常规做法），用户回答后写进 Issue 的“决定”并发评论（`docs/WORKFLOW.md` 第 2 节）。
- **停止点**：做到 `npm run verify` 通过，汇报后停下来。推送和创建 PR 只在用户调用 `pr` 技能时做；唯一的例外是用户要求换代理时，交出的一方推送 Issue 分支（只推送，不创建 PR，见下面的“两个代理轮流工作”）。
- **合并只由用户做**：代理不运行 `gh pr merge`，也不开启自动合并。

## 工作区

- 主目录（放 `.git` 文件夹的目录）永远停在 `main`：不在里面编辑、提交、切换分支。
- 每个 Issue 一个分支 `<类型>/<编号>-<英文名>` 和一个同级工作树 `<主目录>-<编号>`，实现、提交、验证都在工作树里做。提交和推送前，在同一条命令里先运行 `node scripts/workspace.mjs check <编号>`。
- 不改别的 Issue 的工作树。
- 依赖用 `npm ci` 安装；Node 24（`.node-version`，ADR 0005）。
- 素材和草稿放在工作树里被忽略的 `.work/`（`evidence/before/`、`evidence/after/`、`drafts/`）。

## 原型冻结

`prototype/` 是重写的标准答案，不改（ADR 0005 第 7 条）。只有带 `area:prototype` 的 Issue 才改它。Claude Code 的守卫逐次请用户确认。Codex 修改前自行核实标签。发现误改而这个 Issue 不带 `area:prototype` 时，撤回修改并告诉用户。

## GitHub 账号和身份

- 本仓库的 GitHub 操作只用 `koukenhouhome` 账号。任何 `gh` 写操作（创建或编辑 Issue、PR、评论）和 `git push` 之前，先运行 `gh api user --jq .login` 核对；结果不是 `koukenhouhome` 时立即停止，告诉用户。
- 不运行 `gh auth login`、`gh auth logout`、`gh auth switch`，不改 Git 的凭据配置：账号的登录和切换由用户本人操作。
- 提交作者由仓库本地配置固定为 `koukenhouhome` 的 noreply 地址（ADR 0004 第 5 条）。不要设置 `GIT_AUTHOR_EMAIL` 这类变量去覆盖它。
- 被 Git 钩子拒绝说明位置或内容错了：不用 `--no-verify` 绕过。

## 提交和推送

- 提交信息：英文约定式提交（Conventional Commits）。
- 尾注（trailer）区依次写：
  ```text
  Machine: <机器名，例如 kou-01>
  Agent: <claude 或 codex>
  Co-Authored-By: <代理的署名行>
  ```
  `Machine:` 区分是哪台机器做的，`Agent:` 区分是哪个代理做的（ADR 0004 第 6 条），两行都放在 `Co-Authored-By:` 之前。
- 提交信息里不写 `Closes #编号` 这类关闭关键字：它只写在 PR 正文里。
- 推送写明分支名（`git push -u origin <分支名>`），不写 `HEAD`；不推送到 `main`；强制推送只用 `--force-with-lease`。

## Issue 和 PR 的写法

- 按 `.github/ISSUE_TEMPLATE/` 的表单和 `.github/pull_request_template.md` 写；PR 的标题和正文由 `node scripts/check-pr.mjs format` 检查。
- 提到 Issue 写成 `#编号（简短说明）`，提到 PR 写成 `PR #编号（简短说明）`。Issue 和 PR 共用编号：先核实类型和标题再写。`Closes #编号`、命令、URL、分支名保持原样，说明写在语法之外。
- PR 的“代理分工”写明谁实现、谁审查；中途交接时写明交接点。

## 两个代理轮流工作（ADR 0004 第 6 条）

Claude Code 是主力；Codex 只在用户亲自打开时工作，可以独立承担整个 Issue。两个代理错开使用，不同时工作。

- 同一时间，一个 Issue 只归一个代理；同一个工作树里，不能两个代理都有未提交的改动。
- **交出**（只在用户要求换代理时）：先提交并推送到 Issue 分支，这是停止点允许的唯一一次提前推送，不创建 PR；再在 Issue 里发一条交接评论，开头写 `[<机器名>][claude]` 或 `[<机器名>][codex]`，写明做到哪、还有什么没做、下一步是什么、有没有要注意的坑。
- **接手**：先读 Issue 和最新的评论，运行 `node scripts/workspace.mjs check <编号>`，确认 `git status` 干净；再 `git pull --ff-only`，然后核对 `git rev-parse HEAD` 和 `git rev-parse origin/<分支名>` 相同、并且等于交接评论里的最后一个提交号。不一致时停下来问用户，不在交接评论没有记录的提交上继续。
- 详细步骤见 `docs/WORKFLOW.md` 的“两个代理轮流工作”。

## 内容规则（公开仓库，ADR 0002）

- 不提交密钥、令牌、账号信息、真实邮箱和能指认个人的信息；试玩参与者的原始数据不进仓库。
- 本机绝对路径可以写在文字里，程序代码和配置里不写死。
- 没有确认可以再分发的第三方素材不提交。

## 技能和钩子

- **技能**：正本在 `.agents/skills/`（Codex 从这里读）。`.claude/skills/` 是给 Claude Code 的逐字节副本：只改正本，然后运行 `npm run sync:skills`，两个目录一起提交。两边不一致时 `npm run verify` 失败。
- **守卫钩子**：`scripts/agent-guard.mjs`，由 `.claude/settings.json` 和可选的 `.codex/hooks.json` 配置。启用时在工具调用之前拒绝工作区规则不允许的操作（主目录里的编辑和分支操作、推送到 `main`、强制推送、合并 PR、切换账号），并提醒原型冻结。它只是提醒层；真正的强制靠 Git 钩子（`.githooks/`）、CI 和服务器端规则集 `protect-main`（ADR 0004 第 4 条）。被它拒绝时按理由换做法，不想办法绕过。

## 检查

- `npm run verify`：Git 钩子是否启用、两边技能一致、Prettier、actionlint、ESLint、TypeScript 类型检查、流程脚本测试（`node:test`）、规则核心测试（Vitest）、`node prototype/check.cjs`。PR 之前必须通过；CI 运行同样的检查。
- 流程脚本（`scripts/`）的改动要带测试。

## Codex 的边界（ADR 0004 第 7 条）

- 用 Codex 应用默认的沙箱（`workspace-write`，断网），不用 `danger-full-access`。
- 需要联网或写 `.git` 的命令（提交、推送、`gh`）由 Codex 发起申请，用户逐次批准。
- Codex 可独立承担 Issue，不要求启用或复测 `.codex/hooks.json`。开始处理已有 Issue 时，在目标工作树运行 `git rev-parse --show-toplevel`、`node scripts/workspace.mjs check <编号>` 和 `git status`，位置或分支不符就停下。主动核对原型标签和操作范围，不等应用提醒。Git 钩子、账号核对、验证和用户验收合并照常执行。
