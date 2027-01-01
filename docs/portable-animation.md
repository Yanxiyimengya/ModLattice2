# 自定义动画状态

状态名和片段名由资源作者定义。控制器按 transitions 的声明顺序选择第一条成立的边，每次更新最多切换一次。所有实体共享只读的动画定义，每个实体分别记录当前状态、计时、变量和混合进度。

## 制作和绑定

1. 用 `content_create` 创建 `animation` 资源，id 使用首个完整片段名。一份文件的 animations 下可放多个片段。骨骼名与绑定的 geometry 一致。
2. 用同一工具创建 `controller` 资源。下例使用了三个片段别名 folded、spin 和 pulse。状态名与别名可以不同。
3. 用 `artwork_animation_preview` 试算，再用 `artwork_animate` 提交。传入 target、animation、controller，未绑定模型或贴图时还需传入 model 和 texture。动画、模型、贴图使用资源 UUID 或虚拟路径，controller 使用完整标识符。别名默认按唯一后缀匹配，例如 spin 匹配 animation.bot.spin。有歧义时传入 aliases，例如字符串 `{"spin":"animation.bot.turn"}`。
4. 预览可额外传入 clip、state、timeMs 和 queries。例如 state 为 tucked，queries 为字符串 `{"q.is_moving":1,"q.modified_move_speed":0.5}` 时，sample.transition.to 应为 rolling。一次预览只计算一步，sample.pose 为指定片段的局部姿势，sample.transition.pose 为状态机姿势。缺失的输入会产生预览警告。检查真实游戏效果需重新导出并加载。
5. 从外部交付目录导入时，也可在 artwork_validate 和 artwork_import、artwork_sync、artwork_bind 中指定 target、controller 和 aliases。未指定控制器和别名时默认播放首个片段。

```json
{
  "format_version": "1.10.0",
  "animation_controllers": {
    "controller.animation.bot.motion": {
      "initial_state": "tucked",
      "states": {
        "tucked": {
          "animations": ["folded"],
          "transitions": [{"rolling": "q.is_moving"}],
          "blend_transition": 0.2
        },
        "rolling": {
          "animations": [{"spin": "math.clamp(q.modified_move_speed, 0, 1)"}],
          "transitions": [
            {"burst": "q.is_delayed_attacking"},
            {"tucked": "!q.is_moving"}
          ]
        },
        "burst": {
          "animations": ["pulse"],
          "transitions": [{"tucked": "q.all_animations_finished"}]
        }
      }
    }
  }
}
```

## Java 1.21.4

- Fabric、Forge、NeoForge 在导出时编译控制器和骨骼轨道。通用实体读取客户端实体的动画别名和 scripts.animate，Java 专用实体把绑定保存在工程元数据中。编辑控制器后重新导出即可。
- 每个实体当前支持一个活动控制器、一个动画集合，最多 128 个状态、64 个片段，每段最长 60 秒。支持按权重叠加、线性和 Catmull-Rom 插值、时间或曲线混合、状态变量和 remap_curve。blend_transition 配在退出的状态上。
- 表达式支持算术、比较、逻辑、三元选择及部分 math 函数。例子为 `math.sin(q.anim_time * 360) * 40 * q.modified_move_speed`。预览返回 queries 列表。攻击来自客户端挥击状态，部分速度、距离和目标查询为近似映射。控制器只决定动画播放，攻击行为需在实体上配置。
- 不执行任意 Molang 语句、控制器命令或事件。Java 无法转换的表达式和不支持的状态字段会在对应平台导出时报告。
