# 近战命中与效果

**通用脚本** · 给测试玩家添加 `frost` 标签，近战攻击生物，观察两秒左右的减速。移除标签后再对照。

```ts
import { world } from "@minecraft/server";

world.afterEvents.entityHitEntity.subscribe(event => {
  const attacker = event.damagingEntity;
  const target = event.hitEntity;
  if (!attacker.hasTag("frost") || !target.isValid) return;
  target.addEffect("minecraft:slowness", 40, { amplifier: 0 });
});
```

[近战命中](#api/world.afterEvents.entityHitEntity) 与 [受到伤害](#api/world.afterEvents.entityHurt) 表示不同阶段。示例使用 [addEffect](#api/Entity.addEffect) 并指定持续刻数和等级。不同加载器对格挡、致命伤和死亡顺序的处理需要实测。

[伤害前](#api/world.beforeEvents.entityHurt) 可以同步取消，不能直接改写伤害值。不要在同一伤害回调里无条件重新造成伤害。用投射物组件的 `shoot` 发射，订阅[投射物命中](12-impacts.md)区分方块和实体。
