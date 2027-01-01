import { projectPath } from '../../../agent/content';
export { projectPath, publicName, textLimit } from '../../../agent/content';

// The same product rules serve the picker and its trusted attachment decoder.
export const packageFileName=/\.(mcaddon|mcpack|mcworld|mctemplate|zip)$/i;
export const packageCommand=(goal:string)=>/^\/package-(?:inspect|import)(?:\s|$)/.test(goal.trim());
export const textTypes = /\.(?:jsonc?|[cm]?js|ts|mcfunction|molang|lang|md|txt|ya?ml|glsl|hlsl|material)$/i;
export function projectText(path: string) {
  return projectPath(path) && (textTypes.test(path) || /(?:^|\/)structures\/.+\.mcstructure$/.test(path));
}
export function externalText(path:string) {
  return projectText(path) && !path.endsWith('.mcstructure');
}
