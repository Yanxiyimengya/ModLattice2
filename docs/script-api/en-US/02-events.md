# Cancel a visitor’s block break

**Shared** · Give a test player the `visitor` tag and try breaking blocks with and without the tag. This example protects all blocks.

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

Set `cancel` synchronously in [the before event](#api/world.beforeEvents.playerBreakBlock). Defer mutations with [system.run](#api/system.run) and check that the player is still valid. Never hold cancellation rights across a wait.

[After break](#api/world.afterEvents.playerBreakBlock) exposes the original permutation and item snapshots. Java checks the resulting state at the end of the tick. [Placement](#api/world.afterEvents.playerPlaceBlock) on Fabric checks vanilla and project blocks at tick end. Forge and NeoForge use placement hooks.

[Before explosion](#api/world.beforeEvents.explosion) supports synchronous cancellation and filtering. See [explosions and projectile hits](12-impacts.md).
