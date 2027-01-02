# ModLattice 2 development

ModLattice 2 uses Electron, Vue 3, TypeScript and Lattice UI. Run these commands from the repository root with Node.js 24 and npm.

```sh
npm ci
npm run setup:electron
npm start
```

`npm start` builds the editor on first launch and rebuilds it when the source changes. The default build uses [`lattice-ui-0.8.0.tgz`](../vendor/lattice-ui-0.8.0.tgz). To work on Lattice UI alongside the editor, place its source in `../LatticeUI` or set `LATTICE_UI_ROOT` to its location, then run `npm run dev:lattice`.

For shared active items, projectile scripts, runtime diagnostics and MCP frame previews, see [跨平台交互与动画预览](interactive-items.md).

## Build and test

| Command | Result |
| --- | --- |
| `npm run typecheck` | Checks TypeScript, Vue, audio worklets and module boundaries. |
| `npm test` | Builds the main process and tests project storage, IPC, cross-platform builds and Agent tool contracts. |
| `npm run build` | Generates `dist-electron/` and `dist/`. |
| `npm run package:win` | Creates a portable ZIP in `releases/` on Windows x64. |

Language service declarations and third-party notices ship with the application. Install local speech models as needed in the editor settings. Keep temporary projects, screenshots and performance logs in `.cache/`.

## 本地开发

在仓库根目录使用 Node.js 24 和 npm，依次执行上方三条命令。首次启动或源码更新后，`npm start` 会自动构建。默认使用 `vendor/lattice-ui-0.8.0.tgz`。如需与 Lattice UI 源码联调，可将其放在同级的 `LatticeUI` 目录，或设置 `LATTICE_UI_ROOT`，再执行 `npm run dev:lattice`。

| 命令 | 用途 |
| --- | --- |
| `npm run typecheck` | 检查 TypeScript、Vue、音频工作线程和模块边界 |
| `npm test` | 编译主进程，检查项目读写、IPC、跨平台构建和 Agent 工具契约 |
| `npm run build` | 生成 `dist-electron/` 和 `dist/` |
| `npm run package:win` | 在 Windows x64 上构建便携 ZIP，输出到 `releases/` |

本地语音模型可在编辑器设置中按需安装。语言服务声明及第三方许可随应用分发。请将临时项目、截图和性能记录放在 `.cache/` 目录。
