# Java 版多版本导出

同一工程可在 11 个 Minecraft 版本之间切换，共 23 种游戏版本和加载器组合。下表列的是实际测试用的版本号。每个 JAR 只供一个组合使用。没有列出的补丁版本、混合服务端、附加模组和跨版本存档都没有验证。

## 使用方法

1. 使用「通用」或「Java 版」资源。纯基岩版资源不会加入 Java 导出。
2. 打开「项目 → 导出包…」，启用多目标导出，在「Java 版游戏版本」选择游戏版本。不可用的加载器会被禁用。选择一个或多个可用加载器再导出。基岩版版本独立设置。
3. 要发布另一版本，只需重新选择游戏版本并导出。文件名包含命名空间、加载器和游戏版本。切换只影响本次导出，不会改写项目或运行目标。
4. 把匹配实例的一个 JAR 放入 mods 目录。Fabric 还需对应的完整 Fabric API 包。建议新建世界验证。导出本身不需要编译 Java 或下载依赖。

| Minecraft | Forge | NeoForge | Fabric Loader | Fabric API | Java 字节码目标 |
|---|---|---|---|---|---:|
| 1.21.4 | 54.1.0 | 21.4.109-beta | 0.16.14 | 0.119.4+1.21.4 | 21 |
| 1.21.1 | 52.1.24 | 21.1.269 | 0.16.14 | 0.116.5+1.21.1 | 21 |
| 1.20.1 | 47.3.7 | 47.1.106 | 0.16.14 | 0.92.13+1.20.1 | 17 |
| 1.19.2 | 43.5.0 | — | 0.16.14 | 0.77.0+1.19.2 | 17 |
| 1.18.2 | 40.3.0 | — | 0.16.14 | 0.77.0+1.18.2 | 17 |
| 1.17.1 | 37.1.1 | — | 0.16.14 | 0.46.1+1.17 | 16 |
| 1.16.5 | 36.2.42 | — | 0.16.14 | 0.42.0+1.16 | 8 |
| 1.15.2 | 31.2.57 | — | 0.16.14 | 0.28.5+1.15 | 8 |
| 1.14.4 | 28.2.26 | — | 0.16.14 | 0.28.5+1.14 | 8 |
| 1.13.2 | 25.0.223 | — | — | — | 8 |
| 1.12.2 | 14.23.5.2859 | — | — | — | 8 |

NeoForge 1.20.1 使用 47 系的 Forge 接口。1.21.4 测试采用表内标明的 NeoForge **beta** 构建。若要在同一游戏版本比较三个加载器，优先选择 1.21.1。

## 独立选择运行版本

在工具栏的运行菜单中打开「运行目标」，先选「平台与加载器」，再选「Java 版游戏版本」。第二行会同时显示对应的加载器版本号。保存后，构建、部署和运行使用此版本。每个工程的每个加载器分别记忆版本。通过工具栏快速切换加载器时会恢复已保存的选择。测试世界和模组按工程、加载器、游戏版本隔离。

运行需要本机的匹配客户端和 Java。编辑器保留原有的 1.21.4 测试环境。多版本测试机使用下文的依赖准备步骤，完成 prepare、libraries、fetch 和 provision 之后执行 `node runtime-java/loaders/prepare-client.cjs`。脚本校验本地缓存，在当前用户的 ModLattice/java/multi.json 登记依赖目录与 Java 安装位置。缓存需保留。Java 8 默认使用启动器的 jre-legacy，也可通过 ML_JAVA8_HOME 指定。1.17.1 使用 JDK 17，1.21 系可使用 JDK 21 或 22。仅构建或导出不要求配置客户端。

维护者更新依赖并完成实测后可用 `node runtime-java/loaders/lock-clients.cjs` 重新生成内置校验表。用 `node validation/multiversion/runtime.cjs` 对比 23 个组合的部署与导出。加上 `--launch forge-1.12.2 fabric-1.16.5 neoforge-1.21.1` 可复测三个代表版本的客户端启动和退出。

## 如何核对示例

解压 Sugar-multiversion.zip，直接打开 SugarScripts 文件夹可以查看带脚本的测试工程。Sugar 是基础工程。两者使用相同命名空间，不能同时安装。所有实测 JAR 都来自 SugarScripts。

- 允许命令后用 `/give @s mlsugar:berry` 和 `/give @s mlsugar:block1` 获取物品、方块。用 `/summon mlsugar:entity1` 观察生物模型和骨骼运动。
- 使用 `/mlsugar:check` 触发自定义命令。回到游戏，按默认绑定 G。若按键冲突，可在游戏控制设置中查找 ML Check 并重新绑定。
- 使用 `/tag @s list` 查看标记。`ml_spawn` 来自玩家出生，`ml_command` 来自命令调用后排入的任务，`ml_key` 表示服务端收到按键消息，`ml_reply` 表示客户端收到服务端回复并再发回确认。消息字段与方向定义见[可运行示例](../validation/multiversion/advanced.cjs)。
- 示例自带平坦维度和群岛地形。测试驱动会搭建观测平台，发行的模组不会自动放置该平台。传送前请准备安全落脚点。

