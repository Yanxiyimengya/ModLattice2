# Shared jump and sneak input

Use [playerButtonInput](#api/world.afterEvents.playerButtonInput) in a shared script. This example listens for jump presses and checks whether the player also holds sneak. It uses `@minecraft/server 2.12.0`.

```ts
import { world, InputButton, ButtonState } from "@minecraft/server";

world.afterEvents.playerButtonInput.subscribe(event => {
  const input = event.player.inputInfo;
  const sneak = input.getButtonState(InputButton.Sneak);
  const direction = input.getMovementVector();
  if (sneak === ButtonState.Pressed) {
    event.player.sendMessage("Jump + sneak " + direction.x + ", " + direction.y);
  }
}, { buttons: [InputButton.Jump], state: ButtonState.Pressed });
```

Hold sneak, then jump to see a message. Jump alone to verify the filter. Remove the second subscription argument to observe [Jump and Sneak](#api/InputButton) in both [Pressed and Released](#api/ButtonState) states. This event cannot be canceled.

[Player.inputInfo](#api/Player.inputInfo) exposes [getButtonState](#api/InputInfo.getButtonState) and [getMovementVector](#api/InputInfo.getMovementVector). Java compares the latest received keyboard input at the end of each server tick. The first sample establishes a baseline. Rapid changes in one tick can merge. The normalized direction uses positive x for left and positive y for forward and does not measure actual speed. Device type and touchscreen settings are unavailable.

For player-configurable actions see [Java controls and network messages](13-network.md).
