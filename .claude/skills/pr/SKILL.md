---
name: pr
description: 按本仓库的 PR 模板完成自检、AI 审查并创建 PR（含代理分工和用户验收清单）。用法：/pr [Issue 编号]
argument-hint: '[Issue 编号]'
disable-model-invocation: true
---

关联的 Issue：$ARGUMENTS（没写时从分支名推断，例如 `fix/12-first-collision-hit` 对应 #12）

两个代理共用这份技能（正本在 `.agents/skills/`，`.claude/skills/` 是 `npm run sync:skills` 生成的副本，只改正本；ADR 0004 第 3 条）。Claude Code 里用 `/pr` 调用，上一行的占位符会换成调用时写的参数；Codex 里用 `$pr` 调用，参数就是用户写在技能名后面的内容。文中的 `/issue`、`/start`、`/pr`、`/done` 在 Codex 里是 `$issue`、`$start`、`$pr`、`$done`；“会话”在 Codex 里是“线程”。只有一个代理能做的步骤单列小节。

流程和约定以 `docs/WORKFLOW.md` 为准，本技能只说明操作步骤。不要合并 PR，合并由用户执行。

所有命令都在该 Issue 的工作树里运行（`<主目录>-<编号>`，例如 `F:\KOU\Tidehook-12`）。

- 通常在这个 Issue 的专属会话里调用 `/pr`：这时当前目录就是工作树，命令不需要先 `cd`。
- 在主目录会话里调用时（不强制用专属会话），会话的工作目录不会自动跟着变，每条命令都先进入工作树目录。
- 两种情况下 `node scripts/workspace.mjs check <编号>` 都保留：它检查的是“现在确实在这个 Issue 的工作树和分支上”，不依赖会话是怎么开的。

## 1. 自检

1. 确认位置：运行 `node scripts/workspace.mjs check <编号>`。它只在“当前目录是该 Issue 的工作树、分支属于该 Issue”时成功；失败就停下来告诉用户，不要绕过。
2. 运行 `npm run verify`，全部通过后再继续；失败就先修复。它包含钩子检查、Prettier、actionlint、流程脚本测试和 `node prototype/check.cjs`（以后加上 ESLint、`tsc`、Vitest）。
3. 审查本分支的改动：Claude Code 运行 `/code-review`，Codex 用它自带的审查（`/review`）。处理发现的问题，记录“发现了什么、怎么处理的”。
4. **跨模型审查**（ADR 0004）：用户开启了 Codex 跨模型审查时，推送之后、请用户验收之前，对 PR 的 diff 运行 `/codex:review`（需要更挑剔时用 `/codex:adversarial-review`）。每条意见都由 Claude 复现或读代码核实：成立的修掉，不成立的写明理由。没有开启时，在“AI 审查”里写明“无（原因）”，例如“无（Codex 审查已关闭）”。这一步只在 Claude Code 里做（`/codex:review` 是 Claude Code 的插件命令）；Codex 实现的 PR 写“无（原因：由 Codex 实现，跨模型审查只在 Claude Code 里运行）”。

## 2. 提交

位置检查和提交写在同一条命令里。别的会话或用户可能在上一次检查之后动过目录，所以每次都重新检查：

```powershell
git status --short   # look for files that should not be committed
node scripts/workspace.mjs check <编号> && git add -A && git commit -F <提交信息文件>
```

- 提交信息：英文约定式提交，结尾按 `AGENTS.md` 写尾注（`Machine:`、`Agent:` 两行放在 `Co-Authored-By:` 之前）。信息文件放在 `.work/drafts/`（例如 `.work/drafts/commit-msg.txt`），不会被 `git add -A` 带进提交。
- 提交信息里不写 `Closes #编号`、`Fixes #编号`：带关闭关键字的提交一进入默认分支就会关闭 Issue。关闭关键字只写在 PR 正文里。
- 在 `main` 上提交、作者不是 `koukenhouhome` 的 noreply 地址、暂存的内容里有真实邮箱时，Git 钩子都会拒绝。被拒绝说明位置或内容错了，不要用 `--no-verify`。