## 兼容范围

| 功能 | 适用范围和边界 |
|---|---|
| 物品、方块、配方、交易、掉落 | 每个目标都验证了示例。1.12.2 会转换常见木材、石材、羊毛、玻璃等旧 ID 和数据值。资源转换会检查已知缺失的原版 ID，无法转换的配方或掉落会报错。1.14.4 及更早仅支持不透明方块。 |
| 生物、模型和动画 | 全部目标都验证了生物生成与骨骼运动。经典版使用友好生物基础实现，限制攻击 AI 和实体特效。旧渲染器的缩放、材质、光照和动画查询存在差异。Forge 1.14.4 和经典版不支持自定义玩家姿势。 |
| 脚本 | 1.14.4 至 1.21.4 共用 1.21.4 脚本运行库的源码，按版本适配事件、命令、交互、实体、表单和游戏接口。实机覆盖的是下文列出的行为，未逐一验证全部成员和事件。1.12.2、1.13.2 使用下文的经典版接口子集。 |
| 客户端按键与自定义网络消息 | 每个目标都实测了按键注册、按下回调及双向消息往返。消息按工程、方向、版本和字段校验，服务端从连接确定发送玩家。1.12.2 使用旧式键码和短通道名，部分键名与新版不同。 |
| 维度与地形 | 每个目标都实测了自定义平坦维度和群岛地形的区块生成。1.16.5 起写入数据包，之前通过加载器维度工厂建世界。1.16.5 及更早限制在 Y 0–255。1.16 之前的自定义地形不接受原版噪声预设、自动结构或自动装饰。经典版限固定群系。生成算法、天空、光照与出生点不保证跨版本相同。 |

### Forge 经典版脚本

1.12.2、1.13.2 与其余版本共用脚本解释器、异步调度、网络协议和客户端脚本入口，游戏对象由单独的[适配层](../runtime-java/loaders/ClassicScripts.java)提供。以下为已接入的范围。

- `system` 具有 `currentTick`、`run`、`runTimeout`、`runInterval`、`clearRun`、`runJob`、`clearJob`、`waitTicks`，以及 `startup`、`shutdown` 生命周期回调。
- `world.afterEvents` 支持 `worldLoad`、`playerJoin`、`playerSpawn`、`playerLeave`。可以广播消息、获取全部玩家或通过 `java.getOnlinePlayer(name)` 查询单个玩家。`getPlayers()` 不能使用过滤参数。
- [世界适配器](../runtime-java/loaders/ClassicWorld.java)支持种子、日期、时间、月相、难度、默认出生点，以及 `world.getDimension(id)`、`java.getDimensions()` 和 `player.dimension`。按资源名称查找自定义维度，在 1.12.2 也无需硬编码数字 ID。
- 维度支持读取玩家列表、群系、光照、区块状态、最高方块和指定坐标方块。支持 `dimension.setBlockType`、`block.setType`、相邻方块、偏移、中心坐标和红石信号。访问前请判断区块是否已加载。1.12.2 使用与资源转换相同的常见方块别名和数据值，不能表达所有现代方块状态。
- 玩家支持读取 ID、名称、位置、有效性、潜行、疾跑、着地、水中、下落、等级和已选槽位，可以发送文本和增删查标签。玩家状态属性只读。
- 可在启动事件注册无参数命令，支持 `Any` 与 `GameDirectors`。客户端支持注册按键、读取按键状态、发送与接收消息。服务端支持 `java.registerMessage`、`java.sendToPlayer` 和接收消息事件。
- 尚缺背包、计分板、表单、完整世界和实体操作、带参命令、战斗等事件。物品动作、特效实体、近战 AI、玩家姿势、粒子和 mcfunction 暂不能导出到这两个版本。编辑器导出前会检查可识别的接口、参数和资源，动态访问仍需实际测试。脚本编辑器公共补全列表不能代替目标版本检查。

## 维护方式

[版本表](../electron/application/javaTargets.json)同时驱动导出窗口、IPC 白名单、依赖、打包和测试。新增版本时先固定加载器版本和 Java 目标，再增加编译差异与验证用例。目标版本、加载器、项目输入和嵌入运行库摘要参与缓存校验。

