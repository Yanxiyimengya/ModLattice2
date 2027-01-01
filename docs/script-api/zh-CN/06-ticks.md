# 调度与范围查询

**通用脚本** · 将营地中心坐标改成测试位置。带 `camper` 标签的玩家走进主世界半径 16 格的范围后，每 40 刻看到一次动作栏提示。

```ts
import { system, world } from "@minecraft/server";

system.runInterval(() => {
  const level = world.getDimension("overworld");
  const center = { x: 0, y: 80, z: 0 };
  const nearby = level.getPlayers({ location: center, maxDistance: 16 });
  for (const p of nearby) {
    if (p.hasTag("camper")) p.onScreenDisplay.setActionBar("Camp");
  }
}, 40);
```

[定时任务](#api/system.runInterval) 返回的句柄可以交给 [clearRun](#api/system.clearRun)。[维度查询](#api/Dimension.getPlayers) 支持坐标和距离选项，完整选项见成员页。对所有已加载生物做高频查询可能增加负担。

大量工作可拆成生成器，交给 [runJob](#api/system.runJob)。Java 每个任务每刻最多运行到下一次 `yield`。两端调度顺序可能不同。不要依赖服务器时钟跨重启连续递增。
