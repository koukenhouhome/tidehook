# 潮汐矿湾 · Tidehook

固定两人合作的横屏摆钩游戏：两台卷扬机，一颗要两人合拉的矿心。个人开发项目，先做网页版（ADR 0001）。

## 现状

正在按 [ADR 0001](docs/adr/0001-positioning-scope-and-milestones.md) 推进 `v0.1 规则核心`。[规则包](packages/core/src/index.ts) 已实现首关初始化、双钩摆动、发射和首次命中预测。完整一局仍需使用冻结的原型（`prototype/`）。

## 验证规则核心

在仓库根目录使用 Node.js 24 运行以下命令。

```powershell
npm ci
npm run test:core
npm run verify
```

`test:core` 用 Vitest 将相同输入交给规则包和原型，比较两者的状态和预测结果。`verify` 还会运行 ESLint、TypeScript 类型检查、流程脚本测试和原型自检。

## 试玩原型

原型只用浏览器和 Node.js 的内置功能，不需要安装依赖。详细说明见 [prototype/README.md](prototype/README.md)。

- 同屏双人：用浏览器直接打开 `prototype/index.html`，左边按 F，右边按 J。
- 局域网双人：在仓库根目录运行 `node prototype/server.cjs`，按终端里打印的地址打开。只在可信的家庭网络里使用。
- 规则检查和模拟：`node prototype/check.cjs`。

## 文档

- [设计文档](docs/Tidehook-GDD.md)：玩法、数值、技术方案和开发计划。
- [架构决定记录（ADR）](docs/adr/README.md)：已经做出的长期决定，以及还没决定的事项。

## 权利声明

保留所有权利（All rights reserved）。本仓库公开只是为了展示，不授予复制、修改或分发的许可（ADR 0002）。