- [资源转换器](../electron/platforms/java/portable.ts)处理模型、配方、掉落、维度和 1.12 的旧数据值。[打包代码](../electron/platforms/java/items.ts)按加载器写入元数据和运行库。Fabric 使用嵌套 JAR，Forge 1.18.2 及以上与 NeoForge 使用 JarJar，较早 Forge 将运行库移入项目独立包名。
- [编译入口](../runtime-java/loaders/build.cjs)从[共同源码](../runtime-java/1.21.4/)生成目标代码，按接口变化分层适配。采用各版实际游戏和加载器依赖编译、重映射，避免每个组合复制整套代码。经典版复用模型动画、地形采样与消息协议。Java 8 目标通过 [Jabel](https://github.com/bsideup/jabel) 和 javac 的 `--release 8` 构建。插件只在构建时使用。
- 导出器内嵌 `classes.json`、`variants.json` 和 `unavailable.json`。分发的模组只包含项目资源、元数据和 ModLattice 运行库，不包含游戏、映射、测试程序或世界存档。
- 参考资料有 [Forge 1.13.2 版本列表](https://files.minecraftforge.net/net/minecraftforge/forge/index_1.13.2.html)、[Forge 1.20.1 网络接口](https://docs.minecraftforge.net/en/1.20.1/networking/simpleimpl/)、[NeoForge 1.21.1 网络接口](https://docs.neoforged.net/docs/1.21.1/networking/)、[原版物品组件](https://www.minecraft.net/en-us/article/minecraft-java-edition-1-20-5) 和 [1.21 数据包目录更名](https://www.minecraft.net/en-us/article/minecraft-snapshot-24w21a)。

## 实测方法和结果

本轮在 Windows x64 独立游戏目录启动各版 Minecraft 客户端，使用本地测试身份和单人集成服务器。1.12.2 至 1.16.5 使用 Java 8，1.17.1 至 1.20.1 使用 Java 17，1.21 系使用 Java 22。独立的[客户端测试](../validation/multiversion/Check.java)及[经典版测试](../validation/multiversion/ClassicCheck.java)会在游戏内创建新世界，操作实际注册对象，并保存截图和结果记录。

同一工程共 23 个组合、311 条通过记录。每个组合检查物品栈、合成配方注册、交易工厂、三张掉落表、自定义维度、群岛地形、方块放置、生物生成、按键注册、脚本往返、渲染动画，共 13 条。1.18.2 及更早的 12 个组合额外调用爆炸接口。动画检查要求渲染帧间骨骼角度的变化幅度大于 15 度。脚本检查要求集成服务器出现上述四个标记。

另在 1.12.2 和 1.13.2 各运行一次 world/SugarWorld 专项测试。脚本验证在线玩家、玩家当前维度、自定义维度枚举、时间、区块状态，在 Y=247 的空气格临时放置红色羊毛，再由相邻方块回查、还原为空气并验证。两版均产生 `ml_world` 和上述四个标记。仅在一次性测试世界使用。两次附加测试与共用工程的 311 条记录分开统计。

按键由驱动在游戏内触发，未测试物理键盘。未覆盖独立服务器、多玩家同步、完整工作台操作、交易扣款、掉落概率分布、所有脚本成员、所有地形配置或长期存档。测试环境部分旧客户端有外部服务证书和可选资源警告，未验证在线认证、声音及可选材质包。通过示例不能推断旧版本具有全部新特性。

### 维护者复测命令

正常构建编辑器只需运行 `npm.cmd run build`。修改 Java 适配器后才需重生成嵌入运行库。以下命令适用于有权使用对应游戏版本的本地 Windows 测试机。预备启动器的 jre-legacy、JDK 17、JDK 22 和 jsr305 3.0.2。编译器接受 ML_JDK、ML_JDK17 的 bin 目录和 ML_JSR305 的 JAR 路径。缓存目录为 `.cache/multi`。1.21.4 正式运行库沿用项目已有的基线构建。

```powershell
node runtime-java/portable/prepare.cjs
node runtime-java/portable/libraries.cjs
node runtime-java/portable/remap.cjs
node runtime-java/loaders/fetch.cjs
node runtime-java/loaders/provision.cjs
node runtime-java/loaders/classic.cjs
node runtime-java/loaders/maps.cjs
node runtime-java/portable/registries.cjs
node runtime-java/loaders/java8.cjs
node runtime-java/loaders/build.cjs
node runtime-java/loaders/build.cjs fabric-1.21.4 forge-1.21.4 neoforge-1.21.4
node runtime-java/loaders/pack.cjs --baseline
node runtime-java/loaders/pack.cjs --baseline --check
node runtime-java/loaders/pack.cjs
node runtime-java/loaders/pack.cjs --check
npm.cmd run build
npm.cmd run test:versions
node runtime-java/loaders/build.cjs --probe
node validation/multiversion/fixture.cjs
node validation/multiversion/advanced.cjs
node validation/multiversion/game.cjs
node validation/multiversion/advanced.cjs --world
node validation/multiversion/game.cjs --world
node_modules/electron/dist/electron.exe validation/multiversion/window.cjs | Out-String
```

可单独执行 `node validation/multiversion/game.cjs forge-1.12.2 neoforge-1.21.1`。替换下方参数为实际路径即可从发布目录重新导出并逐个核对实机加载文件的 SHA-256。缺少匹配记录、截图或检查项时会中止。输出的示例包包含源码、对应模组、记录、截图和校验清单。

```powershell
node validation/multiversion/evidence.cjs <Windows发布目录> <基础工程> <脚本工程> <窗口测试输出目录> <世界读写测试工程>
```

只验证现有运行库时，在 build.cjs 之后直接执行 `node runtime-java/loaders/pack.cjs --check`，跳过写入步骤。该检查逐项对比所有非基线目标的 class 文件字节。

给 window.cjs 传入 Windows 发布目录会使用发布目录内的页面、预加载脚本和导出器。用 `node validation/multiversion/report.cjs <Sugar-multiversion.zip 路径>` 可在示例压缩包旁生成离线报告 verification.html。点击版本和加载器交叉处的数字可查看截图、检查项、脚本标记与 JAR 校验值。

## 储物方块专项验证

[使用教程](block-storage.md)介绍如何启用储物组件。以下命令复用上面的编译依赖和游戏安装。探针装在独立的测试模组中，正常导出不会包含它。

```powershell
node --test validation/multiversion/storage.test.cjs
node runtime-java/loaders/build.cjs --probe --storage
node validation/multiversion/advanced.cjs --storage
node validation/multiversion/game.cjs --storage
node runtime-java/loaders/build.cjs --probe --storage --menu forge-1.12.2 fabric-1.21.4 forge-1.21.4 neoforge-1.21.4
node validation/multiversion/game.cjs --storage --menu forge-1.12.2 fabric-1.21.4 forge-1.21.4 neoforge-1.21.4
node validation/multiversion/storage-evidence.cjs
node validation/multiversion/bedrock-storage.cjs --example
node validation/multiversion/bedrock-storage.cjs --launch
node validation/multiversion/bedrock-storage.cjs --launch --form
node_modules/electron/dist/electron.exe validation/multiversion/window.cjs --storage | Out-String
```

Java 专项检查在服务端向第 1 格放入 3 件物品，通用脚本把它们移到第 18 格，检查另一实例和拆除重建。退出游戏后按 JAR 摘要匹配运行记录，并在主世界区块文件中查找数据、物品和槽位标记。菜单探针额外调用方块交互，检查客户端实际打开的容器及同步物品。基岩版 `--launch` 在独立平坦世界启动两次，记录存档重载和掉落数量。客户端需启用内容日志文件。

`--launch --form` 会另开一次交互测试，角色手持 3 个命名苹果并对准储物方块。使用方块后先点 ↓ 存入，再点 ↑ 取回。程序从游戏背包和容器核对物品。日志缓冲时，可以在本次输出的 `PROJECT` 文件夹下创建空文件 `finish-form` 提前结束检查。

收集证据时将各次运行打印的路径传给下面的命令。Java 参数取 `advanced.cjs --storage` 生成的工程目录。三个基岩参数依次取 `--launch`、`--example`、`--launch --form` 的输出父目录。命令用发布目录内的导出器重新构建，核对实测包的 SHA-256，写出 `Storage.zip` 与 `verification.json`。

```powershell
node validation/multiversion/storage-evidence.cjs --publish <Windows发布目录> <Java储物工程> <基岩重载目录> <教程示例目录> <窗口测试输出目录> <基岩表单目录>
```

## 加工机专项验证

运行库、测试工程和窗口脚本复用储物组件的验证流程。以下命令使用已构建的运行库和游戏测试依赖。表单测试中先投料，等加工结束后点 ↻，再点 ↑ 取出产物。

```powershell
node runtime-java/loaders/build.cjs --probe --machine
node validation/multiversion/advanced.cjs --machine
node validation/multiversion/game.cjs --machine
node validation/multiversion/storage-evidence.cjs --machine
node validation/multiversion/bedrock-storage.cjs --machine --example
node validation/multiversion/bedrock-storage.cjs --machine --launch
node validation/multiversion/bedrock-storage.cjs --machine --launch --form
node_modules/electron/dist/electron.exe validation/multiversion/window.cjs <Windows发布目录> --machine | Out-String
node validation/multiversion/storage-evidence.cjs --machine --publish <Windows发布目录> <Java机器工程> <基岩重载目录> <教程示例目录> <窗口测试输出目录> <基岩表单目录>
```

Java 专项用脚本给缺能的机器充能并暂停、恢复，断言加工前后的材料、能量和进度。在 1.12.2 与 1.21.4 额外校验客户端面板同步。基岩版在加工中途暂停，重启游戏后恢复处理并检查成品。示例中的供能脚本和测试工程各自导出，摘要在 `verification.json` 中单独记录。
