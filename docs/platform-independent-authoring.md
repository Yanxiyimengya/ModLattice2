# ModLattice 平台无关开发架构调研与迁移方案

本文是设计提案。文中的新路径、接口和诊断码用于说明目标行为，当前版本尚未实现。调研依据为当前工作区源码、项目已有验证记录和平台官方资料。

## 一、核心决策

让工程拥有唯一的可编辑工作区。资源由稳定 ID 标识，用户通过逻辑路径操作资源。每次运行或导出时，从同一份不可变快照为每个目标独立解析资源、脚本和能力。切换平台不重新挂载工作区，不重写源码。

保留 Electron、Vue、Lattice UI、工程内核和两端现有运行机制。先提取能独立验证的公共语义，逐类迁移资源。导入原生包、查看原生文件和无损回写继续由各自适配器负责。

### 现有代码中的边界

| 位置 | 现状与影响 | 建议 |
| --- | --- | --- |
| [kernel/types.ts](../electron/kernel/types.ts)、[shared.ts](../electron/kernel/shared.ts)、[paths.ts](../electron/kernel/paths.ts) | 已有 UUID、引用、快照、共享字段和受控磁盘路径 | 保留 v1 存储，先建立独立的逻辑索引 |
| [composition.ts](../electron/composition.ts)、[nativeProject.ts](../electron/application/nativeProject.ts)、[platform.ts](../electron/application/platform.ts) | 默认构建配置决定工作区驱动，当前只注册 Bedrock。工作区同时负责挂载、编辑、构建和打包 | 拆出工作区服务、导入器、构建目标注册表。只增加一个 Java 工作区仍然会让目标决定编辑格式 |
| [portable.ts](../electron/platforms/bedrock/workspace/portable.ts)、[families.ts](../electron/platforms/bedrock/workspace/families.ts) | Java 从 Bedrock 文件索引和渲染结果提取数据，部分 Java 文件已在这里生成 | 将原生解码、共享语义和 Java 文件生成分开。现有 `PortableContent` 含 Java 输出细节，只作过渡 |
| [itemTargets.ts](../electron/application/itemTargets.ts)、[java/items.ts](../electron/platforms/java/items.ts) | 已有范围、加载器、默认配置和按运行版本临时构造的配置 | 抽出唯一的目标解析器，保留运行和导出各自的选项及版本锁 |
| [scriptApi.ts](../electron/platforms/bedrock/workspace/scriptApi.ts)、[storage.ts](../electron/platforms/bedrock/storage.ts)、[scriptProgram.ts](../electron/platforms/bedrock/workspace/scriptProgram.ts) | 已有从 `@modlattice/core` 导入的 `blockEntities`，但类型引用了 Bedrock 的 Block，基岩端将整个 core 模块重写到储物实现，Java 端仅识别这一项 core 值导入 | 以储物为回归样例，按导出符号绑定，逐步移除公共声明对平台类型的依赖 |
| [scriptBundle.ts](../electron/platforms/bedrock/workspace/scriptBundle.ts)、[scriptValidation.ts](../electron/platforms/bedrock/workspace/scriptValidation.ts) | 简单规则可先走动作编译，其余脚本进入指令编译，经典版成员检查位于后一条路径 | 在选择优化路径前采集需求，区分可由规则实现和必须由运行时实现的能力 |

## 二、目标架构与依赖方向

```mermaid
flowchart TD
  UI["资源树 · 检查器 · 语言服务 · Agent · 编辑器插件"] --> WS["中立工作区 / 逻辑路径索引"]
  WS --> K["ProjectStore / ProjectSnapshot"]
  K --> M["共享资源图 + JS 模块图 + 源位置"]
  M --> P["按目标选变体、解析依赖、验证能力"]
  T["构建目标 + 适配器能力表"] --> P
  P --> B["Bedrock 适配器"]
  P --> J["Java 适配器"]
  B --> BP["行为包 / 资源包 / 原生脚本模块"]
  J --> JL["版本与加载器绑定 / 资源生成 / 指令 VM"]
  JL --> JAR["目标 JAR"]
```

