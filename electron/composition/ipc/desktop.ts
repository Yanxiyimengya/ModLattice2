import { channelValidation, closeResponse } from '../../application/ipc';
import { loaders, scopes, tabs } from '../../application/itemTargets';
import { lessonId,lessonLimit } from '../../application/scriptHelp';
import type { Desktop } from '../../api';
import { isLocale } from '../../i18n';
import {
  baseline, bool, file, hash, integer, list, matches, MiB, nullable,
  one, optional, requireValue, session, shape, source, tagged, text, word, type Rule,
} from '../../application/ipc/guard';
import { profileRequest, selection, type ProjectRules } from '../../application/ipc/project';
import { agent, language, log, preview, runtime, scene, target } from './services';

type Channel = Exclude<keyof Desktop,'pathStyle'|'nativeAssetPath'|'onProjectChange'|'onCloseRequest'|'onWorldClose'|
  'onLanguage'|'onRuntime'|'onAgent'|'onWindowVisibility'|'onCloseNotice'>;
export type DesktopCalls = {
  [K in Channel]:(...args:Parameters<Desktop[K]>)=>ReturnType<Desktop[K]>;
};
type Checks<T extends readonly unknown[]> = { [P in keyof T]-?: Rule };

const cacheKey = matches(/^[a-f0-9]{64}\.(thumb|preview|mesh)$/);
const payload = requireValue(value=>value instanceof Uint8Array && value.length>0 && value.length<=48*MiB);
const scripts = list(shape({path:file,hash,content:source}),30000,2);
const folder = text(32768,1);

export function createDesktopIpc(rules:ProjectRules) {
  const {assetBatch,binding,content,imported,languagePack,moveBaseline,moves,organize,original,
    output,query,scope,settings,translation}=rules;
  // The full set of invokable channels and every argument position are checked
  // against Desktop at compile time. Optional arguments still need a runtime
  // validator because the preload forwards explicit undefined values.
  const pluginId=matches(/^[a-z][a-z0-9_.-]{0,63}$/);
  const channels = {
    plugins:[tagged('type',{list:{},install:{},remove:{id:pluginId},enable:{id:pluginId,enabled:bool}})],
    pluginAction:[session,tagged('type',{
      run:{command:matches(/^ext:[a-z][a-z0-9_.-]{0,63}\/[a-z][a-z0-9_.-]{0,63}$/),path:file,revision:integer(1),hash,text:text(524288,1)},
      accept:{ticket:session},cancel:{ticket:session},
    })],
    agent:[agent],runtime:[session,runtime],pickRuntimeFolder:[session,target],saveRuntimeLog:[session,log],
    language:[session,language],systemLanguages:[],setInterfaceLocale:[requireValue(isLocale)],
    scriptReference:[shape({version:text(32,1),server:optional(text(64,1)),ui:optional(text(64,1)),beta:optional(bool),
      extra:optional(list(shape({module_name:matches(/^@minecraft\/[a-z-]{1,48}$/),version:text(64,1)}),16))})],
    scriptManual:[tagged('action',{load:{stamp:optional(hash)},folder:{},
      save:{id:matches(lessonId),expected:baseline,text:text(lessonLimit,1)}},{locale:requireValue(isLocale)})],
    defaultFolder:[],setDefaultFolder:[nullable(folder)],setZoom:[integer(75,150)],
    pickFolder:[one('target','open')],pickPackage:[],projectTarget:[folder,word,list(word)],revealFolder:[folder],
    setTheme:[one('dark','light')],windowCommand:[one('minimize','maximize','fullscreen','quit')],
    pickProjectZip:[],importProject:[session,nullable(shape({folder,name:word}))],
    startupProject:[],recentProjects:[],changeRecent:[folder,one('favorite','unfavorite')],removeRecent:[list(folder)],
    createProject:[folder,settings,optional(word),optional(selection)],openProject:[folder],
    editProject:[folder,baseline,settings],closeProject:[session],
    projectHistory:[session,one('status','refresh','undo','redo')],projectBuild:[session,profileRequest],
    listResources:[session],lootResources:[session],stockItemPreview:[session,word],
    importOriginal:[session,original],catalog:[session],references:[session,query],
    moveAssets:[session,moves,moveBaseline],reviewMove:[session,moves,moveBaseline],
    languageSync:[session,languagePack,one('sync','undoSync','redoSync'),optional(hash)],
    saveLanguages:[session,translation],projectLocalization:[session],
    saveProjectLocalization:[session,shape({revision:integer(0,Number.MAX_SAFE_INTEGER),locales:list(matches(/^[a-z]{2,3}-[A-Z]{2}$/),100,1),
      newKeys:list(shape({id:session,key:text(512,1)}),50000),cells:list(shape({row:session,locale:matches(/^[a-z]{2,3}-[A-Z]{2}$/),value:text(4*MiB)}),200000)})],
    projectLanguageSync:[session,one('sync','undoSync','redoSync'),optional(hash)],
    organize:[session,organize,baseline],createContent:[session,content],
    changePlatforms:[session,shape({revision:integer(0,Number.MAX_SAFE_INTEGER),ids:list(word,512,1),preview:bool,
      setting:shape({scope:one(...scopes),loaders:optional(list(one(...loaders),3,1)),tab:optional(one(...tabs)),
        links:optional(shape({model:optional(text(128)),texture:optional(text(128)),animation:optional(text(128)),
          biome:optional(text(128)),loot:optional(text(128))}))})})],
    copySubpack:[session,word,file,hash,hash],importAsset:[session,imported],importAssets:[session,assetBatch],originalAsset:[session,file,hash],
    updateAttachment:[session,binding],previewCache:[session,cacheKey,optional(nullable(payload))],
    registerIcon:[session,file,baseline,optional(bool)],registerTerrain:[session,file,baseline,optional(bool)],
    changeAsset:[session,file,hash,nullable(file),baseline,baseline,optional(baseline)],
    exportPackage:[session,word,optional(output),optional(hash)],checkPackage:[session,word,optional(bool),optional(output)],
    exportItems:[session,word,list(one('bedrock',...loaders),4,1)],
    previewScene:[session,preview],worldScene:[session,scene],readDocument:[session,file],
    readPixels:[session,file],savePixels:[session,file,hash,requireValue(data=>data instanceof Uint8Array && data.length>0 && data.length%4===0 && data.length<=64*MiB)],
    scriptImports:[session,source],saveScripts:[session,scripts],saveDocument:[session,file,source,baseline,optional(scope)],
  } satisfies { [K in Channel]: Checks<Parameters<Desktop[K]>> };

  const {desktopChannels,isChannel,validate:check}=channelValidation<Channel>(channels,value=>Buffer.byteLength(value));
  function validate<K extends Channel>(channel:K,args:unknown[]): asserts args is Parameters<Desktop[K]> {
    check(channel,args);
  }

  function invoke<K extends Channel>(api: DesktopCalls, channel:K, args:unknown[]) {
    validate(channel,args);
    return api[channel](...args);
  }
  return {desktopChannels,invoke,validate,isChannel,closeResponse};
}
