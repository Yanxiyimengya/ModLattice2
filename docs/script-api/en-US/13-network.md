# Key bindings and custom network messages

Create two **Java-only** TypeScript scripts in the same project. This example targets ModLattice 1.6.4 and Java 1.21.4 on Fabric, Forge and NeoForge. Install the same exported mod on both sides. Save the server declarations first to get direction-aware ID suggestions inside the quotes of send calls.

## Server script signal_server.ts

Use [java.registerMessage](#api/java.registerMessage) with top-level literals to declare formats for both sides. The [server handler](#api/java.afterEvents.messageReceive) gets `player` from the connection. Check membership and a 40-tick cooldown on the server, then use [java.sendToPlayer](#api/java.sendToPlayer) to reply to the sender.

```ts
import { java } from "@modlattice/java";
import { world } from "@minecraft/server";

java.registerMessage({
  id: "camp:request", direction: "clientToServer", version: 1,
  fields: { action: "string" }
});
java.registerMessage({
  id: "camp:result", direction: "serverToClient", version: 1,
  fields: { status: "string" }
});

const nextUse = new Map<string, number>();
world.afterEvents.playerLeave.subscribe(e => nextUse.delete(e.playerId));

java.afterEvents.messageReceive.subscribe(event => {
  if (event.id !== "camp:request" || event.data.action !== "signal") return;
  const player = event.player;
  if (!player.isValid) return;
  let status = "Join the camp first";
  if (player.hasTag("camp_member")) {
    if ((nextUse.get(player.id) ?? 0) > java.currentTick) {
      status = "Cooling down";
    } else {
      nextUse.set(player.id, java.currentTick + 40);
      player.addTag("camp_signaled");
      status = "Signal received";
    }
  }
  java.sendToPlayer(player, "camp:result", { status });
});
```

## Client script signal_client.ts

Declare a remappable G control with [client.registerKeyBinding](#api/client.registerKeyBinding) at module top level. [keyInput](#api/client.afterEvents.keyInput) reports both press and release. Only the press should call [sendToServer](#api/client.sendToServer). On [reply](#api/client.afterEvents.messageReceive), use [showActionBar](#api/client.showActionBar) to display the server result.

```ts
import { client } from "@modlattice/java";

client.registerKeyBinding({
  id: "camp:signal", label: "Camp signal", defaultKey: "key.keyboard.g"
});

client.afterEvents.keyInput.subscribe(event => {
  if (event.id !== "camp:signal" || !event.pressed) return;
  if (!client.sendToServer("camp:request", { action: "signal" })) {
    client.showActionBar("Request not sent");
  }
});

client.afterEvents.messageReceive.subscribe(event => {
  if (event.id !== "camp:result") return;
  const key = client.getKeyName("camp:signal");
  client.showActionBar(key + " | " + event.data.status);
});
```

## Try it

1. Export, enter a new world and press G. Expect a membership message. If G conflicts with another action, open Options → Controls → Key Binds and reassign `Camp signal`.
2. Run `/tag @s add camp_member` in a test world with commands enabled. Press the key again. Check the action bar and `/tag @s list`. Press again within 40 ticks to check the cooldown.
3. Rebind to J and check [getKeyName](#api/client.getKeyName). Holding the key triggers a single press. Opening chat or a menu releases it. Read [isKeyDown](#api/client.isKeyDown) for held state. For jump and sneak use [shared input events](14-input.md).

## Limits

| Topic | Rule |
| --- | --- |
| Execution | Import `client` in a separate script from runtime imports of `java` or `@minecraft/server`. Modules cannot import across sides. Client callbacks are synchronous. Each connection gets new script state |
| Declarations | Up to 32 controls and 64 messages per mod. Use lowercase `namespace:name` outside `minecraft:`. Use keyboard names like `key.keyboard.g`. Rebuild and restart after changing declarations |
| Routing | Choose `clientToServer`, `serverToClient` or `both`. Match the version, from 1 to 65535, on both sides. Channels are scoped to the mod |
| Data | Up to 16 required fields of type `boolean`, `string`, `integer` (signed 32-bit) or `number` (finite). Strings allow 1024 UTF-16 code units. JSON bodies allow 4096 UTF-8 bytes. Extra fields and nested objects are rejected |
| Rate | Up to 16 messages per connection per direction in 20 ticks across all channels. A true return value means local submission. Wait for a reply to confirm a gameplay result |

`system.sendScriptEvent` stays on the server. Use the connection for identity and the server for damage and item counts. Check dimensions, distance and permissions there when targeting other entities.
