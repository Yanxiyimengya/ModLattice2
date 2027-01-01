# 异步表单与玩家选择

**通用脚本** · 示例使用 `@minecraft/server 2.12.0` 和 `@minecraft/server-ui 2.4.0`。在检查器「官方模块」中确认工程允许的版本，按需应用到清单。Java 专属脚本使用虚拟声明，无需向基岩版清单写入 UI 依赖。

```ts
import { system, world } from "@minecraft/server";
import { ActionFormData } from "@minecraft/server-ui";

world.afterEvents.playerSpawn.subscribe(async event => {
  if (!event.initialSpawn) return;
  const player = event.player;
  try {
    await system.waitTicks(20);
    if (!player.isValid) return;
    const reply = await new ActionFormData()
      .title("Camp").body("Join the camp?")
      .button("Join").button("Later").show(player);
    if (player.isValid && !reply.canceled && reply.selection === 0) {
      player.addTag("camper");
    }
  } catch (error) {
    console.warn(String(error));
  }
});
```

[等待 20 刻](#api/system.waitTicks) 给玩家留出进入世界的时间。[操作表单](#api/ActionFormData) 的 [show](#api/ActionFormData.show) 返回 Promise。第一个按钮的 `selection` 为零，直接关闭窗口不应添加标签。

[消息框](#api/MessageFormData) 适合二选一。[模态表单](#api/ModalFormData) 的输入值按控件顺序保存在 `formValues` 中。先检查 `canceled`，区分 `UserClosed` 和 `UserBusy`。不要每刻重试。

Java 需要客户端和服务端都安装模组。每名玩家同时只能有一个待处理请求，6000 刻后按关闭处理，断开连接会拒绝 Promise。Java 按钮图片和完整富文本尚未映射。
