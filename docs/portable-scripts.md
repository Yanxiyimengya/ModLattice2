# 通用玩法脚本

在编辑器「帮助 → 脚本 API 与教程」中按类型和平台查找成员。在脚本中将光标放在成员名上按 `Shift+F1`。浏览器会读取当前工程的 SDK 设置，显示参数、可用选项、事件字段与平台差异。参阅 [入门示例](script-api/zh-CN/01-start.md)、[本地 Markdown 教程](script-api/zh-CN/09-authoring.md)。

## 如何选平台

在工程里创建通用脚本，使用 `@minecraft/server` 的命名导入。基岩版按工程锁定的官方 SDK 编译，保留原生事件、模块和 UI。Java 1.21.4 的 Fabric、Forge、NeoForge 使用脚本运行时 1.6.4。通用表单可从 `@minecraft/server-ui` 导入。超出桥接范围的原生功能请放在基岩版专属脚本。Java 专属扩展也放在对应平台的独立脚本中。

下面是通用脚本的例子。玩家带有 `visitor` 标签时，取消对指定方块的挖掘，在后续可写阶段显示消息。工程中需要有 `garden:plant`，可替换为实际 ID。

```ts
import { world, system } from "@minecraft/server";

world.beforeEvents.playerBreakBlock.subscribe(event => {
  const player = event.player;
  if (event.block.typeId !== "garden:plant" || !player.hasTag("visitor")) return;
  event.cancel = true;
  system.run(() => {
    if (player.isValid) player.onScreenDisplay.setActionBar("请保留这株植物");
  });
});
```

变量、闭包和定时器随服务端退出而释放。需要跨重启保留的数据可以使用动态属性。世界和实体按世界、模组 ID 分开存储，实体另以 UUID 区分。物品使用 Java 自定义数据。修改 `getItem` 返回的副本后要写回槽位。建议用带命名空间的键，避免同一模组中多个脚本互相覆盖。

```ts
import { world } from "@minecraft/server";

world.afterEvents.playerSpawn.subscribe(event => {
  const player = event.player;
  if (!player.isValid) return;
  const key = "garden:spawns";
  const count = Number(player.getDynamicProperty(key) ?? 0) + 1;
  player.setDynamicProperty(key, count);
  player.sendMessage("出生次数 " + count);
});
```

## 调度与表单

下面的独立示例使用 `@minecraft/server 2.12.0` 和 `@minecraft/server-ui 2.4.0`。在通用工程创建脚本时，编辑器按所选游戏版本补齐缺少的依赖。已有的版本锁定继续生效。Java 专属脚本的类型检查不要求向基岩版清单写入 UI 依赖。

```ts
import { world, system } from "@minecraft/server";
import { ModalFormData } from "@minecraft/server-ui";

world.afterEvents.playerSpawn.subscribe(async event => {
  const player = event.player;
  if (!event.initialSpawn) return;
  try {
    await system.waitTicks(20);
    if (!player.isValid) return;
    const result = await new ModalFormData()
      .title("营地")
      .textField("名称", "输入名称", { defaultValue: "林地" })
      .toggle("公开", { defaultValue: true })
      .show(player);
    if (result.canceled || !result.formValues || !player.isValid) return;
    player.sendMessage("营地 " + result.formValues[0]);
  } catch (error) {
    console.warn("未能显示营地表单", error);
  }
});
```

- 操作表单和消息框读取从 0 开始的 `selection`。模态表单按控件顺序返回 `formValues`。取消时优先判断 `canceled`，再检查 `cancelationReason`。玩家已打开其他界面或有未决请求时可能返回 `UserBusy`，主动关闭返回 `UserClosed`。不要在每刻自动重试。
- Java 客户端和服务端都须安装对应模组。表单用客户端原生控件显示，使用普通文本。支持按钮、标题、分隔、标签、输入框、开关、下拉选项和滑块。按钮贴图和完整 RawMessage 尚未映射。客户端分页不会改变结果顺序。
- 服务端按玩家 UUID 和单次请求标识匹配回包，校验字段类型、数量和范围。每名玩家只能有一张未决表单，6000 tick 后按关闭处理，断开连接会拒绝 Promise。Java 端每张表单最多 64 行，序列化消息最多 16000 个 UTF-16 代码单元。
- Java 端按服务器 tick 恢复异步函数。支持 `await`、`try/catch` 和 Promise 的 `then/catch/finally`。单次等待至少一刻，连续的 Promise 回调可能分散到后续刻。需要同时更新的世界状态请放在同一段同步代码中。不要跨等待持有过期的实体、容器或事件取消权限。
- 用 `system.runJob(generator())` 分批处理工作，使用返回的句柄调用 `system.clearJob(id)`。Java 每个任务每刻至多运行至下一次 `yield`。每模块最多 128 个任务和 1024 个待恢复回调。预算耗尽时，未执行的定时器和回调保留到下一刻。基岩版使用游戏原生调度器，不能依赖两端每刻推进相同次数。

