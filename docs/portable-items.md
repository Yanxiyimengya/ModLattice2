# 通用物品

## 在编辑器里制作一个可食用物品

1. 新建工程，默认平台选「通用」。命名空间可用 `orchard`，使用 2 到 64 个小写英文字母、数字或下划线，首字符为字母。
2. 从项目资源的「＋」创建物品。资源 ID 填 `berry`，名称填「浆果」，预设选食物。编辑器生成一张可替换的基础贴图。需要合成时另建配方，自行指定材料与产物。
3. 在检查器中修改名称与食物的饥饿恢复值并保存。图片可以拖入替换。可从名称旁的按钮编辑翻译，或从「项目」菜单、项目设置和快捷键 `Ctrl+Alt+L` 打开本地化。
4. 从项目菜单打开导出，选择需要的目标。保存位置应在工程外。每次生成独立的 `ModLattice-*` 子目录，结果页分别显示文件和失败原因。关闭「多目标导出」仍可使用原有基岩版输出选项。
5. 基岩版导入 `.mcaddon` 并在世界中启用行为包与资源包。Java 版只安装对应加载器的 JAR，放进该实例的 `mods`，Fabric 还要安装下表的 Fabric API。运行库已内嵌。进入世界，使用 `/give @s orchard:berry`。用饥饿值未满的生存玩家按住使用键食用。

|目标|目标环境示例|产物|
|---|---|---|
|Bedrock|导出 1.26.70，Windows 正式版 1.26.7101.0|bedrock-1.26.70.mcaddon|
|Fabric|Minecraft 1.21.4，Java 21，Loader 0.16.14，Fabric API 0.119.4+1.21.4|mlsugar-fabric-1.21.4.jar|
|Forge|Minecraft 1.21.4，Java 21，54.1.0|mlsugar-forge-1.21.4.jar|
|NeoForge|Minecraft 1.21.4，Java 21，21.4.109-beta|mlsugar-neoforge-1.21.4.jar|

## 从编辑器测试

保存首件通用物品后，工具栏的运行目标会增加 Java Fabric、Java Forge 和 Java NeoForge。点选其一，按 F5 启动本机单人客户端。第一次进入游戏时新建一个允许命令的测试世界。可从运行菜单复制第一个通用物品的 `/give` 命令。游戏内更改不会回写创作工程。退出游戏后再按 F5 即可测试改动。

每个工程与加载器分别使用编辑器用户数据目录下的 `java/<加载器>-<实例标识>`，保留各自的测试存档。构建只生成 JAR，重新部署会更新该实例的 `mods/project.jar`，F5 还会启动游戏并把日志送到输出面板。停止按钮只请求本次启动的游戏窗口正常关闭。若实例目录出现外部模组或文件被外部换掉，部署会报冲突。

在 Windows Java 21 开发环境中，准备 `client-lock.json` 所列的 1.21.4 本地安装、Forge 和 NeoForge 依赖、已安装的 Java 21 以及单独的 Fabric 依赖目录。运行 `node runtime-java/1.21.4/prepare-client.cjs <.minecraft> <Java21目录> <Fabric依赖目录>`。脚本按锁文件核对依赖，将 Fabric 的 9 个文件和本机路径配置保存在 `%LOCALAPPDATA%/ModLattice/java/1.21.4`。游戏文件继续从本机读取。该流程不读取启动器账户，不在工程中保存凭据，也不安装其他游戏版本。

## 持久化和构建

- `electron/application/itemTargets.ts` 集中声明 `items.v1` 的目标、预设、可覆盖字段和配置锁。工程格式保持 v1。保留 Bedrock debug 和 release。新建通用或 Java 工程时即创建三个 Java 发布配置。首次向基岩版工程添加通用或 Java 资源时补齐所需配置。物品、基础贴图、图集和译名一起保存。导出选择仅存在于对话框内。
- `properties.scope` 支持 `common`、`bedrock`、`java`。Java 可通过 `properties.loaders` 限定加载器，例如 `["forge","neoforge"]`。未标注的旧物品和配方保留原生作用域。通用物品允许引用原来导入的未标注贴图。显式排除目标的资源不得作为通用物品必需的图标或配方结果。完整编辑挂载保留全部源文件，发布时按范围选择。
- `electron/platforms/bedrock/workspace/portable.ts` 解析快照、UUID 边、词法槽和翻译绑定。物品 ID 决定游戏注册键，UUID 决定引用，显示名可以相同。P1 共用名称、图标、堆叠、食物营养、饱和度倍率、食用时长和饱食可用开关。其他原生组件仅由 Bedrock 处理。Java 接受方形 PNG、1–64 堆叠、0–20 营养、0–10 饱和度倍率、0.05–60 秒食用时间。无序配方最多九格，限工作台、白名单原版材料及本工程可见的物品。冲突配方须调整材料。自定义脚本、装备、实体、复杂配方和跨版本迁移尚未纳入通用转换。
- 堆叠上限按通用值、Java 层、当前加载器层依次覆盖。在 `extensions/java/<物品 UUID>.json` 和 `extensions/java-fabric/<物品 UUID>.json` 等文件内使用 `{"itemV1":{"maxStackSize":16}}`。当前为工程契约，尚无专门的逐加载器属性面板。通过项目存储事务合并字段，保留其他扩展键。普通编辑不需要手动改文件。
- `electron/kernel/build.ts` 的 UUID 输入包含当前平台与加载器扩展内容及存在性。引用传递到所有使用者，循环组整体失效。加载器配置还计入对应工程扩展。Java 首版按目标打包为一个缓存单元，显式包含快照中源文件、翻译、Bedrock 词法槽及对应 Java 扩展。允许保守重建。运行库字节摘要参与适配器版本，JAR 只使用进程内缓存。
- `electron/workspace.ts` 固定同一快照并分目标处理。构建前后以及确认目录后验证版本和磁盘基线，建包失败按目标报告。Java 发布及运行共用生成器和版本配置，编辑挂载保持不变。Bedrock 继续使用现有发布、兼容性检查和工程历史。
- `electron/platforms/java/items.ts` 生成资源、配方、加载器清单和嵌套运行库。运行库按模组 ID 读取 `modlattice/items-v1.json`，在对应注册阶段构造原生物品。运行时不要求安装编辑器或开发工具链。每个工程应使用唯一命名空间。

## 运行库维护

使用 `node runtime-java/1.21.4/build.cjs <本机工具链配置.json>` 重新生成 `electron/platforms/java/classes.json`。普通导出不执行此命令。输入 JSON 的所有字段均为字符串，均使用绝对路径。

|字段|内容|
|---|---|
|java、javac|用 Java 21 运行、JDK 22 编译，指定 --release 21|
|tiny|包含 Mapping IO 的 Tiny Remapper 工具 JAR|
|mappings、intermediary、named|1.21.4 的 Mojang 客户端映射、Fabric intermediary 映射 JAR 和 Mojang 命名的编译依赖 JAR|
|fabric|平台类路径，含 named、Fabric Loader、Gson 和游戏依赖|
|forge、neoforge|各自的 1.21.4 开发类路径，含加载器补丁类、universal、FML、事件总线、游戏类和 Gson。Windows 以分号分隔|

提交运行库变化时一起更新源码和生成文件。每个目标只有共享类和单个注册入口。测试校验 Java 源摘要、类版本和客户端依赖。游戏 JAR、映射、开发机路径、测试探针和用户项目均不进入发布运行库。
