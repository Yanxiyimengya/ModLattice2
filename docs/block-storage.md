# 从普通方块到储物容器

## 运行示例

拿到 `Storage.zip` 后，解压并用编辑器打开含有 `modlattice.json` 的 `Storage` 文件夹。示例方块 `mlstore:box` 已设为两行。也可以直接在游戏里使用编译好的示例。

- Java 版从 `mods/<加载器>-<游戏版本>/` 取出匹配的一个 `Storage.jar`，放入对应实例的 mods 目录。Fabric 需要匹配版本的 Fabric API。
- 基岩版导入 `Storage.mcaddon`，在测试世界启用对应的包。

在允许命令的测试世界执行 `/give @s mlstore:box`，放置并使用方块。下文的访问次数脚本已包含在示例中。压缩包里的 `java/`、`bedrock/` 是专项测试记录。`verification.json` 中的 `demo` 列出教程产物的校验值，和带测试逻辑的工程分开记录。

## 在自己的项目中添加组件

打开方块的属性检查器，点右上角 **＋**，搜索 **储物方块实体** 或 `modlattice:storage`。双击添加。把「容器行数」设为 2，保留「交互打开」，保存并运行。放置两个相同方块，分别存放物品，再退出并重新进入世界。

| 属性 | 默认值 | 用途 |
| --- | --- | --- |
| 容器行数 `rows` | 3 | 1 至 6 行，每行 9 格 |
| 交互打开 `open` | true | 允许玩家直接使用方块。关闭后保留数据和脚本访问 |

每个实例独立保存数据。储物组件只能加在方块的基础组件中。选择器行末的小胶囊支持悬停查看条件。使用通用作用域可同时生成多个平台的包。只面向基岩版的方块仍然可以使用原生状态、排列、材质和脚本。

## 操作

- Java 版使用原生箱子菜单。拖放、快捷转移和背包同步交给游戏处理。
- 基岩版用物品栏实体保存物品。手持物品，使用方块，在表单中点 ↓ 存入手中整组物品，点 ↑ 取回对应整组物品。需要目标物品栏有空槽。潜行交互留给游戏。表单中的槽位编号从 1 开始。
- 脚本中的槽位从 0 开始。两行容器的最后一格为 17。

## 在脚本中记录次数

在通用的 `scripts/main.ts` 中编写以下代码。主模块已有内容时合并导入和事件订阅。API 浏览器中可搜索 `blockEntities.get` 或 `BlockStorage`。输入 `box.` 可查看成员和参数。

```ts
// @modlattice common
import { world } from "@minecraft/server";
import { blockEntities } from "@modlattice/core";

world.afterEvents.playerSpawn.subscribe(event => {
    const player = event.player;
    const pos = player.location;
    const block = player.dimension.getBlock({
        x: Math.floor(pos.x),
        y: Math.floor(pos.y) - 1,
        z: Math.floor(pos.z)
    });
    if (!block) return;
    const box = blockEntities.get(block);
    if (!box) return;
    const old = box.getData("visits");
    const next = typeof old === "number" ? old + 1 : 1;
    box.setData("visits", next);
    player.sendMessage("Visits " + next);
});
```

站到储物方块顶面，退出再进入世界，观察计数。实际出生点由游戏决定。只读事件内需要修改数据时，用 `system.run` 推迟操作，并重新取得方块和组件。基岩版可另外使用原生事件及表单，Java 专用逻辑放入独立 Java 作用域脚本。

## 接口

| 成员 | 行为 |
| --- | --- |
| `blockEntities.get(block)` | 普通方块返回 `undefined`。基岩版首次访问会创建存储实体 |
| `box.size` | 当前槽位数 |
| `box.getData(key)` | 返回字符串、数字、布尔值或 `undefined` |
| `box.setData(key, value?)` | 设置一项，省略值删除。键名为 1 至 64 个英文字母、数字或 `_ . : -` |
| `box.itemId(i)` | 完整物品 ID，空槽为 `undefined`。旧版本原版物品 ID 可能不同 |
| `box.itemCount(i)` | 数量，空槽为 0 |
| `box.swapSlots(i, j)` | 交换两个完整物品堆，保留名称、附魔等信息 |

数据按实例序列化，预算为 8192 个 UTF-8 字节，不含物品。数值必须有限。超限、越界和访问已经拆除的实例会报错。跨越等待、区块卸载或方块替换后，重新调用 `get`。

```ts
if (box.itemCount(0) > 0 && box.itemCount(box.size - 1) === 0) {
    box.swapSlots(0, box.size - 1);
}
```

## 导出和适配边界

源文件的 `minecraft:block.components` 内保存以下配置。使用编辑器运行或导出以完成适配。

```json
{
    "modlattice:storage": { "rows": 2, "open": true }
}
```

- Java 的 23 个目标共用数据和槽位逻辑。1.12.2、1.13.2 由 TileEntity 适配，后续版本由 BlockEntity 适配。Java 原生界面不需要脚本 UI 模块。
- 基岩版要求目标 1.21.90 起并使用稳定 Script API 2.x。打开表单需要 `@minecraft/server-ui`。缺失的依赖在导出包内补齐，已固定的冲突依赖会阻止导出。原有脚本入口及模块保留。未使用组件和通用模块的包不加载储物脚本。
- 基岩版的存储实体与方块位置绑定。避免对它执行清除实体命令，避免移动储物方块。常规破坏和爆炸由事件处理，命令替换通过分批检查回收。同一位置连续替换成同种方块可能无法识别。原生漏斗联动、自由拖放、自定义窗口布局、跨平台存档迁移不属于本组件的通用约定。
- 修改容量或移除组件前先取出物品，备份存档。不要依赖旧实例自动缩容。
