# 让 Agent 观察和调整粒子

在 ModLattice2 的项目 Agent 侧栏，可以直接提出这样的任务。

> 创建一个蓝色喷泉粒子，峰值约 60 个，宽、高、纵深各约 2 格。在 1.5 秒比较正面、侧面和俯视效果。检查不同种子下是否稳定，只把最佳方案写入草稿。

内置 Agent 和 ModLattice2 的全局 MCP 共享粒子工具。要直接观察图像，模型或客户端需支持图片输入。数值优化在本地运行，不需要单独的图像服务。渲染在有 WebGL 的桌面或 Electron 后台进程中按需启动。仅有 Node 的环境不提供三个视觉工具。

## MCP 调用

先绑定项目并执行 `studio_sync`。用 `project_tools` 查询下列操作的当前参数表。

```json
{"names":["particle_preview","particle_compare","particle_tune","document_edit","document_save"]}
```

下面每个 JSON 对象都是一次 `project_call` 的参数。需要观察图片时逐次调用。客户端从 MCP 的 `content` 读取 PNG 图片块，从 `structuredContent` 读取指标。图片不写入工程。用 `index_search` 返回的 UUID 或虚拟路径替换示例里的 `<path>`。新建粒子可以先调用以下操作。

```json
{"name":"content_create","arguments":{"kind":"particle","id":"lab:fountain"}}
```

### 观察

```json
{"name":"particle_preview","arguments":{"path":"<path>","seed":42,"duration":3,"times":[0.4,1.5,2.6]}}
```

- 默认读取打开的草稿，否则读取已保存版本。默认种子 42，窗口从 0 秒开始，默认长 5 秒，最多 6 秒。时间量化到 60 Hz。可指定 1 至 3 个递增时刻，也可省略，让工具按可见粒子面积和透明度估计起势、峰值和消散时刻。循环特效仅分析指定窗口。
- 默认 `view:"orthogonal"`，从 +Z、+X、+Y 观察。可选 `front`、`right`、`top`、`isometric` 单视图。背景可选 `dark` 或 `light`。固定种子重放，取景覆盖发射原点、轨迹和面片旋转半径。同一板内的时间、机位和版本共用中心及比例。
- `versions` 给出窗口内的范围、存活峰值、累计发射量、丢弃量和模拟器警告。XYZ 范围使用面片外接球保守估计，单位为格。`frames` 给出实际采样时刻、存活数和各视图与背景不同的像素比例、近白像素占比、边缘像素数和绘制限额标志。近白像素不一定意味着过曝。
- 检查 `textures` 中的缺图或缩放标志。贴图缺失时显示纯色面片。颜色、翻页和覆盖率应在贴图完整时复核。场景碰撞、子发射器和依赖实体上下文的 Molang 受现有编辑器模拟能力限制。

### 对比

```json
{"name":"particle_compare","arguments":{"path":"<path>","at":1.5,"particleEdit":"{\"components\":{\"minecraft:particle_initial_speed\":[0,2,0]}}"}}
```

从以下三种对比方式中选一种。省略 `at` 时优先选择两版都有粒子的高强度时刻。两版共用整个运动范围的并集取景。`changedPixels` 按视图顺序统计每个格子的 RGB 差异像素数，分母为 `tilePixels`，在发送图片缩放前计算。

| 参数 | A 行 | B 行 |
|---|---|---|
| `particleEdit` | 当前配置 | 应用修改后的内存候选 |
| `candidatePath` | 当前粒子 | 另一项目内粒子资源 |
| `savedBaseline:true` | 已保存配置 | 当前未保存草稿 |

`particleEdit` 是 JSON 字符串，按名称整体替换 `components`、`curves` 和 `events` 中的条目，值为 null 可删除条目。可单独设置 `texture` 和 `material`。未点名的条目保留。修改一个组件时须带上该组件中需要保留的其他字段。预览和对比均不写入文档。

### 自动迭代

```json
{"name":"particle_tune","arguments":{"path":"<path>","seed":42,"duration":3,"at":1.5,"iterations":6,"target":{"width":2,"height":2,"depth":2,"peakParticles":60}}}
```

目标至少选一项。每次从当前配置出发，默认最多 4 轮，上限 6 轮。尝试调整数值发射率、发射量和初速度，按目标的平均相对误差选择候选。约 2.5% 误差时可提前结束。固定方向点发射器需要向外展开时可转换为带随机分量的速度向量。动态表达式和参数化运动可能限制可调范围。

```json
{"name":"particle_tune","arguments":{"path":"<path>","target":{"coverage":0.08},"at":1.5,"iterations":5}}
```

`coverage` 目标用 WebGL 实测选中视角的平均像素占比，调整面片尺寸。各试次按自身完整运动取景，在同一时刻测量。最终 A/B 图使用两版并集取景，因此格子实测值与优化记录可能略有差别。

查看 `tuning.attempts`、`bestError` 和另外两个种子的 `checks`。只有改善且通过复验时才返回 `tuning.particleEdit`。若为 `unstable` 或 `no_improvement`，可以先检查警告、手动改写运动或颜色组件再比较。美术判断由具备视觉输入的 Agent 完成，误差分数仅度量指定目标。

### 应用并复验

把返回的 `hash` 和 `tuning.particleEdit` 原样传入 `document_edit`。默认创建可撤销的草稿。可以再次用 `savedBaseline:true` 比较，换种子预览，检查草稿后用最新哈希调用 `document_save`。明确需要直接保存时，`document_edit` 支持 `save:true`。发生冲突时重新同步并读取当前资源。最后运行 `project_validate`，在实际目标游戏复核效果。预览呈现 Bedrock 粒子语义，Java 导出受对应转换器支持范围限制。

## 本地验证

完成 `npm run build` 后执行 `node validation/particle-mcp.cjs`。测试通过全局 MCP 在隔离工程中创建资源，读取实际 PNG，检查可重复性、调优、对比、冲突拒绝、保存及项目校验。图片保存在 `validation/.output/particle-mcp/`。
