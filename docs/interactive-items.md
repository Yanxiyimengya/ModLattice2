# 跨平台交互与动画预览

## 创建一件可主动使用的物品

在共用工程中选择「物品 → 主动使用（脚本触发）」。物品默认不可堆叠，使用后保留。给它添加脚本才能产生游戏效果。法杖、技能道具和可重复投掷的球可以共用这个模板。

使用 MCP 时先选择项目并调用 `studio_sync`，再将下面的 `demo` 替换成工程命名空间。把 JSON 传给 `project_batch`。步骤按顺序提交，后续操作失败时已完成的写入仍然保留。

```json
{
  "steps": [
    {"name":"item_create","arguments":{"id":"demo:orb","name":"星环球","preset":"usable"}},
    {"name":"script_create","arguments":{"id":"main","preset":"throwable","useItem":"demo:orb","traceUse":true}},
    {"name":"project_validate","arguments":{}}
  ]
}
```

已有入口脚本时，请给新脚本选择未占用的名称。旧项目的物品不会被自动转换。用 `script_platform` 的 `detail="interactions"` 可在编辑器中查看调用示例。

投掷模板根据视线方向生成抛物线，每个游戏刻分 8 段检查碰撞，最多飞行 32 刻。默认有拖尾和命中特效。命中生物时，`impact(player, target, point)` 收到目标，命中方块时 `target` 为空。可直接在该函数内编写收纳或伤害逻辑。玩家、投掷者和同类飞行模型被排除。碰撞使用方块占位与实体包围盒，台阶等非完整方块按整格计算。

如需三维球体，先用 `content_create` 创建 `entityPreset="effect"` 的实体，设置 `effect.ticks` 至少为 34。通过 `artwork_import` 或 `artwork_bind` 为该实体绑定模型及贴图。创建脚本时传入 `flightEntity="demo:orb_flight"`。模板会在命中、超时或离开维度时清理临时模型。

## 运行机制

- 基岩版需要 1.21.100 及以上、脚本 API 2.x 和自定义物品组件。导出时根据包 UUID 生成组件名，生成的 `scripts/__ml_use.js` 只存在于导出包中。项目内保留 `modlattice:usable` 标记。
- 共用脚本使用 `import { world } from "@modlattice/core"` 和 `world.afterEvents.itemUse.subscribe(...)`。基岩版适配器识别这个直接访问形式，包括导入别名。同一个玩家同一刻对同一种主动使用物品的重复回调会合并。直接从原生 SDK 导入的代码不做此转换。
- Java 版沿用加载器的使用事件。输入事件的触发时机由游戏决定。脚本应按 `event.itemStack.typeId` 过滤。方块交互和实体交互有各自事件。
- 物品预设不消耗道具。需要消耗、冷却或蓄力时应在项目脚本中明确实现。跨平台食物的营养值范围为 0 至 20 的整数，饱和度系数为 0 至 10，使用时间为 0.05 至 60 秒。

## 实机检查

`project_validate` 检查构建产物。返回 `verification="build"` 时，仍需在游戏中核对交互和显示。选择目标并启动测试，获取 `/give @s demo:orb`，分别对空地、墙面和普通生物投掷。

使用 `runtime_inspect`，参数为 `{"kind":"interaction"}`。开启 `traceUse` 后，正常顺序为 `use → launch → hit / blocked / expire`。没有记录时先检查内容日志是否开启，再查看 `kind="script"` 的错误和警告。结果中的 `counts` 是当前保留窗口的统计，最多保留 512 条。正式发布前可把生成脚本中的 `DEBUG` 改为 `false`。

## 在 MCP 中检查动画

使用 `project_call` 调用 `artwork_animation_preview`，提供目标实体和已导入的动画资源。以下示例要求实体已绑定几何模型和贴图。将动画路径、片段 ID 换成项目中的实际值。

```json
{
  "name":"artwork_animation_preview",
  "arguments":{
    "target":"demo:orb_flight",
    "animation":"/animations/artwork/orb.animation.json",
    "aliases":"{\"roll\":\"animation.orb.roll\",\"lift\":\"animation.orb.lift\"}",
    "timeMs":150,
    "framesMs":[0,150,300,450],
    "yaw":28,
    "pitch":16
  }
}
```

`timeMs` 控制返回的骨骼数值。提供 `framesMs` 可同时生成 1 至 4 帧共用相机与缩放的 PNG。多个别名在无控制器时合成播放，指定 `clip` 可单独检查片段。控制器按每个采样时间从指定状态计算一步。软件预览显示共用立方体几何、纹理和骨骼变换，不模拟游戏光照、材质混合或粒子。复杂模型超过预算时保留骨骼数值并返回预览状态。
