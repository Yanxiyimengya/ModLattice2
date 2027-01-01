# ModLattice 2

ModLattice 2 是基于 Electron、Vue 3、TypeScript 和 Lattice UI 的 Minecraft 桌面编辑器，支持基岩版工程和面向多个加载器的 Java 版内容。

## 本地启动

在仓库根目录使用 Node.js 24 和 npm。

```powershell
npm ci
npm run setup:electron
npm start
```

首次启动或源码更新后，`npm start` 会自动构建。默认使用 `vendor/lattice-ui-0.8.0.tgz`。如需与 Lattice UI 源码联调，可将其放在同级的 `LatticeUI` 目录，或设置 `LATTICE_UI_ROOT`，再执行 `npm run dev:lattice`。

## 打开工程

在主页选择包含 `modlattice.json` 的工程文件夹。首次导入原始基岩版目录时，编辑器会创建独立的 ModLattice 工程，保留原目录。之后请从最近项目重开新工程。备份时应复制整个工程目录。

- [工程格式、导入导出与命令行](docs/migration/README.md)
- [通用物品与 Java 运行环境](docs/portable-items.md) · [通用玩法脚本](docs/portable-scripts.md) · [动画状态](docs/portable-animation.md)
- [像素编辑器](docs/pixel-editor.md) · [体素建模与骨骼动画](docs/animation/voxel-editor.md) · [外部美术工作区](docs/artwork-workspace.md)
- [编辑器插件](docs/editor-plugins/usage.md) · [Agent 与 MCP](docs/AGENT.md)

通过「帮助 → 脚本 API 与教程」打开[脚本入门](docs/script-api/zh-CN/01-start.md)。在脚本中按 `Shift+F1` 查看光标处的成员、参数和平台差异。

## 构建与检查

| 命令 | 用途 |
| --- | --- |
| `npm run typecheck` | 检查 TypeScript、Vue、音频工作线程和模块边界 |
| `npm test` | 编译主进程，检查工程读写、IPC、跨平台构建和 Agent 工具契约 |
| `npm run build` | 生成 `dist-electron/` 和 `dist/` |
| `npm run package:win` | 在 Windows x64 上构建便携 ZIP，输出到 `releases/` |

本地语音模型由用户在编辑器设置中按需安装。脚本教程、语言服务声明及第三方许可随应用分发。请将截图、性能记录和临时工程放在被忽略的 `.cache/` 目录。
