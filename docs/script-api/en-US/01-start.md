# Your first portable script

Count visits when a player joins. Respawning after death should not increment the counter. Leave and rejoin to test persistence.

## Create a script

1. In a mod project create a **Shared** TypeScript script. Use `main` in a new project. If an entry already exists, create `visits` and add `import "./visits.js";` to that entry.
2. Type `world.afterEvents.` and press `Ctrl+Space`. Pick [playerSpawn](#api/world.afterEvents.playerSpawn). Type `.subscribe(` for parameter hints. Press `Shift+F1` at a member to open its reference.
3. Replace the exercise with this example, save and test each run target with `F5`.

```ts
import { world } from "@minecraft/server";

world.afterEvents.playerSpawn.subscribe(event => {
  if (!event.initialSpawn) return;
  const player = event.player;
  const key = "camp:visits";
  const visits = Number(player.getDynamicProperty(key) ?? 0) + 1;
  player.setDynamicProperty(key, visits);
  player.sendMessage("Welcome, " + player.name + " #" + visits);
});
```

[Reading a property](#api/Entity.getDynamicProperty) may return `undefined`. Start at zero and [save the count](#api/Entity.setDynamicProperty). Java isolates the value by world, mod ID and entity UUID.

Bedrock starts from the behavior pack entry, implicitly `scripts/main.js` or its compiled TypeScript equivalent. Java initializes applicable modules in dependency order. Use emitted `.js` paths and avoid cycles.

Next · [Events](02-events.md) · [Java](03-java.md) · [Forms](04-forms.md) · [Write tutorials](09-authoring.md)