## 事件与组件的边界

对照工程内置的 1.26.70 稳定声明，Java 桥接支持 86 个事件信号中的 51 个，另有 3 个 Java 专属事件。编译通过说明可以订阅，实际触发仍受下列条件约束。

- 玩家背包、持续使用物品、挥手、生命变化、治疗、效果、潜行、驯服、主世界天气等按订阅采样。首次观察建立基线，同一刻内发生又撤销的变化可能合并。治疗来源和挥手原因只能近似判断。未订阅对应信号时不进行该组采样。订阅生命和效果变化会检查已加载的生物。
- 按钮和拉杆比较玩家交互前后的供电状态。击打方块和开始挖掘来自玩家攻击回调。实体加载与出生、移除与卸载的时机存在重叠。离开和移除前的通知只读，不能取消。
- 支持 `getComponent`、`hasComponent` 和 `getComponents`。22 个已映射的组件标识覆盖生命、背包、装备、饥饿、饱和度、移动速度、缩放、呼吸、类型族、掉落物、骑乘、驯服、抛射物及部分状态。实际可用集合取决于实体类型与当前状态。速度以 Java 基础属性为准，默认值在首次读取时记录。类型族由 Java 类型和标签推导。
- Agent 可查询 `{"target":"java","module":"@minecraft/server-ui","queries":["ModalFormData","ModalFormData.slider"]}`，或 `{"target":"java","queries":["minecraft:player.hunger","world.afterEvents.effectAdd","system.runJob"]}`。查询具体方法和字段，避免从组件名推断完整可写能力。

