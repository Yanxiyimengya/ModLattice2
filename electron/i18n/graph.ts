export const zh = {
  'graph.box':'框选（Shift 拖动）','graph.grid':'网格','graph.dots':'点阵','graph.lines':'网格线','graph.off':'隐藏网格',
  'graph.snap':'吸附到网格（Alt 临时切换）','graph.map':'小地图','graph.fit':'适应全部节点（Home）',
  'graph.focus':'适应选中节点（Shift+Home）','graph.actual':'实际大小','graph.in':'放大','graph.out':'缩小',
  'graph.layout':'排列与对齐','graph.layers':'自动排列','graph.reset':'重置布局','graph.row':'排成一行',
  'graph.column':'排成一列','graph.left':'左对齐','graph.centerX':'水平居中','graph.right':'右对齐',
  'graph.top':'顶端对齐','graph.centerY':'垂直居中','graph.bottom':'底端对齐',
  'graph.spaceX':'水平等间距','graph.spaceY':'垂直等间距','graph.disconnect':'断开连接','graph.target':'选择目标节点（Esc 取消）',
  'graph.sceneCut':'移除此跳转命令','graph.readonly':'引用关系只读',
} as const;

export const en = {
  'graph.box':'Box select (Shift+drag)','graph.grid':'Grid','graph.dots':'Dots','graph.lines':'Lines','graph.off':'Hide grid',
  'graph.snap':'Snap to grid (hold Alt to invert)','graph.map':'Minimap','graph.fit':'Fit all nodes (Home)',
  'graph.focus':'Fit selection (Shift+Home)','graph.actual':'Actual size','graph.in':'Zoom in','graph.out':'Zoom out',
  'graph.layout':'Arrange and align','graph.layers':'Auto arrange','graph.reset':'Reset layout','graph.row':'Arrange in a row',
  'graph.column':'Arrange in a column','graph.left':'Align left','graph.centerX':'Center horizontally','graph.right':'Align right',
  'graph.top':'Align top','graph.centerY':'Center vertically','graph.bottom':'Align bottom',
  'graph.spaceX':'Distribute horizontally','graph.spaceY':'Distribute vertically','graph.disconnect':'Disconnect','graph.target':'Choose destination (Esc to cancel)',
  'graph.sceneCut':'Remove this jump command','graph.readonly':'Read-only references',
} satisfies Record<keyof typeof zh,string>;
