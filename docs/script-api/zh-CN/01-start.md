# 第一个跨平台脚本

做一个进服计数器。玩家首次进入世界时收到欢迎消息，死亡重生不会重复计数。退出再进，数字应当增加。

## 创建与补全

1. 在模组工程的资源库新建 **脚本**，选择 **通用** 和 **TypeScript**。空工程用 `main` 作为名称。已有入口时另建 `visits`，从入口写 `import "./visits.js";`。
2. 输入 `world.afterEvents.` 并按 `Ctrl+Space`。选择 [playerSpawn](#api/world.afterEvents.playerSpawn)，输入 `.subscribe(` 查看参数提示。把光标放在成员名上按 `Shift+F1` 可查阅本页的接口参考。
3. 用下面的完整示例替换练习代码并保存。运行菜单依次选择目标，按 `F5` 后进服验证。

```ts
import { world } from "@minecraft/server";

world.afterEvents.playerSpawn.subscribe(event => {
  if (!event.initialSpawn) return;
  const player = event.player;
  const key = "camp:visits";
  const visits = Number(player.getDynamicProperty(key) ?? 0) + 1;
  player.setDynamicProperty(key, visits);
  player.sendMessage("Welcome, " + player.name + " #" + visits);
});
```

## 检查结果

[读取属性](#api/Entity.getDynamicProperty)可能得到 `undefined`。示例用零作为初始值，再[保存次数](#api/Entity.setDynamicProperty)。Java 端按世界、模组和实体 UUID 保存。重开游戏验证持久化，并检查同名用户是否混用了存储键。

基岩版从行为包入口运行。无显式入口时使用 `scripts/main.js` 或对应的 TypeScript 编译结果。Java 会按依赖顺序初始化目标范围内的脚本。此处的本地导入仍写 `.js`，不要循环引用。

继续学习 [取消事件](02-events.md) · [Java 专用功能](03-java.md) · [表单](04-forms.md) · [编写教程](09-authoring.md)
