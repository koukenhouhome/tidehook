# 潮汐矿湾 · Tidehook

固定两人合作的横屏摆钩游戏：两台卷扬机，一颗要两人合拉的矿心。个人开发项目，优先面向日本 LINE MINI App（ADR 0006）。

## 现状

`v0.1 规则核心` 已完成。当前按 [ADR 0006](docs/adr/0006-line-first.md) 推进 LINE 01 · 日本版接入验证。同屏试玩使用冻结的原型，独立试验页使用固定双人输入测试渲染。

## 同屏双人航程

在仓库根目录运行 `npm run trial -- --host 127.0.0.1`，在浏览器打开终端中 Vite 地址的 `/voyage.html`。默认三关，可选完整十关。左边按 F，右边按 J，触控时点画面各自半边。按 Enter 或点按钮开局，结算后可重试或继续。切换航程会重新从第一关出发。

## 双人联机航程

在两个终端分别运行 `npm run server` 和 `npm run client -- --host 127.0.0.1 --port 18060`，用两个浏览器窗口打开 <http://127.0.0.1:18060/>。一人建房，另一人输入房间码，都准备后同时起摆，点画面或按 F、J、空格键出自己的钩。用法和校时原理见[联机客户端说明](apps/client/README.md)。

## Phaser 单场景试验

在仓库根目录使用 Node.js 24 构建并预览。

```powershell
npm ci
npm run build:trial
npm run preview:trial -- --host 127.0.0.1 --port 18020 --strictPort
```

打开 <http://127.0.0.1:18020/>，点击“开始试验”，保持页面在前台直到显示“结算一致”。[试验说明](apps/phaser-trial/README.md) 包含跨设备复测方法、指标口径和记录模板。试玩操作见下方“试玩原型”。

## 航程设置与摆速

在 `/voyage.html` 点齿轮或按 Esc 暂停，调整两人键位、摆速、语言、全屏与声音偏好。准备阶段选择 0.8×、1.0×、1.2×，双钩摆动周期分别为 4.5、3.6、3 秒。局中修改从重试或进入下一关起生效。画面顶部显示当前倍率。声音偏好待音频接入后使用。

## 游戏设置预览

运行 `npm run settings` 可打开独立设置面板，查看双人键位、声音偏好、全屏与三种界面语言。详细使用方法见[设置预览说明](apps/settings-preview/README.md)。

## 同屏首关输入

运行 `npm run test:input` 可验证改键、双指触控、设置与失焦时的输入拦截，以及双钩同帧发射。详见[输入接口示例](packages/client-input/README.md)。

## 验证规则核心

在仓库根目录使用 Node.js 24 运行以下命令。

```powershell
npm ci
npm run test:core
npm run verify
```

`test:core` 用 Vitest 将相同输入交给规则包和原型，逐帧比较完整状态。测试覆盖 `prototype/check.cjs` 的 8 个场景、收工边界、版本化回放和 1,000 局固定种子差分。`verify` 还会运行 ESLint、TypeScript 类型检查、流程脚本测试和原型自检。

## 推进一局

`init()` 创建准备中的首关。开始时将 `mode` 设为 `'play'`，每帧先处理两名玩家的发射输入，再调用一次 `step(game, 1 / 60)`。它已包含摆动更新，勿在同一帧重复调用 `advanceAiming`。倒计时归零后，继续推进到 `mode` 变为 `'done'`，等待已锁住的物件入账。

下面的示例在仓库根目录运行。左右玩家分别每隔 43 帧和 61 帧尝试发射一次，最后输出团队得分和通关结果。

```powershell
node --input-type=module -e "
import { init, fire, step, goal } from '@tidehook/core';
const game = init();
game.mode = 'play';
for (let frame = 0; game.mode !== 'done'; frame++) {
  if (frame % 43 === 0) fire(game, 0);
  if (frame % 61 === 0) fire(game, 1);
  step(game, 1 / 60);
}
console.log({ score: game.score, passed: game.score >= goal });
"
```

### 同屏对局操作

客户端每个逻辑帧调用一次 `stepLocalRound(game, actions)`，并保存返回值。准备阶段传入空数组即可推进摆动。以下示例从同一帧开始对局并发射双钩。

```ts
import { init, stepLocalRound } from '@tidehook/core';

let game = init();
game = stepLocalRound(game, [
  { type: 'start' },
  { type: 'fire', player: 0 },
  { type: 'fire', player: 1 },
]);
```

动作按数组顺序应用。进行中或收工时重复开始无效。结算后传入 `{ type: 'start' }` 会返回新对局。调用方负责将键盘或触控事件转换为动作。

### 读取首关结算

用 `getFirstRoundResult(game)` 查询结算结果。准备中、对局中或收工时返回 `undefined`。终局结果包含团队得分、配额、奖章、合拉次数及按左、右顺序排列的出钩与命中数。2,200 分为铜章，2,500 分为银章，2,800 分为金章。

```ts
import { getFirstRoundResult, playReplay } from '@tidehook/core';

const game = playReplay({
  version: 1,
  readyFrames: 0,
  inputs: [{ frame: 0, player: 0 }],
});
const result = getFirstRoundResult(game);
console.log(result?.score, result?.players[0].hits); // 80 1
```

### 从浏览器时间推进逻辑帧

