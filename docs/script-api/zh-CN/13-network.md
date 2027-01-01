# 按键绑定与自定义网络消息

在同一个工程中新建两个 **Java 版** TypeScript 脚本。这里使用 ModLattice 1.6.4 和 Java 1.21.4。适用于 Fabric、Forge、NeoForge。客户端和服务端需安装同一份导出模组。先保存服务端声明，再编写客户端，编辑器可以在发送方法的 ID 引号中提示当前方向可用的通道。

## 服务端脚本 signal_server.ts

在文件顶层调用 [java.registerMessage](#api/java.registerMessage)，用字面量声明双方共用的消息格式。[服务端接收](#api/java.afterEvents.messageReceive)时，`player` 来自实际连接。示例在服务端检查玩家资格和 40 刻冷却，再用 [java.sendToPlayer](#api/java.sendToPlayer) 只回复发送者。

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

## 客户端脚本 signal_client.ts

在文件顶层用 [client.registerKeyBinding](#api/client.registerKeyBinding) 注册可改绑的 G 键。[keyInput](#api/client.afterEvents.keyInput) 报告按下和松开。示例只在按下时用 [sendToServer](#api/client.sendToServer) 发送请求。[收到回包](#api/client.afterEvents.messageReceive)后用 [showActionBar](#api/client.showActionBar) 显示服务器判定的结果。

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

## 实际操作

1. 导出并进入新世界。按 G，未加入营地会显示提示。如果 G 与其他动作冲突，请在「选项 → 控制 → 按键绑定」中搜索 `Camp signal` 并改绑。
2. 在允许命令的测试世界执行 `/tag @s add camp_member`。再按键，检查动作栏回执和 `/tag @s list`。40 刻内再次按下应提示冷却。
3. 改绑到 J，核对 [getKeyName](#api/client.getKeyName) 显示的实际键名。按住只触发一次，打开聊天或菜单会释放按住状态。需要持续状态时可读 [isKeyDown](#api/client.isKeyDown)。跳跃或潜行可以直接用[通用输入事件](14-input.md)。

## 约束

| 项目 | 规则 |
| --- | --- |
| 执行端 | 导入 `client` 的模块在客户端运行。与 `java`、`@minecraft/server` 的运行时导入分开，不能跨端相互导入。客户端回调必须同步。断开连接后重建脚本状态 |
| 声明 | 每个目标模组最多 32 个按键和 64 个消息 ID。使用小写 `namespace:name`，避开 `minecraft:`。默认按键用 `key.keyboard.g` 等键盘名称。修改声明后重新构建并重启游戏 |
| 消息 | 方向为 `clientToServer`、`serverToClient` 或 `both`。双方版本号相同且在 1 到 65535 之间，消息限定在所属模组内 |
| 数据 | 最多 16 个必填字段。类型为 `boolean`、`string`、`integer`（有符号 32 位）或 `number`（有限数）。单字符串最多 1024 个 UTF-16 代码单元。JSON 正文最多 4096 个 UTF-8 字节。拒绝额外字段和嵌套对象 |
| 频率 | 每条连接每个方向在 20 刻内最多 16 条，所有通道共用。发送返回 true 表示本地已提交。需要确认业务成功时等待回包 |

`system.sendScriptEvent` 只在服务端本地传递。客户端不应决定玩家身份、伤害或物品数量。涉及目标时还要在服务端核对维度、距离和权限。
