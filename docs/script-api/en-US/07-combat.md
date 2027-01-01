# Melee effects

**Shared** · Add `frost` to a test player. Hit a mob and compare the brief slowness with an untagged hit.

```ts
import { world } from "@minecraft/server";

world.afterEvents.entityHitEntity.subscribe(event => {
  const attacker = event.damagingEntity;
  const target = event.hitEntity;
  if (!attacker.hasTag("frost") || !target.isValid) return;
  target.addEffect("minecraft:slowness", 40, { amplifier: 0 });
});
```

[A melee hit](#api/world.afterEvents.entityHitEntity) and [damage](#api/world.afterEvents.entityHurt) occur at different phases. The example sets duration in ticks and a level with [addEffect](#api/Entity.addEffect). Verify shields, lethal damage and death ordering per loader.

[Before damage](#api/world.beforeEvents.entityHurt) can be canceled synchronously. The damage value is read only. Avoid unconditional recursive damage. Use `shoot` for launch and [projectile hit events](12-impacts.md) to tell blocks and entities apart.