## 3. 收集证据（Wakarito ADR 0032）

证据直接写进 PR 正文，截图用 `gh --attach` 上传；不做本地报告，不让用户拖图。素材都在工作树里被忽略的 `.work\`：截图原件在 `.work\evidence\before\`、`.work\evidence\after\`，PR 正文、提交信息、评论的草稿在 `.work\drafts\`。

**截图**：

- 画面有变化时：用浏览器面板打开页面截图，把图片存成 `.work\evidence\after\<场景>.png`；“修改前”那张在改代码之前已经放进 `.work\evidence\before\`（文件名相同）。再按下面的第 1、2 步生成片段；
- 用户提供的截图同样可以用；
- 没有可见变化（例如只改规则核心或流程工具），或者确实截不到时，“前后对比”写 `无（原因：……）`，不要编造截图，也不要用别的办法凑。规则的改动用测试名、固定种子的回放结果作为证据。

1. **生成“前后对比”片段**：`node scripts/evidence-md.mjs compare <场景>... > .work/drafts/compare.md`。每个场景一个 `#### 对比 N`，修改前在上、修改后在下（上下排列比表格里并排更好读）；缺一边的写“无（原因）”。把全角括号里的占位换成：每边一句说明、图片的说明文字、对应的验收标准编号。gh 的 `--attach` 参数打印在标准错误输出里。
2. **截图方式**写在“前后对比”第一行：浏览器截屏 / 用户提供 / 录像帧，提交号，场景（哪一关、什么状态）。
3. **数字要实测**：帧率、延迟、分数、局数这类数字要么测量，要么写明“未测”。规则的结论以测试和差分测试为准（ADR 0001 第 5 条）。
4. **内容规则**（ADR 0002 第 3、5 条）：本仓库是公开仓库，截图和日志里不能有密钥、令牌、账号信息、真实邮箱和能指认个人的内容；试玩参与者的原始数据不贴（只贴匿名的统计结果）。本机绝对路径可以写在文字里（例如用户验收命令里的工作树目录），程序代码和配置里不写死。

## 4. 写 PR

1. **读取 `.github/pull_request_template.md`**，保留全部 `##`、`###` 小节和顺序，删除 HTML 注释。草稿写到 `.work/drafts/pr-body.md`（UTF-8）。
2. **标题**：英文约定式提交 + 全角括号里的中文说明，类型与 Issue 前缀对应（【功能】feat、【缺陷】fix、【文档】docs、【重构】refactor、【测试】test、【维护】chore/build/ci）。括号里的范围用模块名：`core`、`client`、`server`、`protocol`、`content`、`platform`、`prototype`，流程类用 `process`，例如 `chore(process): port workflow tooling（移植开发流程工具）`。
3. **关联 Issue**：`Closes #<编号>`。
4. **改动说明**：改了什么、为什么；方案的选择链接到 Issue 的“决定”，不重复。
5. **代理分工**：谁实现、谁审查（ADR 0004），例如“实现：Claude Code；审查：/code-review、/codex:review”。Codex 应用做了一部分时，写明交接点。必填，不能写“无”。
6. **验证与证据**：四个 `###` 小节都要有内容，没有时写“无（原因）”（`check-pr.mjs format` 会检查）。
   - `### 自动检查`：`npm run verify` 的结果和测试数量的变化（例如“176 → 190”）、新增或修改的测试；安全相关时写反向检查的结果。
   - `### AI 审查`：`/code-review`（Codex 实现时是它自带的 `/review`）和 `/codex:review` 的发现和处理，每条写“意见 → 核实结论 → 处理（已修复 / 不修改（原因））”。没有做跨模型审查时写明原因。
   - `### 前后对比`：第 3 节生成的片段。没有可见变化，或没有截图时写“无（原因）”。
   - `### 验收标准对照`：表格 `| 标准 | 证据 |`，Issue 的每条验收标准一行，证据写对比项、测试名或文档改动；没有自动证据的写“由用户验收第 N 项确认”。**创建前逐条核对**：每条标准都有一行、每行都有证据。
