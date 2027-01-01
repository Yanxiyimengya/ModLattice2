# Java 专属脚本与加载器

新建脚本 `server_info`，平台选择 **Java 版**。资源库右键「平台」可限制 Fabric、Forge、NeoForge。已有文件以保存的平台设置为准，修改首行注释不会迁移资源。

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

| 成员 | 结果与用途 |
| --- | --- |
| [java.loader](#api/java.loader) | 当前加载器的英文小写名称。 |
| [java.currentTick](#api/java.currentTick) | 服务端脚本时钟，适合计算单次会话内的冷却时间。 |
| [java.getOnlinePlayer](#api/java.getOnlinePlayer) | 传入玩家名称，离线返回 `undefined`。 |
| [java.getDimensions](#api/java.getDimensions) | 当前服务器已加载维度的数组，不保证顺序。 |

## 客户端输入与网络

在独立的 Java 脚本中导入 `client` 注册按键。在服务端脚本中用 [java.registerMessage](#api/java.registerMessage) 声明协议。参阅[按键绑定与自定义网络消息](13-network.md)。

## 怎样复用逻辑

把可共享函数放在通用文件中，让专属文件导入它们。通用文件不能具名导入仅 Java 存在的成员，即使外面包了一层条件判断。Java 扩展不写入行为包清单，也不暴露宿主类加载器。

在三个运行目标分别进入世界。消息中的加载器名称应随构建目标改变。查看 [Java 覆盖边界](08-coverage.md)。
