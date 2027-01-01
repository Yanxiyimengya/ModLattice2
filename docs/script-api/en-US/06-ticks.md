# Scheduling and range queries

**Shared** · Change the coordinates to your test camp. Players with the `camper` tag see a message every 40 ticks while within 16 blocks in the overworld.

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

Use the handle from [runInterval](#api/system.runInterval) with [clearRun](#api/system.clearRun). [Query players](#api/Dimension.getPlayers) using location and distance. Avoid scanning all loaded mobs each tick.

Split large tasks with [runJob](#api/system.runJob). Java advances each job at most to its next `yield` per tick. Scheduling order differs between targets. The server clock resets on restart.
