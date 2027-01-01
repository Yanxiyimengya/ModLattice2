# 组件、背包与物品持久化

**通用脚本** · 在测试世界手持物品，退出再进，查看物品 ID。示例会在选中物品上保存玩家名，空手时不作修改。

```ts
import { world } from "@minecraft/server";

world.afterEvents.playerSpawn.subscribe(event => {
  const player = event.player;
  const bag = player.getComponent("minecraft:inventory")?.container;
  if (!bag) return;
  const slot = player.selectedSlotIndex;
  const item = bag.getItem(slot);
  if (!item) return;
  item.setDynamicProperty("camp:owner", player.name);
  bag.setItem(slot, item);
  player.sendMessage(item.typeId);
});
```

[获取组件](#api/Entity.getComponent)可能失败。先检查 [背包](#api/minecraft:inventory) 和容器，再用 [getItem](#api/Container.getItem) 读取副本。

[物品动态属性](#api/ItemStack.setDynamicProperty)存入 Java 自定义数据。[setItem](#api/Container.setItem) 负责写回。异步等待后应重新获取容器并核对物品，避免覆盖刚换入的物品。

Java 玩家主背包为 36 格。装备用 [装备组件](#api/minecraft:equippable) 单独访问。这个接口不提供其他模组机器的物品管道。
