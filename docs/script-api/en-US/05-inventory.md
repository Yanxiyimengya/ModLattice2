# Components and inventory

**Shared** · Hold an item in a test world and rejoin. This example records the player name on the selected stack and prints its ID. Empty slots are skipped.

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

[Getting a component](#api/Entity.getComponent) can fail. Check [inventory](#api/minecraft:inventory) first. [getItem](#api/Container.getItem) returns a copy. [Item dynamic properties](#api/ItemStack.setDynamicProperty) use Java custom data. [Write the copy back](#api/Container.setItem). Recheck inventory after asynchronous waits to avoid replacing a different item.

Java exposes 36 main slots. Use [equipment](#api/minecraft:equippable) separately. The bridge does not expose arbitrary modded machines.
