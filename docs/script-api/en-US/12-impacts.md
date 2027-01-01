# Protect blocks from explosions and record projectile hits

In a separate test world, place a chest, dirt and glass. This example cancels the entire explosion when the list includes a chest. Otherwise it protects dirt. Remove the chest and try again. Check the original list because blast resistance, shielding and game rules affect it.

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

## Cancellation and filtering

- Set `cancel` synchronously [before an explosion](#api/world.beforeEvents.explosion) to prevent its damage, block destruction and fire. Java has already sent the initial game event. Clients may still see particles. Check blocks and health to confirm the result.
- [Read the affected blocks](#api/ExplosionAfterEvent.getImpactedBlocks) and pass the blocks to keep affected to [setImpactedBlocks](#api/ExplosionBeforeEvent.setImpactedBlocks). Only references from the current callback are accepted. Filtering does not prevent entity damage. Cancellation and filtering must happen before the callback returns.
- Java sends [blockExplode](#api/world.afterEvents.blockExplode) for each changed state. Read `explodedBlockPermutation` for the old block and `block` for the current position. The [after event](#api/world.afterEvents.explosion) then reports the changed positions. Canceled explosions skip both notifications. Other mods can affect the outcome.

## Separate block and entity hits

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

Throw snowballs at stone and a mob. Call [getBlockHit](#api/ProjectileHitBlockAfterEvent.getBlockHit) on [block hits](#api/world.afterEvents.projectileHitBlock) and [getEntityHit](#api/ProjectileHitEntityAfterEvent.getEntityHit) on [entity hits](#api/world.afterEvents.projectileHitEntity). These read-only notifications fire as Java `Projectile.onHit` returns. `location` is the impact point and `hitVector` is the incoming unit vector. `source` can be absent. Save coordinates and IDs before deferring work. The projectile may already have been removed.

[Player placement](#api/world.afterEvents.playerPlaceBlock) includes vanilla blocks. Fabric verifies the block at tick end. Forge and NeoForge use placement events. Test with planks in hand. A script changing a block directly does not count as player placement.
