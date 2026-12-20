# ADR 0005：TypeScript 单仓多包，用 npm workspaces 和 Node 24；原型冻结在 `prototype/`；游戏框架在试验后再定

- 状态：已接受
- 日期：2026-12-19
- 关联：建仓前起草，随初始化提交进入仓库；ADR 0004（两个代理共用的运行环境）；dotfiles#11（统一升级 Node 26）

## 背景

- 设计文档第 5.1、5.2 节建议的正式版是：TypeScript 严格模式、Phaser、Vite、Vitest、Colyseus，用 pnpm workspace 单仓多包，Node 26 LTS。
- Node 的现状（官方发布日程，2026-12-19 查）：
  - Node 26 从 2026-10-28 起是 Active LTS，2029-04-30 停止支持；
  - Node 24 处于维护期，按“进入 LTS 后共支持 30 个月”的规则，支持到 2028-04 前后（推算）；
  - Node 25 起不再附带 Corepack，用 pnpm 要单独安装。
- 本机实测（2026-12-19）：
  - fnm 只装了 Node 24，默认版本也是 24；
  - 按目录自动切换版本只写在用户的 PowerShell 配置文件里，Claude 的 Bash 和 Codex 沙箱这类非交互 shell 不读它，用的永远是 fnm 的默认版本；
  - Wakarito、albion-gather-lab、okane-note 都固定在 Node 24，其中 Wakarito 和 okane-note 设了 `engine-strict=true`。
- 现有 harness 的流程脚本（`workspace.mjs` 等）都按 npm 写，例如 `npm ci`。
- pnpm 的依赖仓库默认放在 `AppData` 下，会受 MSIX 重定向影响；放到 D 盘时，F 盘上的项目又用不了硬链接，只能复制，省磁盘的好处就没了。
- 原型（ChatGPT 生成，2026-12-17）是原生 JavaScript，规则在 `game.js` 里。它还有两个用处：
  - 设计文档第 7 节阶段 1 的局域网试玩要用它；
  - 阶段 2 的完成条件是“首关相同输入回放得到相同分数”，它是检查 TypeScript 重写的标准答案（差分测试）。
- 实测（2026-12-19，在临时目录里模拟）：
  - 原型整体挪进子目录后，`check.cjs` 和 `server.cjs` 都能从仓库根目录正常运行，它们的路径都相对于自己所在的目录；
  - 但根目录的 `package.json` 声明 `"type": "module"`、子目录又没有自己的 `package.json` 时，Node 会把 `game.js` 当成 ES 模块，`check.cjs` 会失败；
  - 在子目录里放 `{"type":"commonjs"}` 后恢复正常。

## 决定

1. **语言**：TypeScript 严格模式。规则代码（`packages/core`）不引用 DOM 和渲染对象，服务器和客户端共用（沿用设计文档第 5.1 节）。
2. **包管理器**：npm workspaces，锁文件 `package-lock.json` 进仓库，安装依赖一律用 `npm ci`。
   - 幽灵依赖（用了没在 `package.json` 里声明的包）用 ESLint 规则和 TypeScript 项目引用来防止。
3. **Node 版本**：Node 24，和本机其他仓库、两个代理的非交互 shell 一致。
   - `.node-version` 写 `24`；`package.json` 的 `engines` 写 `>=24 <25`；`.npmrc` 设 `engine-strict=true`。
   - CI 用 `actions/setup-node` 的 `node-version-file: .node-version`。
4. **升级 Node 26**：不在本项目单独做。所有仓库在 2027 年内统一升级：改 fnm 的默认版本，同时更新每个仓库的 `.node-version`（dotfiles#11）。
5. **游戏框架暂不定**：Phaser（及版本）、Colyseus、Vite 在设计文档第 7 节的阶段 1 做完试验后，另写 ADR 决定。在那之前，只建和框架无关的部分：`packages/core` 的规则和测试。
6. **目录结构**：按设计文档第 5.2 节分 `apps/` 和 `packages/`，用到哪个包才建哪个包，不先建空目录。另外：
   - 设计文档移到 `docs/Tidehook-GDD.md`，以后继续修改；
   - 根目录放一份新的 `README.md`：项目介绍、怎么运行原型、设计文档和 ADR 的链接。
