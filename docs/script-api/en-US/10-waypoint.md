# Score a successful teleport

**Shared script** · Give a test player the `returning` tag to send them back to camp once. Prepare a safe platform near `0, 80, 0` in the overworld. Adjust the location to your map and keep the destination loaded.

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

1. Tag a test player, block the destination and rejoin. A failed move should leave both the score and the tag unchanged.
2. Clear the destination and rejoin. Inspect the location and the new value returned by [addScore](#api/ScoreboardObjective.addScore). Rejoining again should leave the score unchanged.
3. Use [getObjective](#api/Scoreboard.getObjective) before [addObjective](#api/Scoreboard.addObjective). Players share the objective and maintain individual scores.

## Failure and exceptions

[tryTeleport](#api/Entity.tryTeleport) returns a boolean. [teleport](#api/Entity.teleport) throws on a failed Java move. Either method may throw for invalid arguments. Avoid using `rotation` and `facingLocation` together. A collision check does not guarantee solid ground or rule out lava.
