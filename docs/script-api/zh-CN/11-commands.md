# 注册自定义命令并补全参数

新建通用 TypeScript 脚本，使用提供 [startup](#api/system.beforeEvents.startup) 的 SDK。示例用 `@minecraft/server 2.12.0`。在编辑器中输入 `event.customCommandRegistry.`，查看 [registerEnum](#api/CustomCommandRegistry.registerEnum) 和 [registerCommand](#api/CustomCommandRegistry.registerCommand)。在枚举参数的 `name` 引号内调用补全，会列出本文件前面注册的枚举名。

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

## 在游戏中验证

1. 进入新世界，在聊天栏输入 `/camp:mark r` 并按 Tab。选择 `red` 后执行，下一刻玩家获得 `camp_red_1` 标签。用 `/tag @s list` 核对，查看标签需要相应权限。
2. 执行 `/camp:mark blue 7`，检查返回消息及 `camp_blue_7`。尝试 `green` 或数量 `0`，两者都不应增加标签。省略的可选参数用 `??` 设置默认值。
3. Java 重载数据包后再执行一次。运行时把既有定义绑定到新命令树。修改脚本后需要重新构建并重启世界。

## 定义和权限

[命令定义](#api/CustomCommand) 和枚举使用小写 `namespace:name`，不带斜杠。Java 保留 `minecraft:`。短名唯一且空闲时也可用 `/mark`。注册仅限启动事件的同步阶段。处理器同步返回[成功或失败](#api/CustomCommandStatus)，写操作交给 [system.run](#api/system.run)。示例的成功消息表示操作已排队。

| [权限](#api/CommandPermissionLevel) | Java 的检查 |
| --- | --- |
| Any | 任意来源 |
| GameDirectors | 命令源权限等级至少 2，可包括命令方块 |
| Admin | 直接执行的玩家或专用服务端控制台，权限等级至少 2 |
| Host | 单人世界所有者本人 |
| Owner | 专用服务端控制台且权限等级至少 4 |

`cheatsRequired` 默认开启，单人世界需允许命令。示例显式关闭该要求。[来源](#api/CustomCommandOrigin) 可能没有实体。Java 将普通命令方块映射到 `sourceBlock`，未模拟 NPC 对话，`initiator` 为空。

## 参数顺序

[参数类型](#api/CustomCommandParamType) 先必选后可选，依次传给 `origin` 之后的位置。Java 每个命令最多 8 个参数，每个服务端最多 128 个命令和 128 个枚举。每个枚举包含 1 至 128 个不同的单词。枚举参数名必须等于已注册的枚举 ID。

| 类型 | 脚本收到的值 |
| --- | --- |
| Boolean、Integer、Float、String | 布尔值、数字或字符串。含空格的文本用双引号包裹 |
| Enum | 枚举中的字符串。游戏会建议可选值 |
| Location | 坐标对象，支持 Java 的相对坐标 `~ ~ ~` |
| PlayerSelector、EntitySelector | 玩家或实体数组。Java 使用原生选择器规则，最多返回 256 个目标 |
| BlockType、ItemType、EntityType | 注册表中的类型，使用 `.id` 读取标识 |

[runCommand](#api/Dimension.runCommand) 在 Java 上仍限独立的定值规则。注册命令不授予执行任意指令的权限。
