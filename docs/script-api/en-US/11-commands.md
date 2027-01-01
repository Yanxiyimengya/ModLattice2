# Register a command with argument suggestions

Create a shared TypeScript script with an SDK that exposes [startup](#api/system.beforeEvents.startup). This example uses `@minecraft/server 2.12.0`. Type `event.customCommandRegistry.` to find [registerEnum](#api/CustomCommandRegistry.registerEnum) and [registerCommand](#api/CustomCommandRegistry.registerCommand). Request completion inside the quotes of an enum parameter’s `name` for enum IDs registered earlier in this file.

```ts
import {
  system, CommandPermissionLevel, CustomCommandParamType as T, CustomCommandStatus
} from "@minecraft/server";

system.beforeEvents.startup.subscribe(event => {
  const registry = event.customCommandRegistry;
  registry.registerEnum("camp:color", ["red", "blue"]);
  registry.registerCommand({
    name: "camp:mark",
    description: "Mark a player",
    permissionLevel: CommandPermissionLevel.Any,
    cheatsRequired: false,
    mandatoryParameters: [{ type: T.Enum, name: "camp:color" }],
    optionalParameters: [{ type: T.Integer, name: "amount" }]
  }, (origin, color: string, amount?: number) => {
    const player = origin.sourceEntity;
    const count = amount ?? 1;
    if (player?.typeId !== "minecraft:player" || count < 1 || count > 10) {
      return { status: CustomCommandStatus.Failure, message: "Player and 1–10 required" };
    }
    system.run(() => {
      if (player.isValid) player.addTag("camp_" + color + "_" + count);
    });
    return { status: CustomCommandStatus.Success, message: "Queued " + color + " " + count };
  });
});
```

## Try it in a world

1. Enter `/camp:mark r` and press Tab. Choose `red` and run the command. Check for `camp_red_1` next tick with `/tag @s list` if you have permission.
2. Run `/camp:mark blue 7` and check the response and `camp_blue_7`. Try `green` or a count of `0`. Neither should add a tag. Use `??` to default omitted arguments.
3. Reload Java data packs and try again. The runtime attaches existing definitions to the new command tree. Rebuild and restart the world after editing scripts.

## Definitions and permissions

Use a lowercase `namespace:name` without a slash for the [command](#api/CustomCommand) and enum. Java reserves `minecraft:`. An unambiguous, free short name also works as `/mark`. Register synchronously at startup. Return [success or failure](#api/CustomCommandStatus) synchronously and use [system.run](#api/system.run) for writes. Success here means the operation is queued.

| [Permission](#api/CommandPermissionLevel) | Java check |
| --- | --- |
| Any | Any source |
| GameDirectors | Permission level 2 or higher, including eligible command blocks |
| Admin | Direct player or dedicated console with level 2 or higher |
| Host | Single-player owner in person |
| Owner | Dedicated console with level 4 or higher |

`cheatsRequired` defaults to true and requires commands in a single-player world. The example opts out. The [origin](#api/CustomCommandOrigin) can lack an entity. Java reports ordinary command blocks via `sourceBlock`. NPC dialogue is unavailable and `initiator` is empty.

## Argument order

[Parameters](#api/CustomCommandParamType) follow `origin`, mandatory first, then optional. Java accepts up to 8 arguments per command, 128 commands and 128 enums per server. Use 1 to 128 distinct words in each enum. An enum parameter’s name must be its registered enum ID.

| Type | Script value |
| --- | --- |
| Boolean, Integer, Float, String | Boolean, number or string. Use double quotes around text with spaces |
| Enum | An allowed string. The game suggests the available values |
| Location | Coordinates, including Java relative input such as `~ ~ ~` |
| PlayerSelector, EntitySelector | Player or entity array. Java applies native selector permissions and limits the result to 256 targets |
| BlockType, ItemType, EntityType | Registered type with an `.id` |

Java [runCommand](#api/Dimension.runCommand) still requires separate literal rules. Registering a command grants no permission to execute arbitrary commands.
