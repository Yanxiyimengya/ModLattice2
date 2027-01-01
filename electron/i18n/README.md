# 编辑器语言资源

这里同时服务 Electron 主进程、Vue 渲染进程和编辑器的 Worker。资源随应用打包，使用语言时无需联网。Minecraft 项目的 `texts/*.lang`、`languages.json`、资源 ID 和项目类型的存储值由原有项目读写代码管理。

## 开发约定

- 在对应的功能文件添加稳定的语义键。每份模块导出 `zh` 和 `en`，简体中文用 `as const` 保留插值参数类型，英文用 `satisfies Record<keyof typeof zh, string>` 校验同一组键。新增功能文件时在 [resources.ts](resources.ts) 的各语言字典中分别注册。
- 模板或计算属性中使用 `t('settings.language')` 或 `t('recent.confirmOne', { name })`。资源中对应的变量写作 `{name}`。插入值只展开一次，路径和用户文本直接作为数据传入。
- 状态、任务、日志、Toast 和 IPC 结果使用 `msg('recent.removed', { count })`，展示时调用 `display(message)`。支持嵌套消息。普通字符串按原样显示。抛出业务异常时使用 `throw failure('errors.folderExists')`，捕获后用 `diagnostic` 取出消息。Electron 的 invoke 异常只保留 message，适配层对应用异常使用 `ML2:` 和 JSON 保存键与参数。
- 包含 `{count}` 的消息支持 `one | other` 两种形式，竖线两侧各有一个空格，同一消息的各形式参数一致。使用 `Intl.PluralRules`，英文 0 和 2 用复数，中文无需拆分。
- 自动模式依次检查系统语言偏好，接受地区、文字变体和下划线，优先精确匹配。现有中文变体选简体中文，英语变体选美式英语，全部不匹配时用英语。缺失键回退英文，再缺失时显示 `[key]`。缺失键或参数在控制台以 `[i18n]` 标记，每种情况只警告一次。
- 业务逻辑比较 ID。翻译可用于显示和检索，不能保存为项目键、原生值或组件 ID。保留预设名称和用户改名之间的区别。

## 加入第三种界面语言

1. 给每个模块增加同键、同参数的翻译对象，并在 [resources.ts](resources.ts) 用 BCP 47 标签注册。由此推导 `Locale` 类型。
2. 在 [index.ts](index.ts) 的 `resolveLanguage` 中指定该语言的地区回退规则。若需要 one、other 之外的复数类别，在这里扩展格式化器和对应测试。
3. 在 [EditorSettings.vue](../../src/EditorSettings.vue) 的 `languages` 中用该语言自称新增选项，在设置资源中提供选项名称。若 Monaco 提供对应语言包，在 [codeLocale.ts](../../src/editor/codeLocale.ts) 注册。
4. 运行 `npm run typecheck`，并核对语言匹配、界面切换和 [Lattice UI 适配](../../scripts/lattice-locale.ts)。
