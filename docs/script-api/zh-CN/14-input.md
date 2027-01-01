# 通用脚本监听跳跃和潜行

在通用脚本中使用 [playerButtonInput](#api/world.afterEvents.playerButtonInput)。示例订阅跳跃按下事件，然后检查玩家是否同时按住潜行。工程示例使用 `@minecraft/server 2.12.0`。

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

先按住潜行再跳跃，应收到消息。仅跳跃时不发消息。移除订阅的第二个参数可观察 [Jump 和 Sneak](#api/InputButton) 的 [Pressed 和 Released](#api/ButtonState)。事件不可取消。

[Player.inputInfo](#api/Player.inputInfo) 提供 [getButtonState](#api/InputInfo.getButtonState) 和 [getMovementVector](#api/InputInfo.getMovementVector)。Java 在服务端刻末对比最近收到的键盘输入，首次观察只建立基线，同一刻内的快速变化可能合并。移动向量按方向归一化，向左和向前分别对应正 x 和正 y，不能用于推断真实移动速度。输入设备类型和触屏设置未映射。

需要让玩家自行配置键位时，参阅 [Java 按键与网络消息](13-network.md)。