参考 [微软调度指南](https://learn.microsoft.com/en-us/minecraft/creator/documents/scripting/system-run-guide?view=minecraft-bedrock-stable) 和 [ModalFormData 官方定义](https://learn.microsoft.com/en-us/minecraft/creator/scriptapi/minecraft/server-ui/modalformdata?view=minecraft-bedrock-stable)。项目内的版本锁定决定可调用的实际声明。

## 编译与运行时 1.6.4

- Java 工程配置须使用当前 1.6 系列且补丁号不高于已安装版本。构建同时核对游戏、加载器、Fabric API 和资源契约。旧配置不自动升级。可在 `script_platform` 返回的 `blockedJavaProfiles` 中查看阻断配置。
- TypeScript 的纯类型引用不生成运行时导入。允许 `entity instanceof Player` 和 `entity instanceof Entity`，也支持具名别名。宿主对象身份决定结果。不能直接构造这两个类型。
- 支持 `typeof`、`void`、`Date.now()`、字符串的 `charAt`、`charCodeAt`、字面分隔符 `split` 和首次匹配 `replace`、数组 `splice`。支持 Map 和 Set 的 `entries()`、`forEach` 以及 `for (const [key,value] of map)`。集合遍历使用快照，遍历期间新加的键留到下一次遍历。
- `JSON.parse` 和 `JSON.stringify` 只接受单个参数。仅转换普通脚本对象、数组和基础数据。最长 16384 个 UTF-16 代码单元，嵌套最多 64 层。禁止序列化循环引用与宿主对象。Java 空值的 `typeof` 返回 `"undefined"`，写入 JSON 为 `null`。
- 不支持的事件仍不能直接订阅。读取可选信号时可检查其存在性并采用其他逻辑。每个模块最多 40000 条生成指令，指令嵌套最多 192 层。

## Agent 工作流

1. 读取 `script_platform`，只使用当前工程返回的资源 UUID、虚拟路径和标识符。用 `{"detail":"full","loader":"fabric"}` 取得完整桥接表。
2. 用 `script_api` 核对锁定的基岩版声明。每批最多 24 项，支持 `world.afterEvents.itemUse` 等路径。超过 12 项时每项返回首条匹配，按 `next` 单独翻页。用 `target=java` 查询 `String.split` 等内置方法时省略 `module`。再用 `{"target":"java","queries":["Player","Dimension.getEntities","world.beforeEvents.playerBreakBlock"]}` 查接收者、选项和取消能力。也可将目标改成具体加载器。通用脚本必须同时满足两边约束。
3. `script_preview` 检查拟写入的代码。`script_create` 省略平台会继承工程默认平台。保存后用 `script_check` 看每个适用加载器的编译结果和行号。检查通过仍需在游戏中验证时机和交互。
4. 本地模块使用具名导入、导出和相对 `.js` 路径，即使源文件为 `.ts`。不允许循环引用和跨越当前目标的具名导入。导出时会排除其他平台专属脚本及其入口中的独立副作用导入。

## Java 运行时与扩展

简单定值规则生成物品动作或数据包函数。其余受支持的 JS/TS 代码编译为带行号的指令，写入模组内的 `modlattice/items-v1.json`。服务端首刻按依赖顺序初始化服务端模块。导入 `client` 的模块只在游戏客户端执行，按键定义在控制菜单初始化时注册。编辑器不执行工程源码。Java 专属脚本可使用以下扩展。

```ts
import { java } from "@modlattice/java";
import { system } from "@minecraft/server";

system.run(() => {
  console.log(java.loader + " " + java.getDimensions().length);
});
```

`java.getOnlinePlayer(name)` 返回在线玩家或 `undefined`。`java.currentTick` 表示当前服务端脚本时钟。扩展通过显式绑定提供，脚本不能直接加载宿主类。

| 领域 | 已映射的行为 | 使用限制 |
| --- | --- | --- |
| 调度 | run、runTimeout、runInterval、clearRun、runJob、clearJob、waitTicks、脚本消息 | 最短 1 tick。消息在服务端桥接模块之间传递，不接入外部命令 |
| 世界 | 玩家和实体查询、计分板、时间、月相、难度、出生点 | 时间使用主世界日时钟。天气只在主世界设置 |
| 玩家与实体 | 标签、生命、装备、位置与朝向、传送、伤害、药水、速度、经验、游戏模式 | 玩家主背包 36 格。自定义名称在 Java 客户端的渲染与基岩版可能不同 |
| 物品与容器 | 复制、名称、描述、堆叠、动态属性、槽位、查找与转移 | 物品属性总量受 Java 自定义数据限制。字节统计按 JSON 估算 |
| 方块与维度 | 方块排列和状态、相邻方块、光照、群系、范围及标签查询、生成实体和掉落物 | 使用 Java 注册表、标签和状态名。仅查询已加载实体。简单粒子和部分音效有别名 |
| 交互 | 主手物品、方块与实体交互，取消挖掘和伤害 | 交互回调表示尝试。首帧按同一方块和 5 tick 间隔估算。完成进食只覆盖工程食物 |
| 事件 | 世界载入、玩家加入和出生、离开、换维度、切换槽位或模式、实体载入与移除、受伤、死亡等 | 玩家变化按 tick 采样。实体事件包含加载和卸载。破坏后事件在刻末比较方块状态。伤害阶段和致死回调因加载器而异 |
| 放置 | 三端支持玩家放置原版和工程方块 | Fabric 在刻末确认 BlockItem 放置，Forge 与 NeoForge 使用 EntityPlaceEvent |
| 爆炸与投射物 | [爆炸前后、逐方块通知和两类命中](script-api/zh-CN/12-impacts.md) | 同步取消或筛选原列表，命中后实体可能已失效 |
| 自定义命令 | [startup 注册命令与枚举](script-api/zh-CN/11-commands.md)，权限与 11 类参数 | 在启动阶段注册，每条最多 8 个参数。处理器同步返回结果，写操作用 system.run 延后 |
| 显示 | 普通文字消息、动作栏、主副标题、操作表单、消息框和模态表单 | Java 表单需客户端模组，使用普通文本 |

运行时支持函数、闭包、对象、数组、常见数组回调、可选链、空值合并、对象变量解构、条件、循环、try/catch、模板字符串、部分 Math、原始值键的 Map 和 Set。Java 解释器中 `undefined` 和 `null` 共用空值。生成器用于协作任务。暂不支持 `yield*`、异步生成器、`try/finally`、自建 Promise、任意包、反射、eval 和完整 ECMAScript 语义。需要在复杂赋值中等待结果时，先将结果保存到局部变量。执行 `runCommand` 仍需独立的定值规则。

每次回调预算为 50 万步，每模块每刻在累计消耗达到 100 万步后停止接受新回调。生成和传送等游戏调用有额外开销。单模块最多 512 个定时器，每信号最多 128 个订阅，函数深度上限为 64。限额用于控制执行成本，不保证固定毫秒数。调试时检查游戏日志中的脚本路径和行号。

## 客户端按键与消息

- [通用输入](script-api/zh-CN/14-input.md) 使用 `world.afterEvents.playerButtonInput`，可订阅 Jump、Sneak，读取 `player.inputInfo`。每个服务端刻比较最后收到的输入。
- [Java 专属脚本示例](script-api/zh-CN/13-network.md) 分开导入 `client` 和 `java`。客户端顶层声明可改绑按键，服务端顶层声明消息格式。支持双向、仅上行或仅下行消息。玩家身份由连接确定，玩法权限由服务端脚本检查。
- Agent 可查询 `{"target":"java","module":"@modlattice/java","queries":["client.registerKeyBinding","client.sendToServer","java.afterEvents.messageReceive","java.sendToPlayer"]}`。这些扩展不添加到基岩行为包依赖。

## 简单定值规则

下面的示例假设工程有通用方块 `garden:plant` 和物品 `garden:seed`。请替换为实际 ID。示例每 200 个游戏刻检查一次玩家脚下的方块，符合条件时给玩家一粒种子。它不会遍历世界里的全部植物。

```ts
import { system, world } from "@minecraft/server";

system.runInterval(() => {
  world.getDimension("overworld").runCommand("execute as @a at @s if block ~ ~-1 ~ garden:plant run give @s garden:seed 1");
}, 200);

world.afterEvents.playerPlaceBlock.subscribe(event => {
  if (event.block.typeId === "garden:plant") {
    event.player.addTag("gardener");
  }
});

world.afterEvents.playerInteractWithBlock.subscribe(event => {
  if (event.block.typeId === "garden:plant") {
    event.player.sendMessage("Collected");
    event.player.runCommand("give @s garden:seed 1");
  }
});
```

## 事件与指令

- `itemCompleteUse` 针对已导出的食物，条件使用 `event.itemStack.typeId === "garden:seed"`，操作对象是 `event.source`。方块事件使用 `event.player`。均支持 sendMessage、addExperience（1 到 10000）、addTag、removeTag。
- 方块事件还可以调用玩家的 runCommand。计时器接收 1 到 1728000 的整数周期，支持 world.sendMessage 和指定维度的 runCommand。维度可填 overworld、nether、the_end。
- 支持字面量命令 give、summon、setblock、tag、damage、tp，以及一层 execute，子句包括 as、at、if/unless block、if/unless entity。使用完整命名空间。选择器支持 @s、@a、@p、@e，可用 type、tag、r、rm 和 @e 的正整数 c。damage 目标应为单个实体。跨版本指令语法有差异，优先使用两个平台都支持的 ID。
- 例如在计时器中执行 `execute as @e[type=minecraft:zombie] at @s if entity @p[r=2] run damage @p 2`，让附近的僵尸对最近玩家造成伤害。每只符合条件的僵尸都会执行，需按实际玩法设置周期和范围。指令可以编排战斗，寻路和原生实体 AI 目标仍由游戏或专用运行时提供。

## 简单定值规则的运行差异

基岩版保留原生脚本。Java 版将每刻任务写入 tick 标签，长周期任务由 load 标签初始化并通过 schedule function 重新调度。重载数据包后周期从头计算。方块事件由 placed_block 和 any_block_use 进度触发，函数执行时撤销进度以便下次触发。Java 的方块交互要求游戏判定使用成功，空手点击无交互行为的方块可能不触发。需要稳定触发时可用放置事件或周期检查。

简单规则使用命名导入、箭头函数和字面量参数。发布前请在目标游戏内检查事件时机、命令权限和数值平衡。