建议按职责新增模块，以下名字仅用于明确边界。

- `electron/application/workspace/` 管理编辑事务、逻辑定位、迁移别名与变更通知。原生预览目录是派生物，只允许经工作区事务回写。
- `electron/domain/` 定义资源类型、字段约束、引用和脚本公共契约。它可以依赖内核类型，不导入任何平台模块、Electron 或 Vue。
- `electron/compiler/` 解析目标和模块依赖、检查能力、生成带来源的构建计划。通用层不生成包路径、加载器元数据或 Java VM 操作码。
- `electron/platforms/{bedrock,java}/` 各自提供目标描述、能力数据、原生读写和输出。Java 在内部组合版本族、加载器与个别版本补丁。仅组合入口组装实现，工程文件不能指定要执行的适配器代码。

沿用 [内核构建器](../electron/kernel/build.ts) 的计划和缓存机制。给两个后端同一种输入，构建器外的目标解析服务可按如下方式组织。

```ts
interface TargetAdapter {
  resolve(request: TargetRequest): ResolvedTarget
  capabilities(target: ResolvedTarget): CapabilitySet
  plan(input: ResolvedProject, target: ResolvedTarget): BuildPlan
}
```

`ResolvedProject` 只含本目标选中的资源、脚本模块、专属扩展和来源映射。适配器返回的计划接入已有 `BuildAdapter.plan`。公共层只依赖接口。第一阶段允许旧路径经独立兼容读入器生成共享数据，最终以“移除 Bedrock 读入器后新建纯 Java 工程仍可编辑、构建、运行”为验收条件。

## 三、统一资源身份和路径

| 概念 | 示例 | 用途 |
| --- | --- | --- |
| 资源 ID | UUID | 跨资源引用、重命名、撤销、插件操作 |
| 游戏注册键 | `demo:lamp` | 游戏内查找，同一资源类型内按目标检查冲突 |
| 逻辑路径 | `blocks/lamp.json`、`textures/blocks/lamp.png`、`scripts/main.js` | 资源树、标签页、相对导入、搜索、报错和 Agent |
| 磁盘记录 | `content/<uuid>.json`、`assets/<uuid>.json`、`sources/<uuid>.js` | 沿用内核存储，文件扩展名按实际源文件保留 |
| 原生来源或产物 | `BP/scripts/main.js`、`RP/…`、JAR 中的 `assets/…` 或 `data/…` | 导入追溯、原生视图和产物检查。Java 脚本可能只输出指令数据 |

逻辑路径是工作区视图。第一步无需把工程文件移动到新的物理目录。路径不携带目标信息，资源属性记录可用范围。独立平台入口可显式组织为 `scripts/java/client.js`、`scripts/bedrock/forms.js`，目录名只帮助阅读，权限和选择以声明为准。

1. 建立双向索引 `id ↔ logicalPath`，额外保存 `(来源包 ID, 原生路径, 成员) → id` 和 `id → 原生位置[]`。聚合文件可对应多个成员，生成文件也可有多个来源。旧包可能使用 `behavior_packs/<name>/`，不能用字符串裁掉前三个字符。
2. 首次打开按资源种类、已有文件名和包身份生成视图，保留相对目录。大小写、Unicode 规范化、同名多包冲突要先检测。冲突使用稳定来源限定名，禁止后写覆盖。旧地址只用于导入和历史定位，歧义必须报告。
3. 移动文件保持 UUID 和游戏注册键。用模块解析器及 AST 更新相关相对导入，同一次事务提交索引、引用、源码与别名，支持预览、撤销和重做。修改注册键是另一项显式操作。
4. 每个共享字段有唯一写入方。例如 `maxStackSize` 由共享物品定义持有，原生编解码器把它映射到对应字段。导入的未知字段、注释、原始字节及平台专属数据留在原生来源中，沿用 [codec.ts](../electron/platforms/bedrock/workspace/codec.ts) 的槽位策略。原生修改与共享修改冲突时要求合并。
5. 先处理脚本、物品和纹理。尚未建模的原生资源保留原始内容和平台范围，显示在原生视图。缺少转换器的通用资源必须报告失败，禁止静默丢弃。

