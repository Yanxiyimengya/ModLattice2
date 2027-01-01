# Java-only scripts and loaders

Create `server_info` with **Java** scope. Use the resource platform menu to narrow the loader list. Saved settings take precedence over first-line annotations.

```ts
import { java } from "@modlattice/java";
import { world } from "@minecraft/server";

world.afterEvents.playerSpawn.subscribe(event => {
  if (!event.initialSpawn) return;
  const player = java.getOnlinePlayer(event.player.name);
  if (!player) return;
  player.sendMessage(java.loader + " / " + java.getDimensions().length
    + " dimensions / tick " + java.currentTick);
});
```

- [java.loader](#api/java.loader) is the lowercase loader name.
- [java.currentTick](#api/java.currentTick) is the server script clock for this session.
- [java.getOnlinePlayer](#api/java.getOnlinePlayer) takes a name and returns `undefined` for offline players.
- [java.getDimensions](#api/java.getDimensions) returns loaded dimensions in unspecified order.

Import `client` in a separate Java-only file to register controls. Declare the protocol on the server with [java.registerMessage](#api/java.registerMessage). See [key bindings and messages](13-network.md).

Import shared helpers from Java-only files. Named imports in the opposite direction are invalid, even behind a conditional. The Java module does not belong in a Bedrock manifest and provides no arbitrary class loading.

Try all three targets and compare the loader label. See [coverage](08-coverage.md).
