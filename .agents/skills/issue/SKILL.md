---
name: issue
description: 按本仓库的 Issue 表单创建或更新 Issue（缺陷、功能、任务）。用法：/issue <要记录的问题或需求>，或 /issue <编号> 更新已有 Issue
argument-hint: <问题或需求 | Issue 编号>
---

要记录或更新的内容：$ARGUMENTS

两个代理共用这份技能（正本在 `.agents/skills/`，`.claude/skills/` 是 `npm run sync:skills` 生成的副本，只改正本；ADR 0004 第 3 条）。Claude Code 里用 `/issue` 调用，上一行的占位符会换成调用时写的参数；Codex 里用 `$issue` 调用，参数就是用户写在技能名后面的内容。文中的 `/issue`、`/start`、`/pr`、`/done` 在 Codex 里是 `$issue`、`$start`、`$pr`、`$done`；“会话”在 Codex 里是“线程”。只有一个代理能做的步骤单列小节。

流程和约定以 `docs/WORKFLOW.md` 为准，本技能只说明操作步骤。

## 创建

1. **判断类型和模块**：缺陷、功能，或任务（文档、重构、测试、维护）；模块为 `core`、`client`、`server`、`protocol`、`content`、`platform`、`prototype` 中的一个或多个（含义见 `docs/WORKFLOW.md` 的“标签”）。改流程、技能、钩子、仓库工具的任务不属于任何模块。
2. **读取对应的表单**：`.github/ISSUE_TEMPLATE/1-bug.yml`、`2-feature.yml` 或 `3-task.yml`。不要凭记忆写结构。
3. **按表单生成正文**：每个字段写成 `### <label>`，顺序与表单一致，和网页提交后的样子相同。
   - 复选框字段写成 `- [ ] <选项>`；
   - “验收标准”从 1 开始编号：`- [ ] 1. …`、`- [ ] 2. …`。PR 的验收条目会用“（标准 N）”指向这些编号；
   - 有默认值（`value`）的字段，暂时没有新内容就保留默认值；
   - 选填字段没有内容时写“无（原因）”，不要硬凑内容。
4. **缺陷要先复现**：
   - 能复现的，先按步骤实际复现一次，再写“复现步骤”，需要命令时给出可以直接复制的 PowerShell 命令；
   - “环境”按表单写明提交号、运行方式、浏览器、系统、输入方式和画面尺寸；不写具体到型号的个人设备（ADR 0002 第 3 条）；
   - 日志里不能出现密钥、令牌、账号信息和真实邮箱（ADR 0002 第 3 条）；本机绝对路径可以保留在文字里（ADR 0002 第 5 条）。
5. **现状和调查结论**：功能、任务写“现状”，缺陷写“调查结论”。读代码确认，分开写“已验证”（附依据：哪个文件哪一行）和“推测”。
6. **复现截图**（按情况，不强制；规则见 `docs/WORKFLOW.md` 第 3 节“截图和证据”）：
   - 现象在画面上看得见时：用浏览器面板截一张，或者用用户提供的截图；
   - 规则或联机逻辑的问题、画面上看不出的，不截，在“证据”或“现状”里写“无（原因：……）”，改附回放文件名、测试名或日志片段。
7. **上传截图**（Wakarito ADR 0032）：截图直接从它所在的位置用 `--attach` 上传，不用复制到别处：
   - 正文里写成 `![说明](./x.png)`，在正文草稿所在的目录运行 `gh`（`--body-file` 里的路径相对于草稿所在目录）；上传后路径会被换成 `https://github.com/user-attachments/assets/<id>`；
   - 草稿在仓库外的临时目录时，`gh` 推断不出仓库：命令都加 `--repo koukenhouhome/tidehook`；
   - `--attach` 只替换上传的正文，不改本地草稿。上传后先取回正文：`gh issue view <编号> --repo koukenhouhome/tidehook --json body --jq .body > <草稿>`（UTF-8），再运行 `node scripts/evidence-md.mjs link <草稿>` 把图片包成 `[![说明](地址)](地址)`（点击能打开原图），最后用 `gh issue edit <编号> --repo koukenhouhome/tidehook --body-file <草稿>` 写回；
   - 注明来源（浏览器截屏：提交号 / 用户提供 / 录像帧）。本仓库是公开仓库：截图里不能有密钥、令牌、账号信息和能指认个人的内容（试玩参与者的画面和声音也不行，ADR 0001 第 7 条）；附件不进仓库。
8. **里程碑**：产品类 Issue（功能、缺陷，以及属于某个版本的文档、测试）创建时设置里程碑；流程类 Issue（改流程、技能、钩子、仓库工具的维护）不设。含义见 `docs/WORKFLOW.md`。
   - 先查现有里程碑：`gh api 'repos/{owner}/{repo}/milestones' --jq '.[].title'`。按 ADR 0006 选择 LINE 01 · 日本版接入验证 → LINE 02 · 好友双人房 → LINE 03 · 双人航程体验 → LINE 04 · 日本区首测与发布准备 中的一项。先用 gh issue list --state all --search 结合关键词查重，旧任务保留原归属，不重复建单或新建里程碑；
   - 产品类 Issue 至少要对应所属里程碑的一条完成条件（ADR 0006 第 3 条），在“背景与目标”里写明是哪一条；
   - 拿不准属于哪一个里程碑、或算不算流程类时，问用户，不要猜。
9. **标题**：`【类型】模块：详细描述`，写到半年后只看标题也能想起是什么事。
10. **语言**：中文正文，技术术语按全局规则标注；区分“已验证（附依据）”“推测”“建议”。
11. **核对账号后创建**：

```powershell
gh api user --jq .login   # must be koukenhouhome (ADR 0002), otherwise stop and tell the user
gh issue create --title "<标题>" --body-file <草稿文件> --label "type:<type>" --label "area:<area>" --milestone "<里程碑名>"   # omit --milestone for process issues
```

类型标签：缺陷 `type:bug`、功能 `type:feature`、文档 `type:docs`、重构 `type:refactor`、测试 `type:test`、维护 `type:chore`。模块标签：`area:core`、`area:client`、`area:server`、`area:protocol`、`area:content`、`area:platform`、`area:prototype`。
有截图时加 `--attach <图片>`（每张一个，按第 7 步）。草稿文件放在会话的临时目录（这时还没有工作树，没有 `.work/`），用 UTF-8 保存。创建时不指派负责人，开始处理时再指派。

用户调用 `/issue` 就是同意创建。如果是你在工作中自己发现的新问题，先问用户是否要建 Issue。

## 更新（调查、选项、决定）

1. 读取当前正文：`gh issue view <编号> --json body --jq .body`。
2. 只修改对应字段，保留其他内容，再用 `gh issue edit <编号> --body-file <文件>` 写回；新增截图时加 `--attach`（按创建的第 7 步）。
   - 验收标准已有的编号不改：新增的接着往后编，不再需要的用删除线标出并注明原因，不重新编号；
   - 验收标准还没有编号的旧 Issue，按原顺序补上编号。
3. 里程碑有变化时用 `gh issue edit <编号> --milestone "<名称>"`（去掉用 `--remove-milestone`），并在评论里写明原因。
4. 另发一条简短评论说明改了什么，例如“已补充调查结论和方案选项，等待决定”，让时间线上留下记录。
5. 方案选项写好、等用户选择时加标签 `status:needs-decision`；用户决定后去掉该标签，把决定和理由写进“决定”字段。影响长期架构的决定另写 ADR（`docs/adr/`，规则见 `docs/adr/README.md`）。