### 专属字段、变体与引用

复用现有 `common / bedrock / java` 和加载器掩码。共享字段进入资源记录，平台独有字段可放在已支持的 `extensions/<platform>/<uuid>.json`。目标选择器只允许声明式数据，引用继续使用 UUID。沿用旧工程未标范围时的归属和配方引用推导规则，迁移前后逐目标比较资源集合。

建议以共享值为基础，随后应用平台、加载器或版本条件下的覆盖。两个条件同时命中且写入同一字段时，只有更具体的条件可覆盖较宽条件。互不包含的条件发生冲突就报错，允许通过明确的交集变体解决。数组默认整段替换，带稳定成员 ID 的集合才按成员合并。每个结果字段保留来源，便于查看最终值和撤销覆盖。

对每个目标先选资源与变体，再解析引用闭包。通用配方引用 Java 专属物品时，基岩目标必须提供替代引用或显式收窄配方范围。错误应指向配方字段并列出依赖链。不得通过引用自动扩大专属资源范围。

## 四、统一 JS API，分开执行机制

### 面向作者的模块

| 模块 | 可引用的范围 | 示例 |
| --- | --- | --- |
| `@modlattice/core` | 公共及平台脚本，具体成员按能力检查 | 事件、玩家、方块、世界、调度、现有 `blockEntities` |
| `@modlattice/bedrock` | 仅基岩版 | 平台专属表单、动态属性等封装。原生脚本可直接使用匹配版本的 `@minecraft/*` |
| `@modlattice/java` | 仅 Java 版，区分客户端和服务端 | 复用现有按键、消息通道等绑定，按需新增加载器专属子模块 |
| 工程内相对模块 | 导入方所选目标均能解析 | 业务规则、纯函数、共享类型 |

公共 API 由 ModLattice 自己定义类型与语义，独立发布契约版本。可沿用熟悉的命名，避免把平台对象直接暴露到公共声明中。第一批只包含有双端实现或明确目标限制的成员。下面是新接口提案。

```js
// scripts/main.js
import { events } from "@modlattice/core"

events.blockPlaced.subscribe(({ player, block }) => {
  if (block.typeId === "demo:lamp") {
    player.sendMessage("灯已放置")
  }
})
```

为 `events.blockPlaced` 定义可测试的契约。只在逻辑服务端通知玩家成功放置，失败或取消时不通知。同一次操作按主放置位置通知一次，方块类型、维度和位置取成功时的快照。事件只读，无法取消。若适配器需要延迟确认，明确最大延迟、玩家离开或方块被替换时的行为。未能满足约定的目标须标记限制或不支持。事件携带的快照与 `blockEntities.get` 所需的实时方块句柄应使用不同类型。

### 编译和运行

