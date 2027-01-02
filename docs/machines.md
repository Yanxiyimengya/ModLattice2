# 加工机

打开方块检查器，点右上角 **＋**，搜索 **加工机** 或 `modlattice:machine` 并双击。普通储物组件和加工机共用一个方块实体，二者选其一。在已有世界里改动组件或槽位之前，请先取出物品并备份存档。

## 配方和布局

1. 将「间隔」设为 2，「储能上限」设为 100，「每步充能」设为 3，打开「交互打开」。
2. 点「配方与界面」旁的图层按钮。输入 `minecraft:apple` × 3，输出 `minecraft:gold_ingot` × 2，步数 20，每步耗能 3。面板下方显示当前行的总 Tick 数与总耗能。用 ＋ 新增其他输入物品的配方。
3. 在 9×3 网格内拖放输入、输出、进度和能量图标，或依次点击图标与目标格。占用的格子会互换。设置标题并确认，保存方块。
4. 使用通用作用域，选择运行目标。放置机器并投入 3 个苹果。正常每秒 20 Tick 时，40 Tick 约为 2 秒。每轮共消耗 60 能量。

示例包 `Machine.zip` 中的工程位于 `Storage/`，方块 ID 为 `mlstore:box`。在允许命令的世界使用 `/give @s mlstore:box`。也可以直接导入 `Machine.mcaddon`，或取出 `mods/<加载器>-<版本>/Machine.jar` 放进对应 Java 实例。Fabric 实例同时需要匹配的 Fabric API。示例包和储物教程使用相同命名空间，请分开运行。

## 面板操作

- Java 版按设计网格打开原生容器，空白的两个格子放原料、取产物。时钟表示进度，红石表示能量。数量按 1 到 64 缩放，悬停看实际值与运行状态。装饰格不进入库存。可以用 Shift 快捷放入匹配材料。
- 基岩版以原生表单呈现。按网格从上到下、从左到右决定指标和操作各自的顺序。↓ 存入手持的完整物品堆，↩ 取回原料，↑ 取出产物，↻ 刷新状态。取回物品需要背包有空格。打开的表单是快照，机器继续加工。
- 「交互打开」只控制玩家界面。脚本可独立启停机器。关闭自动充能时将「每步充能」设为 0，用脚本供能。

## 在通用脚本中供能

在 `scripts/main.ts` 中添加以下代码。示例给玩家脚下的机器充能。API 浏览器搜索 `Machine`。变量 `machine` 后输入句点查看成员。

```ts
// @modlattice common
import { world, system } from "@minecraft/server";
import { blockEntities } from "@modlattice/core";

system.runInterval(() => {
    for (const player of world.getAllPlayers()) {
        const p = player.location;
        const block = player.dimension.getBlock({
            x: Math.floor(p.x), y: Math.floor(p.y) - 1, z: Math.floor(p.z)
        });
        if (!block) continue;
        const box = blockEntities.get(block);
        if (!box) continue;
        const machine = box.machine;
        if (!machine || !machine.enabled) continue;
        if (machine.energy < machine.capacity) machine.addEnergy(5);
    }
}, 20);
```

| API | 行为 |
| --- | --- |
| `box.machine` | 获取当前机器，普通储物箱返回 `undefined` |
| `inputSlot`、`outputSlot` | 真实库存格号，从 0 开始。用 `box.itemId(i)`、`box.itemCount(i)` 读取 |
| `progress`、`duration` | 完成步数和当前配方总步数。空闲时为 0 |
| `energy`、`capacity` | 当前内部能量与上限 |
| `state` | `idle` 等待原料，`working` 加工中，`starved` 缺能，`blocked` 输出受阻，`paused` 已暂停 |
| `enabled`、`setEnabled(on)` | 读取开关，暂停或恢复加工和自动充能。暂停保留进度 |
| `addEnergy(amount)` | 接收 0 至 2147483647 的整数，返回实际充入量 |

## 配置与运行规则

```json
{
  "modlattice:machine": {
    "title": "ML Press",
    "open": true,
    "interval": 2,
    "capacity": 100,
    "generation": 3,
    "layout": { "input": 10, "progress": 13, "output": 16, "energy": 22 },
    "recipes": [
      { "input": "minecraft:apple", "take": 3, "output": "minecraft:gold_ingot", "give": 2, "steps": 20, "cost": 3 }
    ]
  }
}
```

- 每个加载中的实例独立运行，每隔 `interval` 个游戏 Tick 进行一步。先充能，再匹配输入 ID 与数量、检查输出容量，最后扣除本步能量。仅在最后一步消耗原料并写入产物。输出不匹配或缺能时保留进度。失去匹配输入或更换配方时进度重置。
- 每台机器支持 1 至 64 条单输入、单输出配方。每种输入 ID 只能有一条。数量 1 至 64，仍需遵守游戏物品的实际堆叠上限。输入按 ID 匹配，不继承名称或附魔。目标版本必须有对应物品。无效产物会阻塞加工。
- `interval` 为 1 至 1200，`steps` 为 1 至 1000000，`capacity` 为 1 至 100000000，`generation` 和 `cost` 均为 0 至容量的整数。内部能量、开关和已完成步数分别持久化。没有离线补算。跨区块重载或替换方块后请重新获取实例。
- 机器禁止用 `box.swapSlots` 绕过角色限制。基岩版需要 1.21.90+ 和 Script API 2.x。玩家放置时会初始化存储实体。用命令或结构生成时，请在区块加载后调用一次 `blockEntities.get(block)`。避免移动机器、清理其附属实体或在原位置瞬间替换同种方块。
- 通用功能提供内部能量、单物品配方和四个可排布的控件。外部能源网络、按面物流、多原料合成、像素级窗口与自定义控件需要各自的平台适配。基岩原生脚本和组件仍可独立使用。
