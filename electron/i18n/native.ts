export const zh = {
  'native.export': "导出",
  'native.extension': "请使用 .{extension} 扩展名",
  'native.openFolder': "打开项目目录",
  'native.select': "选择",
  'native.targetFolder': "选择目标位置",
} as const;

export const en = {
  'native.export': "Export",
  'native.extension': "Use the .{extension} extension.",
  'native.openFolder': "Open Project Folder",
  'native.select': "Select",
  'native.targetFolder': "Choose Destination",
} satisfies Record<keyof typeof zh, string>;
