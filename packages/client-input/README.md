# 首关同屏输入

`@tidehook/client-input` 把键盘与触点事件转换成 `@tidehook/core` 的有序动作。每个同屏游戏创建一个实例。模块不注册监听器，不访问存储，也不推进时钟。运行 `npm run test:input` 验证转换和规则核心的衔接。

## 接入示例

假定 `preferences` 为设置模块校验后的当前偏好，改键时替换该变量。`playfield` 为实际可玩区域，不含黑边、设置和其他界面控件。以下处理函数由场景在进入时绑定，退出时解绑。

```ts
import { createLocalInput } from '@tidehook/client-input';
import { init, stepLocalRound } from '@tidehook/core';

const input = createLocalInput(() => preferences.keys);
let game = init();

function onKeyDown(event: KeyboardEvent) {
  if (input.keyDown(event)) event.preventDefault();
}

function onPointerDown(event: PointerEvent) {
  if (input.pointerDown(event, playfield.getBoundingClientRect())) {
    playfield.setPointerCapture(event.pointerId);
  }
}

function onPointerUp(event: PointerEvent) {
  input.pointerUp(event.pointerId);
}

function onPointerCancel(event: PointerEvent) {
  input.pointerCancel(event.pointerId);
}

function tick() {
  game = stepLocalRound(game, input.drain());
}
```

- 只转发游戏输入。键盘使用物理键码，默认 F/J 分别发射，Enter 开始或重试。已绑定键长按时仍返回 true，供宿主阻止浏览器滚动，但只在首次按下时排队。每次按键重新读取绑定，已排队的动作仍归原玩家。
- 游戏区用 CSS 像素计算，左上边界计入，右下边界排除，正中线归右侧。独立处理每个触点，不过滤第二指。游戏区可设置 `touch-action: none`，避免浏览器滚动接管手势。
- 只在按下时排队，不转发移动事件。快速按下再抬起保留一次发射。取消只撤回该触点尚未消费的动作。
- 打开和关闭设置时分别调用 `input.setBlocked('settings', true)` 和 `input.setBlocked('settings', false)`。失焦和恢复对 `'blur'` 做同样处理。阻止输入会清空队列和触点，两项都解除后才接收新操作。暂停时钟由场景负责。
- 每个实际推进的逻辑帧调用一次 `tick()`。仅渲染、没有推进逻辑帧时不调用 `drain()`，以免丢失输入。