`createFixedStepClock()` 接受同一单调时钟的毫秒时间戳，例如 `performance.now()`，返回自第一次采样以来的累计 60 Hz 目标帧数。客户端维护已推进的帧数，每次更新补算到目标帧。

```ts
import { createFixedStepClock } from '@tidehook/core';

const clock = createFixedStepClock();
clock.update(1000); // 0
clock.update(1010); // 0
clock.suspend();
clock.update(5000); // 0
clock.update(5007); // 1
```

页面隐藏或暂停时调用 `suspend()`。下一次采样跳过暂停间隔，之前累计不足一帧的时间仍会保留。前台慢帧会保留经过的时间，供客户端补算。

## 回放首关

`playReplay` 接受可用 JSON 保存的 `ReplayV1` 记录，每次从独立的首关初始状态开始，返回结算后的游戏状态。在仓库根目录用 Node.js 24 运行下面的示例，两次都应得到 260 分。

```powershell
node --input-type=module -e "
import { playReplay } from '@tidehook/core';
const saved = JSON.stringify({
  version: 1,
  readyFrames: 22,
  inputs: [{ frame: 0, player: 0 }]
});
const replay = JSON.parse(saved);
console.log(playReplay(replay).score, playReplay(replay).score);
"
```

- `version` 表示回放格式。每步 1/60 秒，`readyFrames` 记录开局前已经摆动了多少帧。省略这段等待会改变开局角度，示例中改成 0 就只得 80 分。
- 同步播放默认允许最多 216,000 帧准备时间（1 小时），超出时会在第一帧前抛出 `RangeError`。对已确认的长记录，可用 `playReplay(replay, undefined, { maxReadyFrames: 432000 })` 将本次上限调到 2 小时。上限必须是非负安全整数，写入回放 JSON 不会改变上限。
- `inputs` 按 `frame` 从小到大排列，帧号从开局的 0 开始，必须是非负安全整数。每条记录表示一次发射尝试，`player` 为 0（左）或 1（右）。同帧按数组顺序处理，再推进一帧。忙碌时的按键也要记录，由规则决定是否接受。
- 省略没有按键的帧。最后一次按键后继续推进到 `done`，之后的按键不再生效。播放前会检查整份记录，未知版本、乱序、错误帧号或玩家编号都会报错。
- 可用 `playReplay(replay, (game, frame) => { ... })` 逐帧观察。准备帧编号从 `-readyFrames` 到 `-1`。回调收到每帧结束时的同一个游戏对象，请勿修改，保留快照时先复制。

`initLevel(1)` 按编号初始化首关，`initLevel(1, 1)` 指定布局版本。新版回放使用 `version: 2`、`levelId: 1` 和 `levelVersion: 1`，使用下例相同的准备帧和输入也会得到 260 分。旧版 `ReplayV1` 固定使用首关的原始布局。

### 记录同屏回放

需要录制时，创建一个 `createLocalReplayRecorder()`，用它的 `advance(actions)` 代替直接调用 `stepLocalRound`。每次调用推进一个逻辑帧，返回独立的状态快照供读取和绘制。结算后 `exportReplay()` 返回可用 JSON 保存的 `ReplayV1`。重开时请先导出上一局。

```ts
import { createLocalReplayRecorder, playReplay } from '@tidehook/core';

const recorder = createLocalReplayRecorder();
recorder.advance(); // One ready frame
let game = recorder.advance([{ type: 'start' }, { type: 'fire', player: 0 }]);
while (game.mode !== 'done') game = recorder.advance();
const replay = recorder.exportReplay();
if (replay) console.log(playReplay(replay).score); // 80
```

记录只保存在内存中。准备时间超过播放器默认上限时，回放调用需显式调高 `maxReadyFrames`。

## 复现差分测试

`npm run verify` 会运行 [1,000 局差分测试](packages/core/test/differential.test.ts)。每局使用独立种子，首局为 12345，之后每局递增 104729。原型读取每帧双人按键，规则包读取回放记录。测试逐帧核对完整状态，包括准备和收工阶段，并在结束时核对分数。

出现差异时，按失败信息里的局次、种子和帧号定位。下面的命令只复现第 1 局，复现其他局时替换引号内的局次和种子。

```powershell
npm run test:core -- -t "round 1 seed 12345"
```

## 试玩原型

原型只用浏览器和 Node.js 的内置功能，不需要安装依赖。详细说明见 [prototype/README.md](prototype/README.md)。

- 同屏双人：用浏览器直接打开 `prototype/index.html`，左边按 F，右边按 J。
- 局域网双人：在仓库根目录运行 `node prototype/server.cjs`，按终端里打印的地址打开。只在可信的家庭网络里使用。
- 规则检查和模拟：`node prototype/check.cjs`。

## 首轮真人试玩

先阅读[主持与匿名记录指南](docs/playtest/README.md)，打印[双人观察表](docs/playtest/sheet.html)。取得双方同意后，按 5 对、每对至多 3 局观察。在仓库外的 TSV 副本录入，用 Node 24 离线生成汇总。先在仓库根目录运行 `node scripts/playtest.mjs --demo` 查看合成示例。

## 文档

- [设计文档](docs/Tidehook-GDD.md)：玩法、数值、技术方案和开发计划。
- [架构决定记录（ADR）](docs/adr/README.md)：已经做出的长期决定，以及还没决定的事项。

## 权利声明

保留所有权利（All rights reserved）。本仓库公开只是为了展示，不授予复制、修改或分发的许可（ADR 0002）。