7. **原型冻结在 `prototype/`**：
   - 放 `index.html`、`game.js`、`server.cjs`、`check.cjs` 和原版 `README.md`，再加一个 `package.json`（`{"type":"commonjs"}`），不受根目录模块类型的影响。
   - 冻结的意思是不改原型代码。原版 README 的开头只加一行，说明设计文档已移到 `../docs/`。确实需要改原型时（例如试玩时遇到阻塞的问题），单独开 Issue。
   - 这条规则写进 `AGENTS.md`，代理钩子也会提醒。
   - Prettier 和 ESLint 都排除 `prototype/`。
   - `node prototype/check.cjs` 加进 `npm run verify` 和 CI，保证这份标准答案一直能运行。
   - TypeScript 规则用同样的输入和原型比较分数和状态（差分测试）。
   - 已知问题照原样保留，不修：设置 `HOST=127.0.0.1` 只监听本机时，服务器仍然会打印所有网卡的局域网地址。
   - 删除时机：TypeScript 规则通过差分测试、新客户端能替代局域网试玩之后，单独开 Issue 删除，Git 历史里仍然保留。

## 备选方案

| 方案                                         | 优点                                         | 缺点                                                                                  | 为什么没选                                 |
| -------------------------------------------- | -------------------------------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------ |
| pnpm workspace（设计文档的建议）             | 天然防止幽灵依赖；多个工作树可以共享依赖文件 | 要单独安装和配置；依赖仓库有 AppData 和跨盘问题；harness 脚本要改                     | 在这台机器上，好处兑现不了，代价是实打实的 |
| Node 26（当前的 Active LTS）                 | 业界新项目的常规选择；支持期更长             | 和本机默认版本、其他仓库不一致，两个代理在非交互 shell 里实际跑的是 24                | 等所有仓库统一升级                         |
| Node 26，同时改 fnm 默认版本                 | 本项目一步到位                               | 设了 `engine-strict` 的仓库可能马上装不了依赖                                         | 影响面太大，要统一安排                     |
| 原型留在根目录，等 TypeScript 版替换         | 不用挪动                                     | 根目录声明 `type: module` 后原型就跑不起来（实测）；代理分不清哪个 `game.js` 是正式的 | 边界不清楚                                 |
| 原型不进仓库，只留本机 zip 或 GitHub Release | 仓库干净                                     | CI 和差分测试用不了它                                                                 | 失去标准答案                               |
| 现在就选定 Phaser 和 Colyseus                | 早点开始写客户端                             | 还没做阶段 1 的试验，版本也没在真机上核实                                             | 先试验再决定                               |

## 后果

- 好处：
  - 不用多装工具，现有 harness 脚本直接能用。
  - 两个代理、CI 和本机其他仓库用同一个 Node 主版本。
  - 原型一直能运行，既能支撑阶段 1 的试玩，也能当重写的标准答案。
- 代价和风险：
  - 每个 Issue 工作树各有一份完整的 `node_modules`，占磁盘，`/done` 时删除。
  - 幽灵依赖要靠检查规则来防止，不是天然防止。
  - Node 24 的支持期比 26 短，要按时统一升级。
- 以后什么情况下应该重新考虑：
  - 所有仓库统一升级 Node 26 时（更新第 3 条）。
  - 依赖多到工作树的磁盘占用成为问题时，重新比较 pnpm。
  - 阶段 1 的试验结束时（第 5 条）。
  - TypeScript 规则通过差分测试、新客户端能替代局域网试玩时，删除 `prototype/`（第 7 条）。
