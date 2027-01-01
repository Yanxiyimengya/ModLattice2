# 编辑器插件 · API 1

## 试用

在「项目资源」右键单个物品，选择「堆叠上限 ≤ 16」。内置命令 `demo.stack` 引用 `demo.rules` 提供的 `@demo/rules`。若当前堆叠量高于 16，预览会列出文件和新旧值。点击「应用到草稿」，用 `Ctrl+Z` 撤销、`Ctrl+Y` 重做、`Ctrl+S` 保存。数值已满足规则时不会产生新历史。

在「编辑器设置 → 常规 → 插件」点右上角 **＋**，分别选择下面两个文件夹。安装后打开各自右侧的开关。

| 选择的文件夹 | 作用 |
| --- | --- |
| [example/limits](example/limits/) | 提供 `@example/limits`，导出 [cap](example/limits/limits.js) 函数。 |
| [example/dozen](example/dozen/) | 用 [command.js](example/dozen/command.js) 调用该库，将上限约束到 12。 |

同时启用多个命令时，右键「插件 → 堆叠上限 ≤ 12」。只有一个命令时，命令直接出现在右键菜单中。停用或卸载依赖库会隐藏相关命令。再次启用符合版本要求的库会恢复命令。

安装时复制清单和声明的 JS 文件，存放在当前用户数据目录的 `editor-plugins.json`。启用状态跨项目和重启保留。两个内置示例默认开启，可以停用。外部插件默认关闭，启用前请核对来源及源码。修改源码后需先卸载旧版再安装。卸载仅移除安装副本，原始文件和已编辑的工程保持不变。

## 编写自己的插件

复制这两个文件夹，修改插件 ID、库名和依赖。每个文件夹有一个 `plugin.json`，入口使用同层的 UTF-8 `.js` 文件。参阅[库清单](example/limits/plugin.json)和[命令清单](example/dozen/plugin.json)。

- `api` 固定为 1。`id` 以小写英文字母开头，可用小写字母、数字、点、横线、下划线，最长 64 个字符。`version` 为三段数字。每个插件 ID 只安装一个版本。
- `contributes.libraries` 用 `specifier` 和 `entry` 公开 ES 模块。`imports` 把每个导入名锁到 `provider` 和准确的 `version`。依赖库也可声明依赖。缺失、禁用、版本不符或循环依赖会阻止相关命令运行。
- 同一个包可以同时提供库与命令。包内通过公开名或 `./文件名.js` 引用已声明的库，无须把自己列入 `imports`。跨包只能引用已绑定的公开名。
- `contributes.commands` 中的 `id` 在包内唯一。`title` 用于菜单和预览。当前只支持 `when.kind` 为 `item`。命令需声明 `item.readStackSize` 和 `item.suggestStackSize` 两项权限。
- 入口导出同步函数 `run({ maxStackSize })`。返回 `null` 表示无需修改，或返回 `{ kind: 'item.setMaxStackSize', value: 12 }`。值须是 1 到 64 的整数并满足物品版本规则。目标由编辑器绑定，不能返回路径、资源 ID 或其他字段。
- 每个命令在独立子进程的 QuickJS 中运行，只收到堆叠上限。无 Node、DOM、网络或工程文件接口。仅加载声明的模块，第三方依赖需事先打包。JS 堆上限 16 MiB，执行预算 500 毫秒，进程超时 4 秒。单个入口至多 256 KiB，单包 JS 合计至多 512 KiB。
- 预览凭证有效期两分钟，只能使用一次。切换文档、修改草稿、磁盘冲突、工程修订变化或更新插件设置后需重新运行。

当前扩展点用于编辑器里的物品操作。游戏脚本无法直接导入这些模块。
