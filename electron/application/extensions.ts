// Only host-owned item proposals cross the desktop bridge.
export interface PluginInfo {
  id:string;
  version:string;
  builtin:boolean;
  enabled:boolean;
  blocked?:string;
  libraries:string[];
  imports:string[];
  commands:{id:string;title:string}[];
}
export type PluginUpdate =
  | {type:'list'|'install'}
  | {type:'remove';id:string}
  | {type:'enable';id:string;enabled:boolean};
export type PluginAction =
  | {type:'run';command:string;path:string;revision:number;hash:string;text:string}
  | {type:'accept'|'cancel';ticket:string};
export interface PluginPreview {
  ticket:string;
  before:number;
  after:number;
}
export type PluginReply = PluginPreview | string | null;

export interface PluginJob {
  entry:string;
  modules:{name:string;source:string;imports:[string,string][]}[];
  maxStackSize:number;
}
