# ModLattice 2 原生工程指南

## 新建、导入与重开

在桌面应用中选择工程文件夹。原生工程的入口是根目录下的 `modlattice.json`。首次打开原始目录时应用会尝试在同级创建“原名 (ModLattice)”。重名时递增编号，同级不可写时尝试用户选定的默认项目位置。原目录留作输入。请从最近项目重开转换后的工程，重复打开原始输入会产生另一份独立副本。

已有工程文件夹可通过“打开项目文件夹”（`Ctrl+O`）进入工作台，同时加入最近项目。重复打开同一路径会保留收藏。

收到项目压缩包时，在主页选择“从 ZIP 导入项目”，或在工作台中使用“文件 → 项目 → 从 ZIP 导入项目”（`Ctrl+I`）。应用会检查 ZIP 根目录或一层子目录中的 `modlattice.json`。预览中可以核对项目名称、文件数量和解压大小，更改解压位置并查看新目录名。确认后才会创建目录，重名时自动追加编号，只恢复工程清单和下表中的工程文件。导入后可从最近项目打开，当前工作台保持不变。

脚本编辑、专用检查器、资源选择器与三维视图继续显示熟悉的逻辑路径。工作视图是临时生成的，复制、备份或提交版本库应包含**整个原生工程根目录**。

|要找的内容|位置与处理|
|---|---|
|项目名称、身份与默认目标|`modlattice.json` 中的 `name`、`id`、`defaultProfile`|
|游戏内容与美术资源|`content/` 和 `assets/` 下的 UUID 记录。修改显示名或移动虚拟目录不要求改 UUID。|
|原始图像、声音和其他媒体|`sources/`，连同相应资产记录和导入参数一起保存。|
|平台独有信息|`extensions/<platform>/`。包含未识别的原文、格式、引用槽或二进制关联，不能当成缓存删除。|
|发布、调试与独立变体|`profiles/<id>.json`。文件名与内部 ID 一致。基岩版支持显式输出选择和按纹理资产 ID 的缩放。|
|缓存、部署凭据和工作视图|宿主数据目录，独立于工程。使用工作台的“清理构建缓存”只清理可验证的派生构建记录。不要手动清空整个宿主目录。|

保存当前文件、保存工程和撤销编辑仍由原有工作台处理。已提交的工程事务可以从编辑菜单撤销或重做。切换构建配置前先处理未保存草稿。查看问题、输出和运行日志以定位失败项。遇到外部修改冲突，先核对原生工程及未保存草稿，切勿把临时投影作为备份或强制覆盖。

### 选择运行目标

工作台的构建配置、运行配置与本机游戏安装可以分别选择。在“项目 → 运行”或顶部安装选择菜单中查看运行配置。自动模式优先采用当前平台的 `debug` 配置。选择具体配置后，菜单显示实际配置名和版本，另选发布配置不会改变该项。手动选择只在本次会话有效。

运行前先保存草稿。构建、部署或监听仍在进行时，先处理当前任务，再切换配置。运行时可单独停止日志监听，退出游戏还需要当前客户端的归属证据。`profiles/` 不保存安装目录、账户或凭据。

## 本地命令行

使用已安装项目依赖的源码工作区，在仓库根目录先编译。以下命令创建隔离副本，同时保留宿主缓存和发布文件。在 PowerShell 中运行，按提示输入原始基岩版项目目录。

```powershell
npm.cmd run build:electron
$lab = Join-Path $env:TEMP ("ModLattice-" + [guid]::NewGuid().ToString("N"))
New-Item -Path $lab -ItemType Directory | Out-Null
$project = Join-Path $lab "Project"
$hostData = Join-Path $lab "host"
$release = Join-Path $lab "Project.mcaddon"
$common = @("--project", $project, "--data-dir", $hostData)
$source = Read-Host "输入原始基岩版项目的完整路径"
node dist-electron/protocols/cli.js import @common --from $source
node dist-electron/protocols/cli.js status @common
node dist-electron/protocols/cli.js list @common
node dist-electron/protocols/cli.js validate @common --profile release
node dist-electron/protocols/cli.js build @common --profile release
node dist-electron/protocols/cli.js export @common --profile release --output $release
```

输出文件必须新建在工程之外。`rebuild` 强制重建，`read --path <逻辑路径>` 读取文档和修订摘要。使用 `save` 时必须提供 `--path`、`--expected` 和 `--text-file`。运行会话、写权限和可用命令见 `node dist-electron/protocols/cli.js --help`。同一次交互式 `session` 可以保留审阅、撤销栈和事件游标。

## 外部 MCP 与内置 Agent

MCP 客户端使用本机 Node 运行 `dist-electron/protocols/mcp.js`，第一项参数为脚本的绝对路径。随后传入 `--project` 和原生工程的绝对路径、`--data-dir` 和独立宿主目录路径。通过标准输入输出发送逐行 JSON-RPC。初始化后调用 `tools/list` 获取实际可用的操作及参数。默认只读。若明确授予写入或导出，宿主启动参数用 `--allow-write <单个逻辑路径>` 或 `--output <指定新文件>` 限定。客户端不能替换项目根或把配置写成任意系统命令。内置 Agent 使用工作台的当前会话和草稿，批量提交、外部工具及删除依然受各自权限和审阅约束。