7. **用户验收**：有界面或行为变化时，根据 Issue 的“验收标准”逐条写成复选框，每一步写清“操作 → 预期”。有前后对比时第 1 项是 `- [ ] 1. 阅读：前后对比和验收标准对照 → 预期：……（标准 N）`，准备从第 2 项开始。开头和结尾使用下面的命令（替换尖括号里的内容：`<工作树目录>` 写这个工作树的真实绝对路径，复制就能运行，`<编号>` 是 Issue 编号）。没有界面或行为变化时写“无（原因）”。

   编号规则（详见 `docs/WORKFLOW.md` 第 3 节；`check-pr.mjs format` 会检查是否从 1 开始连续）：
   - 每个复选框以“N. ”开头，从 1 开始连续编号，准备、启动、清理也编号；编号后面写类别，不再写“操作 1”这类第二套编号；
   - 操作和阅读类条目末尾注明对应的验收标准，例如“（标准 2）”；Issue 的验收标准还没有编号时，先用 `/issue` 补上；
   - 复验时在末尾接着往后编，例如 `- [ ] 15. 复验：重做第 10 项 → 预期：……`，不改已有编号；
   - 复选框下面不嵌套复选框，多个预期用普通列表。

   ````markdown
   - [ ] 1. 准备（终端 A）：打开两个 PowerShell 7 窗口，下面叫“终端 A（运行程序）”和“终端 B（其他命令）”。PR 页面显示分支落后于 main（出现“Update branch”按钮）时，先点“Update branch”，等 CI 通过后再验收（规则集要求分支是最新的，不点就不能合并）。然后在终端 A 运行下面的命令：确认 `git status --short` 没有输出（没有未提交的改动）；点过“Update branch”时运行 `git pull --ff-only`，输出里有 `package-lock.json` 时再运行 `npm ci`；最后一条显示的提交号与本 PR 的最新提交一致
     ```powershell
     Set-Location <工作树目录>
     git status --short
     git pull --ff-only   # only after "Update branch"
     git log -1 --format='%h %s'
     ```
   - [ ] 2. 启动（终端 A）：用隔离的输出目录启动，终端里打印出访问地址
     ```powershell
     Set-Location <工作树目录>
     $env:TIDEHOOK_OUTPUT_DIR = Join-Path $env:TEMP 'tidehook-accept-<编号>'
     New-Item -ItemType Directory -Force $env:TIDEHOOK_OUTPUT_DIR | Out-Null
     <启动命令>
     ```
   - [ ] 3. 操作：…… → 预期：……（标准 1）
   - [ ] 4. 操作（终端 B）：程序保持运行，查看输出目录 → 预期：……（标准 2）
     ```powershell
     Get-ChildItem (Join-Path $env:TEMP 'tidehook-accept-<编号>')
     ```
   - [ ] 5. 清理（终端 A）：停止程序（Ctrl+C），等终端 A 回到提示符后运行
     ```powershell
     Remove-Item -Recurse -Force (Join-Path $env:TEMP 'tidehook-accept-<编号>') -ErrorAction SilentlyContinue
     Remove-Item Env:TIDEHOOK_OUTPUT_DIR -ErrorAction SilentlyContinue
     ```
   ````

   示例里的 `TIDEHOOK_OUTPUT_DIR` 和 `<启动命令>` 只是占位：按这次改动实际用到的命令和环境变量写，环境变量一律以 `TIDEHOOK_` 开头。

   **终端和代码块**（Wakarito #126）：用户一次复制一个代码块，可能贴进另一个窗口，也记不住前面设过什么，所以每一块都要自给自足（`scripts/check-pr.test.mjs` 会用上面的示例检查这条规则）：
   - **给终端起名**：只用一个窗口时不写终端。程序运行时还要输入命令（查看文件、运行检查）时用两个窗口，叫“终端 A（运行程序）”和“终端 B（其他命令）”，在第一个带代码块的“准备”里说明打开两个窗口；之后每个带代码块的步骤在类别后注明“（终端 A）”或“（终端 B）”。
   - **按顺序做到这一步、复制到写明的终端里就能运行**：需要工作树目录的块以 `Set-Location <工作树目录>` 开头（新窗口默认在用户目录）。
   - **不读取别的步骤设置的环境变量**：路径直接写出来，例如 `Join-Path $env:TEMP 'tidehook-accept-<编号>'`，不写 `$env:TIDEHOOK_OUTPUT_DIR`；终端 B 和清理都一样。
   - **每个“启动”块把这次需要的环境变量全部设置一遍**，不需要的用 `Remove-Item Env:<名字> -ErrorAction SilentlyContinue` 去掉；换参数重启时也写完整的启动块，不写“同上，只改参数”。
   - **机器检查**：`check-pr.mjs format` 发现“用户验收”的代码块读取 `$env:TIDEHOOK_*`、却没有在同一块里赋值时报错。漏写 `Set-Location`、读取其他变量的情况查不出来，要靠第 5 节的试跑发现。

   验收在工作树里进行，所以清单里没有 `git switch`，也不需要 `npm ci`：依赖在 `/start` 时已经装好，PR 改了依赖时由代理在提交前重新安装。工作树在合并后由 `/done` 删除，“清理”里不删。清单里提到 `/done`、`/pr` 这类斜杠命令时，写明“在 Claude 的对话框里输入”，它们不是 PowerShell 命令。

   - 双人玩法的验收写明需要几个浏览器窗口或几台设备、各自按什么键；联机的验收写明服务器在哪个终端运行，并且只在可信的家庭网络里监听局域网地址（原型的局域网服务器同样如此）。
   - 写验收清单前，先看同一领域上一个已合并 PR 的验收清单，沿用已经验证过的步骤。

