// These are the values of the existing project.json format, independent of UI translations.
// Keep unknown pack types and versions intact when editing unrelated metadata.
export const projectTypes = {
  addon: '附加包', resource: '资源包', behavior: '行为包', world: '世界模板', native: '原生目录',
} as const;
export type ProjectType = keyof typeof projectTypes;
export function projectType(value: string) {
  return (Object.keys(projectTypes) as ProjectType[]).find(id => projectTypes[id] === value);
}
export const unspecifiedVersion = '未指定';