1. 共用 TypeScript 语法树、模块解析、符号绑定、来源映射和受支持的 JS 子集。提取能力需求时记录符号、参数约束、使用端和原始行列。公共脚本依赖的纯 JS 辅助模块也纳入检查。无法静态确认的动态 API 访问在可移植模式下给出明确诊断。
2. 用同一份契约生成公共声明、补全、文档索引、编译器校验和适配器必须实现的绑定列表。每个成员含稳定能力 ID、参数与返回类型、调用阶段、执行端、版本和行为测试。保留公共类型与平台类型之间的显式转换。
3. 基岩端将选中的 core 导出绑定到包内生成的 JS 模块，按需注入原生 SDK 依赖和入口。拆开 [储物模块安装逻辑](../electron/platforms/bedrock/storage.ts)，只使用事件的工程不应被附加储物版本门槛。微软提供 [playerPlaceBlock 事件](https://learn.microsoft.com/en-us/minecraft/creator/scriptapi/minecraft/server/worldafterevents?view=minecraft-bedrock-stable)，由适配器转换事件对象并处理生命周期。
4. Java 端保留现有脚本指令编码、VM 和运行库。将公共符号映射为有版本的宿主调用，按目标选择 Java 实现。可证明等价的简单规则仍可编译为动作或数据包函数。任何优化都要声明适用条件，并通过与通用实现相同的行为测试。
5. 不要求两端共用可执行字节码。公共层共享的是模块图、类型、调用语义和来源。基岩端可生成 JS，Java 端可生成指令数据。Electron 主进程继续只解析和编译工程脚本。

### 平台独有功能怎样接入

对新工程声明入口及其目标，例如 `scripts/main.js` 用于所有服务端，`scripts/java/client.js` 仅用于 Java 客户端，`scripts/bedrock/forms.js` 仅用于基岩端。先选入口，再沿静态导入构图。公共逻辑需要不同实现时，允许为同一个工程模块声明按目标选择的实现，所有实现须满足同一签名。每个目标必须恰好选中一个实现。

公共模块直接导入平台包应被拒绝，即使调用在运行时的 `if` 分支里。跨端通信只能通过声明过的消息通道。服务端逻辑不能加载客户端类，单人游戏也需区分逻辑端。[Forge 逻辑端说明](https://docs.minecraftforge.net/en/1.12.x/concepts/sides/)

旧工程先沿用已有入口顺序和模块副作用。已有通用脚本的 `@minecraft/server` 导入由兼容层识别，只有验证过等价关系的符号才可自动迁移。原生基岩脚本不强制转换。提供 AST 级预览、差异和回退，避免全局替换模块名。保留 `@modlattice/java` 和既有储物 API 的兼容入口。

编辑器插件 JS 库与游戏脚本分开解析。[现有插件管理器](../electron/extensions/manager.ts) 使用提供者和版本锁定库，命令经宿主预览提交。插件操作可逐步改为传递资源 ID、逻辑路径和修订号。若要发布游戏可用库，需单独声明游戏入口、目标、依赖锁和所需能力，随工程可复现构建。禁止把编辑器命令、宿主权限或仅存在于本机的插件依赖带入游戏。

## 五、版本与能力模型

### 每次构建只解析一次目标

将用户选择与已解析目标分开。运行和导出保留各自选择，使用同一解析器。保存的默认配置只提供初始值，临时选择不回写工程。当前 [Java 目标表](../electron/application/javaTargets.json) 包含 11 个游戏版本、23 种加载器组合，应作为合法组合的初始来源。完整目标还需包含以下信息。

| 维度 | 基岩版 | Java 版 |
| --- | --- | --- |
| 游戏与内容 | 游戏版本、最低引擎版本、各资源格式版本 | 游戏版本、注册表、资源包与数据包格式 |
| API 与运行库 | 各脚本模块版本、稳定或预览通道、实验开关 | 加载器和版本、Fabric API 等依赖、字节码目标、ModLattice 运行库及指令协议 |
| 共同维度 | 公共 API 版本、执行端、构建模式、适配器和能力表版本 | 同左 |

基岩包的最低引擎版本和脚本模块版本是不同约束，预览 API 不能套用稳定版兼容推断。[包清单规范](https://learn.microsoft.com/en-us/minecraft/creator/reference/content/addonsreference/packmanifest?view=minecraft-bedrock-stable) · [脚本模块版本规则](https://learn.microsoft.com/en-us/minecraft/creator/documents/scripting/versioning?view=minecraft-bedrock-stable)

### 能力判定

按“资源或符号 × 目标 × 使用条件”解析，分别记录游戏是否具备、适配器是否绑定、支持条件、行为验证证据。能力表可由平台基线、版本族、加载器和精确版本补丁组合生成，发布时展开为每个受支持组合的确定结果。不要用全局 `scripts: true` 或一个 `classic` 开关推断所有成员可用。

| 结果 | 行为 |
| --- | --- |
| 原生支持 / 等价适配 | 允许，保留选用实现和验证记录 |
| 有条件支持 | 检查参数、执行端、实验开关或依赖等条件，缺少条件时指出具体要求 |
| 有损替代 | 仅在工程显式声明替代策略时使用，记录差异 |
| 游戏缺失 / 适配器缺失 | 分开诊断，阻止受影响目标构建 |
| 未知 | 与已知缺失区分。新增能力默认不对外承诺，已有实现可沿用兼容模式并标记测试覆盖情况 |

语言服务、检查器、Agent、预检、运行和导出调用同一解析器。通用代码以工程明确选择的支持目标集合为准，默认补全取交集，按需查看其他成员和受限目标。单次运行只阻断当前目标。多目标导出按目标报告成功与失败，不能将部分成功标为全部成功。

缓存键包含快照相关输入、有效目标、覆盖结果、契约版本、适配器版本、能力数据和运行库指纹。即使源码未变更，切换游戏版本也应重新解析目标。同一目标重复构建应命中缓存。

## 六、用现有两条错误验收

### Java 1.16.5 引用深板岩

[Java 原版更新记录](https://www.minecraft.net/en-us/article/caves---cliffs--part-i-out-today-java) 与仓库的 [缺失资源表](../electron/platforms/java/unavailable.json) 能解释该限制。[当前检查器](../electron/platforms/java/portable.ts) 调用 `reject(ns, value)` 时仅提供命名空间，因此 `diamond_world` 本身不能定位具体文件或字段。

在解析引用时保留资源 ID、逻辑路径、字段位置和变体来源。建议诊断为 `RESOURCE_UNAVAILABLE · Java 1.16.5 · minecraft:deepslate`，点击跳到实际引用。允许作者对特定字段配置旧版替代物，例如石头，且只在该目标生效。石头与深板岩存在行为差异，默认不替换。切回支持深板岩的目标后仍应读到原值。

假设某地形资源有一层稳定标识为 `base` 的岩层，可在该资源的 Java 扩展记录中表达如下选择。此例只演示拟议的数据格式，现有日志无法确定深板岩引用来自哪一层。

```json
{
  "variants": [{
    "when": { "gameVersions": ["1.16.5"] },
    "override": {
      "field": ["terrain", "layersById", "base", "block"],
      "expected": "minecraft:deepslate",
      "value": "minecraft:stone"
    }
  }]
}
```

若基础值已被作者改动或成员不存在，标记覆盖过期并提示检查。禁止按数组下标误改另一层，也不做全项目同名替换。

### Forge 1.12.2 缺少放置后事件

当前 [编译器成员表](../electron/platforms/bedrock/workspace/scriptValidation.ts) 和 [ClassicScripts.java](../runtime-java/loaders/ClassicScripts.java) 都只绑定四个世界后置事件。已有 [现代 Fabric 放置钩子](../runtime-java/1.21.4/FabricPlacementMixin.java) 和 [延迟确认逻辑](../runtime-java/1.21.4/ScriptHooks.java) 可作参考，但不能据此承诺旧版支持。

建议诊断为 `scripts/main.js:344 · Forge 1.12.2 · ADAPTER_MISSING · events.blockPlaced`，保留原符号供展开查看。为经典版单独评估放置事件、取消结果和提交时机。在集成服务器、独立服务器分别验证普通放置、被取消、双格方块、非玩家放置、立即替换、重复通知和玩家离线。通过后同步开放运行库绑定、能力数据和补全。只删除白名单检查仍无法产生事件。

不同加载器的事件优先级、取消和钩子机制需要各自验证。[Forge 1.12 事件](https://docs.minecraftforge.net/en/1.12.x/events/intro/) · [NeoForge 事件](https://docs.neoforged.net/docs/concepts/events/) · [Fabric 事件](https://docs.fabricmc.net/develop/events/)

## 七、实施顺序和退出条件

| 阶段 | 交付 | 通过条件 |
| --- | --- | --- |
| 0  固定基线 | 保存旧工程样本、各目标资源集合、解包后的产物摘要和两条错误的最小复现 | 覆盖纯基岩、纯 Java、通用、混合和多包同名工程。显式记录原有缺口 |
| 1  路径与诊断 | 在原工作区外提供逻辑索引，扩展 [错误定位](../electron/diagnostics/issue.ts) 和 [IPC 校验](../electron/diagnostics/location.ts)，保留目标、能力、资源 ID、字段或行列。先接脚本、物品、纹理 | 切换目标后标签页、搜索、右键插件和诊断位置稳定。重命名后相对导入、撤销和旧链接可用。未编辑的工程字节不变 |
| 2  统一目标与能力 | 从现有版本表、资源表、经典版绑定和基岩 SDK 信息生成首批能力数据，先接两条示例 | 同一目标在补全、预检和构建中结果一致。切换运行目标不修改导出偏好，缓存不串用 |
| 3  双端最小验证 | 一个物品、一张纹理、一个可放置方块、一段公共事件脚本。先接一个固定基岩稳定目标与 Java 1.21.4 的一个加载器 | 同一源码分别产出包和 JAR。成功放置只收到一次消息，取消时无消息。旧版给出预期诊断，储物工程无回归 |
| 4  解耦编辑与构建 | 中立工作区接管创建、提交和变更监听，构建后端独立注册。按物品、配方、方块、实体、世界生成逐类迁移 | 新建纯 Java 样例无需创建 BP/RP 或解析 Bedrock JSON。原生基岩包保留未知字段与无损回写能力 |
| 5  扩大版本覆盖 | 每个新增能力同时交付绑定、表项、类型、负例和运行证据。旧版放置事件作为独立任务 | 对目标表中全部组合运行静态及构建测试。行为测试按能力记录实际覆盖，不能用 JAR 生成成功代替游戏事件验证 |

迁移期每类资源只有一个写入入口。可让新旧读入器并行计算并比较结果，禁止双写。优先沿用 v1 可表达的数据，新增必需字段或破坏旧版读写语义时，再使用 [迁移机制](../electron/kernel/migrations.ts) 预览差异并保留原件。回退时关闭新读入器或恢复迁移前副本。

验证可扩展 [工程内核测试](../validation/migration/kernel.cjs)、[通用物品测试](../validation/migration/portable-items.test.cjs)、[多版本产物测试](../validation/multiversion/export.test.cjs)、[运行目标测试](../validation/multiversion/runtime.cjs) 和 [储物验证](../validation/multiversion/storage.test.cjs)。在模块边界检查中禁止公共层导入任一平台实现，并禁止 Java 后端直接导入 Bedrock 工作区。旧工程兼容读入器只在组合入口接线。

### 编辑器呈现

复用现有运行目标选择器和 Lattice UI。编辑区不新增常驻说明栏。资源树默认只显示逻辑路径，专属或有覆盖的资源显示一个带提示的图标。检查器按“共享值、当前目标覆盖、最终值”紧凑展示，未覆盖的行只显示一个值。问题列表默认显示路径、行号、目标和原因，展开后再看原生路径、依赖链与可用替代。图标提供键盘焦点和无障碍名称，不能仅靠色彩区分状态。

### 首个可合并改动

为 `scripts/main.js` 实现双向逻辑定位，并让 1.12.2 的事件错误跳回原始第 344 行。并行补充 1.16.5 资源校验的字段来源。用同一工程切换版本验证源码、工程哈希和导出物语义不变，再开始改写公共 API。这样首轮就能验证路径、来源和目标三者是否真正分离。
