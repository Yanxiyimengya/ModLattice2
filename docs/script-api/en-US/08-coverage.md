# What can a Java script do?

Choose the required behavior first, then check individual members. These examples target Java 1.21.4, ModLattice 1.6.4 and Bedrock server 2.12.0. The footer counts mapped events in the selected SDK. It cannot measure Java mod coverage.

## Start with shared scripts

| Feature | Entry point and test |
| --- | --- |
| Welcome and quest progress | [Initial spawn and persistence](01-start.md). Rejoin to check the count. |
| Protect land | [Cancel a block break](02-events.md). Compare visitors and members. |
| Periodic area effects | [Schedule a query](06-ticks.md). Test boundaries and dimensions. |
| Gear and item records | [Read and write stacks](05-inventory.md). Try empty slots and hand changes. |
| Combat effects | [Melee hits](07-combat.md). Compare weapons. |
| Rankings | [Scoreboard](#api/world.scoreboard) and [addScore](#api/ScoreboardObjective.addScore). Look up the objective before creating it. |
| Waypoints | [Score a successful move](10-waypoint.md). Handle false from [tryTeleport](#api/Entity.tryTeleport) and check dimensions and collisions. |
| Jump and sneak | [Read button and movement input](14-input.md). Check press, release and filtering. |
| Player commands | [Register commands and parameters](11-commands.md). Test permissions, suggestions and reload. |
| Explosions and ranged combat | [Filter blocks and observe hits](12-impacts.md). Compare full cancellation with partial protection. |
| Questionnaires | [Forms](04-forms.md). Test closing, busy players and disconnects. |

## Verify each platform

- [Placement](#api/world.afterEvents.playerPlaceBlock) covers vanilla and project blocks. Fabric checks placement at tick end. Forge and NeoForge use placement events.
- Some events such as [entity load](#api/world.afterEvents.entityLoad) use tick snapshots. Multiple changes in a tick can collapse.
- [Animation](#api/Player.playAnimation) requires a player and supports one argument on Java.
- Literal commands translate a subset of give, summon, setblock, tag, damage, tp and execute. Register custom commands at startup.

## Java-only scripts

[Controls and messages](13-network.md) cover rebinding, press and release, client requests, server validation and targeted replies. These three extension signals are counted separately from the Bedrock SDK.

## Native Java work

Custom argument parsers, binary packet codecs, arbitrary screens and renderers, machine energy and pipes, custom AI goals, world generators and arbitrary mod class access go beyond this script bridge. Check the resource editors for supported recipe, terrain and entity options.

The [Java module](03-java.md) provides separate `java` and `client` exports. Changing scope keeps host classes isolated.
