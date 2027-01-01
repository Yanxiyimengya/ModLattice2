export interface ProjectTranslationBinding {
  resource:string;kind:string;identifier:string;name:string;field:string;literal?:string
}
export interface ProjectTranslationRow {
  id:string;key:string;bindings:ProjectTranslationBinding[];
  values:Record<string,string>;native?:{key:string;location:string}[];locked?:boolean
}
export interface ProjectLocalizationView {
  revision:number;locales:string[];rows:ProjectTranslationRow[];primary:string
}
export interface ProjectLocalizationUpdate {
  revision:number;locales:string[];newKeys:{id:string;key:string}[];
  cells:{row:string;locale:string;value:string}[]
}
export type ProjectLanguageAction='sync'|'undoSync'|'redoSync';
export interface ProjectLanguageReview {
  action:ProjectLanguageAction;available?:'undoSync'|'redoSync';stamp:string;
  files:{path:string;operation:'create'|'remove'|'update'}[];locales:string[]
}
