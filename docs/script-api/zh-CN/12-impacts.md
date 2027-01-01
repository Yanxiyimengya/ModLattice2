# 保护爆炸范围内的方块，记录投射物命中

在独立测试世界中放置箱子、泥土和玻璃。示例在箱子位于受影响列表时取消整次爆炸，其他情况下只保护泥土。拆掉箱子后再测一次。先看前置事件实际返回的列表，抗爆性、遮挡和游戏规则都会影响结果。

```ts
import { world } from "@minecraft/server";

world.beforeEvents.explosion.subscribe(event => {
  const blocks = event.getImpactedBlocks();
  if (blocks.some(b => b.typeId === "minecraft:chest")) {
    event.cancel = true;
    return;
  }
  event.setImpactedBlocks(blocks.filter(b => b.typeId !== "minecraft:dirt"));
});

world.afterEvents.blockExplode.subscribe(event => {
  console.log("Lost " + event.explodedBlockPermutation.type.id);
});
world.afterEvents.explosion.subscribe(event => {
  console.log("Changed " + event.getImpactedBlocks().length);
});
```

## 取消与过滤的区别

- [爆炸前](#api/world.beforeEvents.explosion) 同步设置 `cancel`，可以阻止本次爆炸的伤害、方块破坏和起火。Java 此时已发送初始游戏事件，客户端仍可能看到粒子。用实际方块和生命变化判断结果。
- [读取受影响方块](#api/ExplosionAfterEvent.getImpactedBlocks) 后，把要继续受影响的方块传给 [setImpactedBlocks](#api/ExplosionBeforeEvent.setImpactedBlocks)。只能传本次回调返回的方块引用，不能增加其他位置。过滤方块仍会保留实体伤害。不能在 `system.run` 中补做取消或过滤。
- Java 对状态变化的方块逐个触发 [blockExplode](#api/world.afterEvents.blockExplode)。原方块读取 `explodedBlockPermutation`，当前位置读取 `block`。随后 [爆炸后](#api/world.afterEvents.explosion) 报告发生变化的位置。已取消的爆炸不发这两类通知。其他模组仍可能改变最终结果。

## 区分命中方块和实体

```ts
import { world } from "@minecraft/server";

world.afterEvents.projectileHitBlock.subscribe(event => {
  const hit = event.getBlockHit();
  console.log(hit.block.typeId + " " + hit.face);
});
world.afterEvents.projectileHitEntity.subscribe(event => {
  const hit = event.getEntityHit();
  console.log((event.source?.typeId ?? "?") + " -> " + hit.entity?.typeId);
});
```

用雪球分别击中石头和生物。在 [命中方块](#api/world.afterEvents.projectileHitBlock) 里调用 [getBlockHit](#api/ProjectileHitBlockAfterEvent.getBlockHit)，在 [命中实体](#api/world.afterEvents.projectileHitEntity) 里调用 [getEntityHit](#api/ProjectileHitEntityAfterEvent.getEntityHit)。这两个都是只读的命中通知。Java 在 `Projectile.onHit` 返回时分发。`location` 记录命中点，`hitVector` 是入射单位向量，`source` 可能为空。需要延迟处理时，先保存坐标和类型标识。投射物可能已经被移除。

[玩家放置方块](#api/world.afterEvents.playerPlaceBlock) 也支持原版方块。Fabric 在刻末确认方块仍在原位，Forge 和 NeoForge 使用放置事件。测试请让玩家手持木板放置，直接用脚本改方块不属于该动作。
