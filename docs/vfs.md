# 工作区虚拟文件系统

## 使用

附加包工程打开后，资源浏览器默认按工程路径显示。右键资源可复制路径。工具栏的分组按钮可切换自定义分组。文件目录里的移动会更改引用，分组里的排列只影响浏览方式。

工程根目录为 `/`。路径使用正斜杠和完整扩展名。资源的游戏注册键仍然使用 `namespace:name`，重排纹理目录无需改注册键。

在方块的 `minecraft:material_instances` 中可以这样引用已经导入的纹理。

```json
{
  "*": {
    "texture": "/textures/blocks/ruby.png",
    "render_method": "opaque"
  }
}
```

物品的 `minecraft:icon` 也可填写 `/textures/items/ruby.png`。编辑器按已识别的引用字段处理路径，普通文本、注释、原版别名和外部注册 ID 保持原义。保存时会复用或分配图集键，并在同一工程事务中提交纹理绑定、图集和引用文档。缺失纹理将阻止提交。

工程脚本支持从根目录或相对当前模块导入。

```js
import { label } from "/scripts/lib/labels.js"
import { world } from "@minecraft/server"

world.afterEvents.playerSpawn.subscribe(event => {
  event.player.sendMessage(label())
})
```

把 `export function label() { return "Hello" }` 保存到 `/scripts/lib/labels.js`。两份脚本都需对所选目标可见。代码编辑器提供根路径补全，静态脚本引用可跳转。移动脚本时，引用规划器处理源文件和目标文件同时移动的情况。动态拼接的字符串不能可靠地重写。基岩端在输出时生成相对模块引用，Java 端按虚拟地址解析和编译模块。

## 工程格式

只打开 `modlattice.json` 中 `formatVersion` 为 `2` 的工程。旧格式会被拒绝，不复制、不转换、不写回。原生包通过导入操作创建新工程。

## 资源寻址

- [ProjectVfs](../electron/vfs/filesystem.ts) 按快照建立路径与文件 ID 的映射，用资源 ID 标识引用目标。虚拟目录由文件推导。撤销、重做或切换工程后按需重建索引。
- [挂载适配器](../electron/platforms/bedrock/workspace/mounts.ts) 将不同包中的同类文件分到独立目录。逻辑动画使用 `/logic/animations`，资源动画使用 `/animations`。同类多包通过 `/packs/<成员 ID>/` 区分。重名或目标不明确时拒绝操作。
- [工作区操作](../electron/vfs/workbench.ts) 只解析声明为地址的字段。公共文件清单只返回虚拟路径和身份信息。编辑器和 Agent 共用目录中的 `virtualPath`。内部原生地址供平台适配器、专用检查器和编译器使用。
- Agent 按授权范围访问资源，插件在预览和提交时校验工程会话、资源 ID、哈希和修订号。虚拟文档中的纹理路径在写入时转换为图集键，保存校验使用实际写入字节的哈希。

## 验证

运行 `npm test`，或先执行 `npm run build:electron` 再执行 `node --test validation/migration/vfs.test.cjs`。专项测试覆盖路径隔离、多包重名、拒绝旧工程、新工程重开、脚本移动及两端输出、纹理引用与撤销、Agent 索引和插件预览过期。插件测试模拟 Electron 消息端口，使用实际的 QuickJS 运行器和示例库。

运行 `npm run build` 后，可以用 `npx --no-install electron validation/migration/vfs-window.cjs` 启动隐藏窗口回归测试。测试在 `validation/.output` 下创建独立配置和工程，通过资源树搜索虚拟路径，打开方块检查器、Monaco 和脚本检查器，再从物品右键菜单启动示例插件，检查预览中的路径并应用到编辑器草稿。