8. **风险与后续**：两个 `###` 小节，没有内容时写“无（原因）”。
   - `### 未验证`：没有测到的情况和原因；用户验收里没有试跑的步骤（第 5 节），写明是哪几项、为什么没有试跑（例如“第 2 项启动程序，第 3～4 项是浏览器里的操作”）。
   - `### 后续`：新发现的问题（另开 Issue 并链接）、合并后要做的检查（`/done` 会照着做）。
9. **本地自查格式**：把标题和正文放进环境变量 `PR_TITLE`、`PR_BODY`，运行 `node scripts/check-pr.mjs format`，通过后再创建。

## 5. 推送并创建

推送时写明分支名，不写 `HEAD`（`HEAD` 是“当前所在的分支”，位置错了就会推到别的分支）。`pre-push` 钩子会拒绝推送到 `main`，并用 `gh api user` 核对账号是 `koukenhouhome`（联网失败时也拒绝）：

```powershell
gh api user --jq .login   # must be koukenhouhome (ADR 0002), otherwise stop and tell the user
node scripts/workspace.mjs check <编号> && git push -u origin <分支名>
```

**创建前试跑用户验收的代码块**（Wakarito #126）：推送之后、创建之前（“准备”里的 `git pull --ff-only` 要有上游分支），把不需要浏览器操作的代码块（准备、查看文件、运行检查、清理）按清单顺序逐块试跑。每一块存成 `.work/drafts/trial/<项号>.ps1`，各用一个新进程运行：

```powershell
pwsh -NoProfile -File .work/drafts/trial/<项号>.ps1
```

- 每一块用一个新进程，比真实情况更严：真实的终端 A 会保留前面步骤设置的东西，新进程什么都没有，所以能在新进程里跑通的块，在哪个窗口都能跑。新进程仍然继承用户级的环境变量，用户的新窗口也一样。
- 看完整输出，不只看退出码：`Get-ChildItem` 找不到路径这类非终止错误，退出码仍然是 0。出现报错、变量是空的、路径不对都算失败，改清单后重跑。读取程序产生的文件的块这时会报“找不到路径”，这是预期的；确认报错里显示的是写出来的完整路径，而不是空变量造成的错误。
- 不试跑：启动服务器或开发服务器、打开浏览器的命令和游戏里的操作。这些步骤写进“未验证”（第 4 节第 8 步）。试跑发现问题时先改草稿 `.work/drafts/pr-body.md`，重新运行 `check-pr.mjs format`，再创建。
- 没有 `pwsh` 的机器上不能试跑：把这些块也写进“未验证”，注明没有 `pwsh`，未试跑。不为了试跑改用别的 shell 改写清单。

