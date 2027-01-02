# ModLattice 2

<div align="center">

<img src="/src/start/mark.svg" width="144" alt="ModLattice 2" />

**用于制作 Minecraft 基岩版附加包和 Java 版模组的桌面编辑器**

简体中文 | [English](/docs/README_en.md) | [日本語](/docs/README_ja.md) | [Español](/docs/README_es.md) | [العربية](/docs/README_ar.md)

[![GitHub Stars](https://img.shields.io/github/stars/Yanxiyimengya/ModLattice2?style=flat&logo=github&label=Stars)](https://github.com/Yanxiyimengya/ModLattice2/stargazers)
[![Bilibili](https://img.shields.io/badge/Bilibili-烟汐忆梦_YM-FF8800.svg?style=flat-square)](https://space.bilibili.com/481430814)

</div>

ModLattice 2 是一款模组编辑器，它可以编辑制作 Minecraft 物品、方块和实体，以及它们的贴图、模型和脚本。编辑器会为各个目标平台生成文件并检查兼容性。

同时，本项目也支持原生 MCP ，允许外部 Agent 调用并操作编辑器开发。

## 快速开始

1. 安装 Node.js 24，在本仓库根目录依次执行 `npm ci`、`npm run setup:electron` 和 [`npm start`](/docs/development.md)。首次启动时会自动构建编辑器。
2. 在主页选择 **新建项目**，填写项目名称、命名空间和目标位置。要打开已有项目，请选择 **打开项目文件夹**，并选中包含 `modlattice.json` 的目录。
3. 在 **项目资源** 中新建物品，在 **检查器** 中配置组件。保存后，选择 **项目 → 导出包…**，指定目标平台。

## 示例

将基岩版模型（`.geo.json`）、PNG 贴图和动画文件（`.animation.json`）拖入 **项目资源**。打开动画，在时间轴上方选择片段。按 **空格键** 播放或暂停，拖动播放头可查看任意时刻的姿势。下图展示了苔灯灵鹿（Mosslight）的待机动画 `idle`。

![ModLattice 2 中的苔灯灵鹿及其待机动画轨道](/docs/assets/mosslight_zh.png)

## 格式支持

- **基岩版** — 行为包、资源包、附加包、世界和世界模板（`.mcpack`、`.mcaddon`、`.mcworld`、`.mctemplate`）。
- **Java 版** — [选择游戏版本并导出 JAR](docs/java-versions.md)。按游戏版本提供 23 个导出目标，覆盖 Forge 1.12.2 起、Fabric 1.14.4 起和 NeoForge 1.20.1 起的选定版本。旧版可用功能和实测范围见兼容表。
- **储物方块** — [配置容器、存取数据和交换槽位](docs/block-storage.md)。
- **加工机** — [设置加工配方、Tick、进度、能量与可视化界面](docs/machines.md)。
- **模型与动画** — 基岩版几何模型、骨骼关键帧和动画控制器。
- **贴图与音频** — 支持导入 PNG、TGA、JPEG、WebP、OGG 和 WAV 文件。
- **脚本** — 支持 JavaScript 和 TypeScript。在脚本编辑器中按 **Shift+F1**，可查看光标处成员的参数和平台支持情况。

## 捐赠

如果你愿意支持项目开发，欢迎访问[捐赠页面](https://github.com/Yanxiyimengya/Donate)。
