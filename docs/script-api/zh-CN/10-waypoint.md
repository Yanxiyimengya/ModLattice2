# 传送成功后计分

**通用脚本** · 在测试世界为有 `returning` 标签的玩家设置一次性回营。先准备好主世界坐标 `0, 80, 0` 附近的安全平台。请根据实际地图调整位置，测试时让目标区块保持加载。

```ts
import { world } from "@minecraft/server";

world.afterEvents.playerSpawn.subscribe(event => {
  const p = event.player;
  if (!event.initialSpawn || !p.hasTag("returning")) return;
  const moved = p.tryTeleport({ x: 0.5, y: 80, z: 0.5 }, {
    dimension: world.getDimension("overworld"),
    checkForBlocks: true
  });
  if (!moved) return;
  p.removeTag("returning");
  const board = world.scoreboard;
  const counter = board.getObjective("camp_returns")
    ?? board.addObjective("camp_returns", "Returns");
  p.sendMessage("Returns: " + counter.addScore(p, 1));
});
```

1. 在测试世界给玩家添加标签，堵住目标位置再重进。确认传送未成功时不会加分或移除标签。
2. 清出足够的空间并重进。检查位置与 [addScore](#api/ScoreboardObjective.addScore) 返回的新值。再次重进不会重复计分。
3. 先用 [getObjective](#api/Scoreboard.getObjective) 查找计分项，只在缺失时 [addObjective](#api/Scoreboard.addObjective)。多人使用同一条计分项，各有自己的分数。

## 失败和异常

[tryTeleport](#api/Entity.tryTeleport) 返回布尔值。[teleport](#api/Entity.teleport) 在 Java 端传送失败时抛出异常。两者遇到无效参数都可能抛出异常。不要同时传 `rotation` 和 `facingLocation`。碰撞检查不能保证脚下有地面，也不能排除岩浆。
