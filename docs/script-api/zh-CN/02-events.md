# 访客保护与事件取消

**通用脚本** · 给测试玩家添加 `visitor` 标签，尝试挖掘，再移除标签对比。只要有这个标签，示例就会阻止该玩家挖掘所有方块。

```ts
import { world, system } from "@minecraft/server";

world.beforeEvents.playerBreakBlock.subscribe(event => {
  const player = event.player;
  if (!player.hasTag("visitor")) return;
  event.cancel = true;
  system.run(() => {
    if (player.isValid) player.onScreenDisplay.setActionBar("Protected");
  });
});
```

## 为什么消息要等下一刻

[挖掘前事件](#api/world.beforeEvents.playerBreakBlock)必须同步设置 `cancel`。消息等写操作通过 [system.run](#api/system.run) 延后执行，先确认玩家仍有效。不要在等待后修改原事件。

[挖掘后事件](#api/world.afterEvents.playerBreakBlock)提供破坏前的排列与物品快照，不能取消。在 Java 中，破坏结果会在刻末比较方块状态。[放置](#api/world.afterEvents.playerPlaceBlock)也有差异，Fabric 在刻末确认原版或工程方块仍在，Forge 和 NeoForge 使用放置回调。

## 更多可取消事件

[爆炸前事件](#api/world.beforeEvents.explosion)可以同步取消或筛选方块。参阅[保护爆炸范围内的方块，记录投射物命中](12-impacts.md)。
