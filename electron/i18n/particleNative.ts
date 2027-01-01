export const zh = {
  'folders.particle': '粒子',
  'particleNative.format': '此粒子格式未验证。创作基线为 1.10.0，目标为 {target}',
  'particleNative.version': '粒子格式应介于 1.10.0 与目标版本 {target} 之间',
  'particleNative.field': '粒子字段缺失或类型错误: {field}',
  'particleNative.duplicate': '请只保留一种组件: {keys}',
  'particleNative.material': '预览不支持材质 {material}。请在游戏中检查',
  'particleNative.range': '请检查粒子参数范围: {field}',
  'particleNative.event': '未定义粒子事件: {event}',
  'particleNative.forever': '发射器可能持续运行。若通过命令或脚本触发，请设置终止条件',
  'particleNative.reference': '项目中未找到粒子: {id}。请检查关联资源包',
  'particleNative.texture': '项目中未找到贴图: {path}。请检查原版或关联资源包',
  'particleNative.automatic': '手动发射依赖游戏调用。请在实际触发场景中确认数量',
} as const;

export const en = {
  'folders.particle': 'Particles',
  'particleNative.format': 'Unverified particle format. Authoring uses 1.10.0 for target {target}.',
  'particleNative.version': 'Use a particle format between 1.10.0 and target {target}.',
  'particleNative.field': 'Missing or invalid particle field: {field}',
  'particleNative.duplicate': 'Use only one of these components: {keys}',
  'particleNative.material': 'The preview cannot show {material}. Check it in game.',
  'particleNative.range': 'Check the particle parameter range: {field}',
  'particleNative.event': 'Undefined particle event: {event}',
  'particleNative.forever': 'This emitter may run indefinitely. Set an end condition for commands or scripts.',
  'particleNative.reference': 'No local particle for {id}. Check linked resource packs.',
  'particleNative.texture': 'No local texture for {path}. Check vanilla or linked resource packs.',
  'particleNative.automatic': 'Manual emission depends on the game. Check the count at the actual trigger.',
} satisfies Record<keyof typeof zh, string>;
