import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type { AgentEvent, CancelledRead, Desktop, ProjectChange } from './api';

async function read<K extends CancelledRead['channel']>(channel: K, session: string, ...args: unknown[]):
  Promise<Awaited<ReturnType<Desktop[K]>>> {
  const reply: Awaited<ReturnType<Desktop[K]>> | CancelledRead = await ipcRenderer.invoke(channel, session, ...args);
  if ('cancelledSession' in reply) {
    if (reply.cancelledSession !== session || reply.channel !== channel) throw new Error('Invalid application response');
    throw new Error(reply.error);
  }
  return reply;
}

const desktop: Desktop = {
  pathStyle: process.platform === 'win32' ? 'windows' : 'posix',
  // Only return pack-relative hints for files the user actually supplied.
  nativeAssetPath(file) {
    const path = webUtils.getPathForFile(file).replaceAll('\\','/');
    return path.match(/(?:^|\/)((?:BP|RP|behavior_pack|resource_pack)\/(?:animations|animation_controllers|models|textures|sounds|items|blocks|recipes|trading|loot_tables|particles|entities|spawn_rules|entity|attachables|render_controllers)\/.+)$/i)?.[1] ?? '';
  },
  agent: input => ipcRenderer.invoke('agent', input),
  onAgent(callback) {
    const listener = (_: Electron.IpcRendererEvent, session: string, event: AgentEvent) => callback(session, event);
    ipcRenderer.on('agent-event', listener);
    return () => { ipcRenderer.off('agent-event', listener); };
  },
  runtime: (session, request) => ipcRenderer.invoke('runtime', session, request),
  pickRuntimeFolder: (session, target) => ipcRenderer.invoke('pickRuntimeFolder', session, target),
  saveRuntimeLog: (session, log) => ipcRenderer.invoke('saveRuntimeLog', session, log),
  onRuntime(callback) {
    const listener = (_event: Electron.IpcRendererEvent, event: import('./runtime/protocol').RuntimeEvent) => callback(event);
    ipcRenderer.on('runtime-event', listener);
    return () => { ipcRenderer.off('runtime-event', listener); };
  },
  plugins: request => ipcRenderer.invoke('plugins',request),
  pluginAction: (session,request) => ipcRenderer.invoke('pluginAction',session,request),
  systemLanguages: () => ipcRenderer.invoke('systemLanguages'),
  scriptReference: target => ipcRenderer.invoke('scriptReference',target),
  scriptManual: request => ipcRenderer.invoke('scriptManual',request),
  setInterfaceLocale: locale => ipcRenderer.invoke('setInterfaceLocale', locale),
  defaultFolder: () => ipcRenderer.invoke('defaultFolder'),
  setDefaultFolder: folder => ipcRenderer.invoke('setDefaultFolder', folder),
  setZoom: percent => ipcRenderer.invoke('setZoom', percent),
  pickFolder: purpose => ipcRenderer.invoke('pickFolder', purpose),
  pickProjectZip: () => ipcRenderer.invoke('pickProjectZip'),
  importProject: (id, target) => ipcRenderer.invoke('importProject', id, target),
  pickPackage: () => ipcRenderer.invoke('pickPackage'),
  projectTarget: (folder, name, reserved) => ipcRenderer.invoke('projectTarget', folder, name, reserved),
  revealFolder: folder => ipcRenderer.invoke('revealFolder', folder),
  setTheme: theme => ipcRenderer.invoke('setTheme', theme),
  windowCommand: command => ipcRenderer.invoke('windowCommand', command),
  recentProjects: () => ipcRenderer.invoke('recentProjects'),
  changeRecent: (path, action) => ipcRenderer.invoke('changeRecent', path, action),
  removeRecent: paths => ipcRenderer.invoke('removeRecent', paths),
  createProject: (folder, settings, archive, selection) => ipcRenderer.invoke('createProject', folder, settings, archive, selection),
  startupProject: () => ipcRenderer.invoke('startupProject'),
  openProject: folder => ipcRenderer.invoke('openProject', folder),
  editProject: (folder, hash, settings) => ipcRenderer.invoke('editProject', folder, hash, settings),
  closeProject: session => ipcRenderer.invoke('closeProject', session),
  projectHistory: (session, action) => action === 'status' ? read('projectHistory', session, action)
    : ipcRenderer.invoke('projectHistory', session, action),
  projectBuild: (session, request) => request?.type === 'list' ? read('projectBuild', session, request)
    : ipcRenderer.invoke('projectBuild', session, request),
  listResources: session => ipcRenderer.invoke('listResources', session),
  lootResources: session => ipcRenderer.invoke('lootResources', session),
  catalog: session => read('catalog', session),
  references: (session, query) => ipcRenderer.invoke('references', session, query),
  moveAssets: (session, moves, baseline) => ipcRenderer.invoke('moveAssets',session,moves,baseline),
  reviewMove: (session,moves,baseline) => ipcRenderer.invoke('reviewMove',session,moves,baseline),
  languageSync: (session,pack,action,stamp) => ipcRenderer.invoke('languageSync',session,pack,action,stamp),
  saveLanguages: (session, update) => ipcRenderer.invoke('saveLanguages', session, update),
  projectLocalization:session=>ipcRenderer.invoke('projectLocalization',session),
  saveProjectLocalization:(session,update)=>ipcRenderer.invoke('saveProjectLocalization',session,update),
  projectLanguageSync:(session,action,stamp)=>ipcRenderer.invoke('projectLanguageSync',session,action,stamp),
  organize: (session, change, baseline) => ipcRenderer.invoke('organize', session, change, baseline),
  changePlatforms:(session,request)=>ipcRenderer.invoke('changePlatforms',session,request),
  createContent: (session, input) => ipcRenderer.invoke('createContent', session, input),
  copySubpack: (session,folder,source,hash,manifestHash) => ipcRenderer.invoke('copySubpack',session,folder,source,hash,manifestHash),
  stockItemPreview: (session,id) => ipcRenderer.invoke('stockItemPreview',session,id),
  importOriginal: (session,input) => ipcRenderer.invoke('importOriginal',session,input),
  importAssets: (session,offers) => ipcRenderer.invoke('importAssets',session,offers),
  importAsset: (session, input) => ipcRenderer.invoke('importAsset', session, input),
  originalAsset: (session, path, hash) => ipcRenderer.invoke('originalAsset', session, path, hash),
  updateAttachment: (session, binding) => ipcRenderer.invoke('updateAttachment', session, binding),
  previewCache: (session, key, payload) => ipcRenderer.invoke('previewCache', session, key, payload),
  registerIcon: (session, path, hash, draft) => ipcRenderer.invoke('registerIcon', session, path, hash, draft),
  registerTerrain: (session, path, hash, draft) => ipcRenderer.invoke('registerTerrain', session, path, hash, draft),
  changeAsset: (session, path, hash, destination, importsHash, atlasHash, terrainHash) =>
    ipcRenderer.invoke('changeAsset', session, path, hash, destination, importsHash, atlasHash, terrainHash),
  exportPackage: (session, target, output, hash) => ipcRenderer.invoke('exportPackage', session, target, output, hash),
  exportItems: (session,version,targets) => ipcRenderer.invoke('exportItems',session,version,targets),
  checkPackage: (session, target, review, output) => ipcRenderer.invoke('checkPackage', session, target, review, output),
  previewScene: (session,request) => ipcRenderer.invoke('previewScene',session,request),
  worldScene: (session,request) => ipcRenderer.invoke('worldScene',session,request),
  readPixels: (session, path) => ipcRenderer.invoke('readPixels', session, path),
  savePixels: (session, path, hash, rgba) => ipcRenderer.invoke('savePixels', session, path, hash, rgba),
  readDocument: (session, path) => ipcRenderer.invoke('readDocument', session, path),
  scriptImports:(session,source)=>ipcRenderer.invoke('scriptImports',session,source),
  saveScripts:(session,files)=>ipcRenderer.invoke('saveScripts',session,files),
  saveDocument: (session, path, content, hash, scope) => ipcRenderer.invoke('saveDocument', session, path, content, hash, scope),
  language: (session, message) => ipcRenderer.invoke('language', session, message),
  onLanguage(callback) {
    const listener = (_event: Electron.IpcRendererEvent, event: import('./language/protocol').Publication) => callback(event);
    ipcRenderer.on('language-event', listener);
    return () => { ipcRenderer.off('language-event', listener); };
  },
  onProjectChange(callback) {
    const listener = (_event: Electron.IpcRendererEvent, change: ProjectChange) => callback(change);
    ipcRenderer.on('project-change', listener);
    return () => { ipcRenderer.off('project-change', listener); };
  },
  onWorldClose(callback) {
    const listener = () => callback();
    ipcRenderer.on('world-close-request', listener);
    return () => { ipcRenderer.off('world-close-request', listener); };
  },
  onWindowVisibility(callback) {
    const listener = (_: Electron.IpcRendererEvent, visible: unknown) => {
      if (typeof visible === 'boolean') callback(visible);
    };
    ipcRenderer.on('window-visibility', listener);
    return () => { ipcRenderer.off('window-visibility', listener); };
  },
  onCloseNotice(callback) {
    const listener = (_: Electron.IpcRendererEvent, key: unknown) => {
      if (key === 'close.unavailable' || key === 'close.switching') callback(key);
    };
    ipcRenderer.on('close-notice', listener);
    return () => { ipcRenderer.off('close-notice', listener); };
  },
  onCloseRequest(callback) {
    let reviewing: number | undefined;
    const listener = async (_: Electron.IpcRendererEvent, ticket: number, session: string) => {
      ipcRenderer.send('close-response', ticket, 'received');
      if (reviewing !== undefined && reviewing === ticket) return;
      reviewing = ticket;
      try {
        const released = await callback(session);
        ipcRenderer.send('close-response', ticket, released ? 'released' : 'cancelled');
      } catch {
        ipcRenderer.send('close-response', ticket, 'failed');
      } finally {
        if (reviewing === ticket) reviewing = undefined;
      }
    };
    ipcRenderer.on('close-request', listener);
    return () => { ipcRenderer.off('close-request', listener); };
  },
};

contextBridge.exposeInMainWorld('desktop', desktop);