```powershell
Push-Location .work/drafts   # gh resolves the image paths in the body from the body file's folder
gh pr create --base main --head <分支名> --title "<标题>" --body-file pr-body.md --attach '../evidence/before/<场景>.png' --attach '../evidence/after/<场景>.png'
Pop-Location
```

- 没有截图时去掉 `--attach`。`--attach` 的参数用 `evidence-md.mjs compare` 打印的那一行。正文里引用了的图片原地换成 `https://github.com/user-attachments/assets/<id>`，没引用的追加在正文末尾（说明漏写了引用，要补上）。
- **让图片点击能打开原图**：取回正文，包成 `[![说明](地址)](地址)` 再写回（编辑正文不触发 CI）：

  ```powershell
  $pr = gh pr view <分支名> --json number,body | ConvertFrom-Json
  [IO.File]::WriteAllText((Resolve-Path .work/drafts/pr-body.md), $pr.body)
  node scripts/evidence-md.mjs link .work/drafts/pr-body.md
  gh pr edit $pr.number --body-file .work/drafts/pr-body.md
  ```

  然后打开 PR 页面看一遍图片是否都显示。

- 跨模型审查（第 1 节第 4 步）在创建之后运行时，把结果写进“AI 审查”，用 `gh pr edit <编号> --body-file .work/drafts/pr-body.md` 更新正文；有修复时按下面的“修复成批推送”提交，并在推送之前改好正文。

推送到 `main` 会被 Git 钩子拒绝；不要用 `--no-verify`，也不要强制推送到 `main`。

只有用户调用 `/pr` 才推送并创建 PR；用户说“开始处理”时，做到 `npm run verify` 通过并汇报为止。创建后告诉用户：PR 链接、CI 状态、工作树目录。CI 只在推送新提交时运行（Wakarito ADR 0031）：勾选验收项、编辑正文和合并都不触发。验收是否勾完不影响检查是否全绿。

PR 创建后到用户验收结束前，不要改动这个工作树里的文件：用户正在这个目录里验收。

**修复成批推送**：每推送一次，CI 就完整运行一次，所以验收中的修复攒在一起推送。

1. 用户发现某一项不符时，先把整张清单做完，把所有失败项写进 PR 评论（“第 N 项失败：现象……”）再交给代理；只有某一项挡住了后面所有步骤时才提前交。
2. 代理读完全部失败项，修复前先在工作树里运行 `git pull --ff-only`（用户可能点过“Update branch”而没有提；没有新提交时它什么也不做），再一次修好。
3. 先改 PR 正文：在清单末尾为每个失败项追加复验条目，接着往后编号；本地运行 `node scripts/check-pr.mjs format` 确认编号。以后改 PR 标题时也一样先在本地检查：标题会成为 `main` 上的提交信息，推送之后才改的标题，CI 要等下一次推送才检查。编辑正文不触发 CI，所以要在推送之前改，推送触发的那次运行才会检查新正文。
4. 一次提交、一次推送（命令同上），然后告诉用户复验从第几项开始。
5. 修复改变了画面、并且有新的截图时，把有变化的截图放进 `.work\evidence\after\`（覆盖旧文件），用 `evidence-md.mjs compare` 生成片段，写成一条“复验对比”评论，用 `gh pr comment <编号> --body-file <草稿> --attach …` 贴出（同样在草稿所在目录运行），清单末尾的复验条目指向这条评论。PR 正文里原来的对比不改：它记录的是当时验收的版本。

合并后的收尾用 `/done <编号>`，在主目录会话里调用（一个会话不能删除自己所在的目录）。
