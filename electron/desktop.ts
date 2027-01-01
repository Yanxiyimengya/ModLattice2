import {projectTasks} from './composition/projectTasks';
import {manualStore,referenceReader} from './composition/scriptHelp';
import {LocalProject,openRequested,type Launch} from './composition/localMcp';
import {integrate,stageGateway} from './composition/mcpClients';
import { msg, display, failure, isLocale, resolveLanguage } from './i18n';
import { cancelledRead, desktopFailure } from './composition/ipc/failure';
import { app, BrowserWindow, dialog, shell } from 'electron';
import { readFile, readdir, rename, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { AgentPlatform, CloseNotice, Theme } from './api';
import { closeResponse, desktopChannels, invoke, type DesktopCalls } from './composition/ipc';
import {savePackage,saveItems} from './packageFile';
import { platforms } from './composition';
import { desktopPlugins } from './composition/extensions';
import { createSceneService } from './composition/scene';
import { AgentHost } from './agent/host';
import { desktopEditor } from './composition/agent';
import { desktopAgentPorts } from './composition/agent/host';
import { formatLog } from './runtime/log';
import { nativeWorkspace } from './workspace';
import { requireOutsideProjects } from './hosts/application/writes';
import { availableName } from './hosts/application/projectImport';
import { digest, safeName, writeDisk } from './files';

export function overlay(theme: Theme) {
  // Let the renderer's title bar show through during theme transitions.
  return { color: '#00000000', symbolColor: theme === 'dark' ? '#e3e3e6' : '#27292d', height: 36 };
}

export function attachDesktop(win: BrowserWindow, url: string, launch?:Launch) {
  const local=new LocalProject();
  const origin=launch;
  try{stageGateway();}catch{console.warn('MCP gateway unavailable');}
  const page = win.webContents;
  const base = app.getPath('documents');
  const roots = new Set([base]);
  const preferencePath = path.join(app.getPath('userData'), 'default-project-folder.json');
  let defaultRoot = base;
  const loaded = readFile(preferencePath, 'utf8').then(async data => {
    const folder = JSON.parse(data);
    if (typeof folder === 'string' && path.isAbsolute(folder) && (await stat(folder)).isDirectory()) {
      defaultRoot = folder;
      roots.add(folder);
    }
  }).catch(() => { /* Missing or invalid destination falls back to Documents. */ });
  const approved = new Set<string>();
  let selectedPackage: {path:string;hash:string} | undefined;
  let agent: AgentHost<AgentPlatform>;
  const projects = nativeWorkspace(app.getPath('userData'), roots, approved, change => {
    if (!page.isDestroyed() && page.getURL() === url) page.send('project-change', change);
  }, event => {
    if (!page.isDestroyed() && page.getURL() === url) page.send('language-event', event);
  }, event => {
    if (!page.isDestroyed() && page.getURL() === url) page.send('runtime-event', event);
  }, () => {local.close();agent?.reset();}, () => defaultRoot, async file => {
    const error = await shell.openPath(file);
    if (error) throw new Error(error);
  }, prepareAgent);
  function prepareAgent() {
    if(page.isDestroyed()||page.getURL()!==url)return;
    agent.prepareMcp();
    const session=projects.current();
    if(session)void local.attach(app.getPath('userData'),session,()=>agent.localServer(session.id,locale),origin)
      .catch(()=>console.warn('Project MCP registration failed'));
  }
  const editorProjects = { ...projects, current: projects.view };
  let selectedZip: { id: string; plan: Awaited<ReturnType<typeof projects.prepareProjectZip>> } | undefined;
  page.on('did-start-loading', () => { selectedZip = undefined; });
  const ports=desktopAgentPorts(win,url);
  ports.desktopTasks=session=>projectTasks(projects,session,target=>ports.window?.send(session,{type:'liveTarget',target}));
  agent = new AgentHost<AgentPlatform>(editorProjects, desktopEditor(win, editorProjects), ports);
  page.on('render-process-gone',()=>local.close());
  page.on('did-start-loading',()=>local.close());
  page.on('render-process-gone', projects.stopRuntime);
  page.on('did-start-loading', projects.stopRuntime);
  win.on('closed', projects.dispose);
  const systemLanguages = () => app.getPreferredSystemLanguages();
  let locale = resolveLanguage('auto', systemLanguages());
  // Chromium's visibilitychange can lag a native minimize or restore. Only
  // this window's preview canvases follow its state, never a detached world.
  let world: BrowserWindow | undefined;
  let minimized = win.isMinimized();
  let hidden = minimized;
  let restoring: NodeJS.Timeout | undefined;
  let throttlingOwned = false;
  function updateThrottling() {
    if (win.isDestroyed() || page.isDestroyed() || page.isCrashed()) return;
    if (world || restoring !== undefined) {
      if (page.getBackgroundThrottling()) {
        page.setBackgroundThrottling(false);
        throttlingOwned = true;
      }
    } else if (throttlingOwned) {
      page.setBackgroundThrottling(true);
      throttlingOwned = false;
    }
  }
  function endRestore() {
    clearTimeout(restoring);
    restoring = undefined;
    updateThrottling();
  }
  function visibility() {
    if (win.isDestroyed() || page.isDestroyed() || page.isCrashed()) return;
    const target = page.getURL();
    if (target === url || target === url + '#player') page.send('window-visibility', !hidden && !win.isMinimized());
  }
  function suspend() { hidden = true; visibility(); endRestore(); }
  function minimize() { minimized = true; suspend(); }
  function resume() {
    hidden = false;
    if (minimized && !win.isMinimized() && win.isVisible() && !win.isDestroyed()) {
      minimized = false;
      // A delayed browser hide can suspend the first restored animation.
      // Allow two background scheduling ticks for the visibility transition.
      // Further show events do not extend this window.
      restoring = setTimeout(endRestore, 2 * 1000);
      updateThrottling();
    }
    visibility();
  }
  win.on('minimize', minimize);
  win.on('hide', suspend);
  win.on('restore', resume);
  win.on('show', resume);
  page.on('did-finish-load', prepareAgent);
  page.on('did-finish-load', visibility);
  win.once('closed', () => {
    clearTimeout(restoring);
    win.off('minimize', minimize);
    win.off('hide', suspend);
    win.off('restore', resume);
    win.off('show', resume);
    page.off('did-finish-load', prepareAgent);
    page.off('did-finish-load', visibility);
  });

  // One native request owns the decision, including any save prompts. A newly
  // loaded launcher can still have a project in the main process.
  let serial = 0;
  let closing: number | undefined;
  let closingSession: string | undefined;
  let receivedAt = 0;
  let delivery: NodeJS.Timeout | undefined;
  let changing = 0;
  function clearClose() {
    clearTimeout(delivery);
    receivedAt = 0;
    closing = undefined;
    closingSession = undefined;
  }
  function closeNotice(key: CloseNotice, unreachable = false) {
    if (win.isDestroyed()) return;
    if (!unreachable && !page.isDestroyed() && !page.isCrashed() && page.getURL() === url) {
      try { page.send('close-notice', key); return; }
      catch { /* The renderer may have gone away during delivery. */ }
    }
    void dialog.showMessageBox(win, {
      type: key === 'close.unavailable' ? 'warning' : 'info', message: display(msg(key), locale),
    });
  }
  function closeProblem() {
    const stale = closingSession !== undefined && projects.current()?.id !== closingSession;
    clearClose();
    if (!stale) closeNotice('close.unavailable', true);
  }
  page.on('did-start-navigation', (_event, _url, same, main) => { if (main && !same) clearClose(); });
  page.on('render-process-gone', clearClose);
  win.on('closed', clearClose);
  page.ipc.on('close-response', (event, ...args:unknown[]) => {
    if (!closeResponse(args) || !event.senderFrame || event.senderFrame !== page.mainFrame ||
        event.senderFrame.url !== url || closing === undefined || args[0] !== closing) return;
    const current = projects.current();
    if (current && current.id !== closingSession) { clearClose(); return; }
    const status = args[1];
    clearTimeout(delivery);
    if (status === 'received') { receivedAt = Date.now(); return; }
    clearClose();
    if (status === 'cancelled') return;
    if (status === 'released' && !projects.active() && !changing) win.close();
    else closeNotice('close.unavailable');
  });
  win.on('close', event => {
    const session = projects.current();
    if (!session && !changing) { clearClose(); return; }
    event.preventDefault();
    if (closingSession !== session?.id) clearClose();
    // A lost final reply must not permanently swallow later Close clicks.
    // Retry delivery only on a later user gesture. The preload coalesces
    // repeats while an existing prompt is still awaiting its answer.
    if (closing !== undefined && (!receivedAt || Date.now() - receivedAt < 2000)) return;
    if (changing) {
      clearClose();
      closeNotice('close.switching');
      return;
    }
    closing ??= ++serial;
    closingSession = session!.id;
    receivedAt = 0;
    if (page.isDestroyed() || page.isCrashed()) {
      // No renderer remains. Still drain any outstanding commit in order.
      void projects.api.closeProject(session!.id).then(() => {
        clearClose();
        if (!win.isDestroyed() && !projects.active()) win.close();
      }, closeProblem);
      return;
    }
    delivery = setTimeout(closeProblem, 5000);
    page.send('close-request', closing, session!.id);
  });
  // The world window shares the project's renderer and undo state. Let that
  // renderer resolve a pending edit before releasing the native window.
  const closeWorld = () => {
    const child = world;
    world = undefined;
    if (child && !child.isDestroyed()) child.destroy();
  };
  page.on('did-create-window', (child, details) => {
    if (details.frameName !== 'modlattice-world') return;
    world = child;
    updateThrottling();
    child.on('close', event => {
      if (world !== child || page.isDestroyed() || page.isCrashed()) return;
      event.preventDefault();
      page.send('world-close-request');
    });
    child.on('closed', () => {
      if (world === child) world = undefined;
      updateThrottling();
    });
  });
  page.on('render-process-gone', closeWorld);
  page.on('did-start-navigation', (_event, _url, _sameDocument, main) => { if (main) closeWorld(); });
  win.on('closed', closeWorld);
  const createScene = (parent: () => BrowserWindow) => createSceneService({
    current: projects.view,
    async choose({folder, filters}) {
      const pick=await dialog.showOpenDialog(parent(), {
        properties:[folder ? 'openDirectory' : 'openFile'], filters,
      });
      return pick.canceled ? undefined : pick.filePaths[0];
    },
    save: (output,guard) => savePackage(parent(),locale,output,guard),
  });
  const scene = createScene(() => world ?? win);
  page.on('render-process-gone', scene.release);
  page.on('did-start-loading', scene.release);
  win.on('closed', scene.release);
  const titles = { open: 'native.openFolder', target: 'native.targetFolder' } as const;

  const extensions=desktopPlugins(app.getPath('userData'),projects,async()=>{
    const {canceled,filePaths}=await dialog.showOpenDialog(win,{
      title:display(msg('plugins.install'),locale),properties:['openDirectory'],
    });
    return canceled?undefined:filePaths[0];
  });
  win.once('closed',extensions.reset);
  page.on('did-start-loading',extensions.reset);
  page.on('render-process-gone',extensions.reset);
  const api: DesktopCalls = {
    plugins:extensions.plugins,pluginAction:extensions.pluginAction,
    ...projects.api,
    previewScene: (id,request) => createScene(() => win).readPreview(id,request),
    worldScene: (id,request) => {
      if (request.type === 'release') closeWorld();
      if (request.type === 'draft') return projects.runView(id, () => scene.handle(id,request));
      return scene.handle(id,request);
    },
    async startupProject(){
      const session=projects.current();
      if(session||!launch)return session??null;
      const requested=launch;
      launch=undefined;
      return openRequested(projects,roots,approved,requested);
    },
    agent: async request => request.type==='integration'?
      {text:await integrate(request).catch(()=>'failed')}:agent.handle(request, locale),
    async pickRuntimeFolder(id, target) {
      const { canceled, filePaths } = await dialog.showOpenDialog(win, {
        title: display(msg('runtime.folder'), locale), properties: ['openDirectory'],
      });
      if (canceled || !filePaths[0]) return null;
      projects.approveRuntimeFolder(id, target, filePaths[0]);
      return filePaths[0];
    },
    async saveRuntimeLog(id, log) {
      const { run } = log;
      if (projects.current()?.id !== id || typeof run !== 'string' || !/^[a-f0-9-]{36}$/.test(run) ||
          !Array.isArray(log.lines) || !log.lines.length) throw failure('errors.closed');
      const title = display(msg('runtime.saveLog'), locale);
      const { canceled, filePath } = await dialog.showSaveDialog(win, {
        title, defaultPath: path.join(base, 'ModLattice-' + run.slice(0, 8) + '.log'),
        filters: [{ name: display(msg('runtime.logText'), locale), extensions: ['log', 'txt'] },
          { name: display(msg('runtime.logRecords'), locale), extensions: ['jsonl'] }],
      });
      if (canceled || !filePath) return false;
      if (projects.current()?.id !== id) throw failure('errors.closed');
      if (!/\.(log|txt|jsonl)$/i.test(filePath)) throw failure('native.extension', { extension: 'log' });
      const contents = formatLog(log, /\.jsonl$/i.test(filePath), locale);
      requireOutsideProjects(filePath);
      const result = await writeDisk(filePath, Buffer.from(contents), null);
      if (result.status !== 'saved') throw failure('errors.exportExists');
      return true;
    },
    async systemLanguages() { return systemLanguages(); },
    scriptReference:referenceReader(),
    scriptManual:manualStore(app.getPath('userData'),folder=>shell.openPath(folder)),
    async setInterfaceLocale(value) { if (isLocale(value)) locale = value; },
    async defaultFolder() { await loaded; return defaultRoot; },
    async setDefaultFolder(folder) {
      await loaded;
      const destination = folder === null ? base : folder;
      if (!roots.has(destination) || !(await stat(destination)).isDirectory()) throw failure('errors.validFolder');
      const temp = preferencePath + '.tmp';
      await writeFile(temp, JSON.stringify(destination), 'utf8');
      await rename(temp, preferencePath);
      return defaultRoot = destination;
    },
    async setZoom(percent) {
      if (Number.isInteger(percent) && percent >= 75 && percent <= 150) page.setZoomFactor(percent / 100);
    },

    async pickFolder(purpose) {
      if (!Object.hasOwn(titles, purpose)) return null;
      const { canceled, filePaths } = await dialog.showOpenDialog(win, {
        title: display(msg(titles[purpose]), locale),
        buttonLabel: display(msg(purpose === 'open' ? 'common.open' : 'native.select'), locale), properties: ['openDirectory'],
      });
      if (canceled || !filePaths[0]) return null;
      const folder = filePaths[0];
      (purpose === 'target' ? roots : approved).add(folder);
      return folder;
    },

    async exportItems(session,version,targets) {
      const batch=await projects.prepareItems(session,version,targets);
      return saveItems(win,locale,batch);
    },
    async exportPackage(session, target, output, expectedHash) {
      const pkg=await projects.prepare(session,target,true,false,output);
      if (expectedHash!==undefined && expectedHash!==digest(Buffer.from(pkg.bytes))) throw failure('native.outputChanged');
      return savePackage(win,locale,pkg);
    },

    async pickProjectZip() {
      const { canceled, filePaths } = await dialog.showOpenDialog(win, {
        title: display(msg('commands.import'), locale), buttonLabel: display(msg('native.select'), locale),
        properties: ['openFile'], filters: [{ name: 'ModLattice ZIP', extensions: ['zip'] }],
      });
      if (canceled || !filePaths[0]) return null;
      const plan = await projects.prepareProjectZip(filePaths[0]);
      const id = randomUUID();
      selectedZip = { id, plan };
      return { id, ...plan.preview };
    },

    async importProject(id, target) {
      if (!selectedZip || selectedZip.id !== id) throw failure('project.invalidImport');
      const { plan } = selectedZip;
      selectedZip = undefined;
      if (!target) return null;
      return plan.importProject(target.folder, target.name);
    },

    async pickPackage() {
      const { canceled, filePaths } = await dialog.showOpenDialog(win, {
        title: display(msg('project.packs'), locale), buttonLabel: display(msg('common.import'), locale),
        properties: ['openFile'],
        filters: [{ name: 'Minecraft', extensions: ['mcaddon', 'mcpack', 'mcworld', 'mctemplate', 'zip'] }],
      });
      selectedPackage=undefined;
      if (canceled || !filePaths[0]) return null;
      const driver=platforms.require();
      if(!driver.listArchive)throw failure('errors.targetUnsupported');
      const listing=await driver.listArchive(filePaths[0]);
      selectedPackage={path:filePaths[0],hash:listing.hash};
      return {name:path.basename(filePaths[0]),listing};
    },

    async createProject(folder, settings, archive, selection) {
      if (archive !== undefined && (!selectedPackage || archive !== path.basename(selectedPackage.path) ||
          selection?.hash!==selectedPackage.hash)) {
        throw failure('errors.choosePackage');
      }
      return projects.api.createProject(folder, settings, archive === undefined ? undefined : selectedPackage?.path,selection);
    },

    async projectTarget(folder, name, reserved) {
      // Only inspect direct entries of approved destinations. Never return the listing.
      if (!roots.has(folder) || !safeName(name)
        || !Array.isArray(reserved) || !reserved.every(value => typeof value === 'string')) return null;
      const existing = await readdir(folder).catch(() => null);
      if (!existing) return null;
      const candidate = availableName(name, [...existing, ...reserved]);
      return { name: candidate, path: path.join(folder, candidate) };
    },

    async revealFolder(folder) {
      if ((!roots.has(folder) && !approved.has(folder)) || !path.isAbsolute(folder)) return 'unavailable';
      // Missing project folders may still have an existing parent on the same volume.
      let directory = folder;
      while (true) {
        const info = await stat(directory).catch((error: NodeJS.ErrnoException) => {
          if (error.code !== 'ENOENT') throw error;
          return null;
        });
        if (info) {
          if (!info.isDirectory() || await shell.openPath(directory)) return 'unavailable';
          return directory === folder ? 'opened' : 'parent';
        }
        const parent = path.dirname(directory);
        if (parent === directory) return 'unavailable';
        directory = parent;
      }
    },

    async setTheme(theme) {
      if (process.platform === 'win32' && (theme === 'dark' || theme === 'light')) {
        win.setTitleBarOverlay(overlay(theme));
      }
    },

    async windowCommand(command) {
      switch (command) {
        case 'minimize': win.minimize(); break;
        case 'maximize': win.isMaximized() ? win.unmaximize() : win.maximize(); break;
        case 'fullscreen': win.setFullScreen(!win.isFullScreen()); break;
        case 'quit': win.close(); break;
      }
    },
  };

  for (const channel of desktopChannels) {
    page.ipc.handle(channel, async (event, ...args:unknown[]) => {
      const frame = event.senderFrame;
      const playerSetting = frame?.url === url + '#player' && ['systemLanguages', 'setTheme', 'setZoom'].includes(channel);
      if (!frame || frame !== page.mainFrame || (frame.url !== url && !playerSetting)) {
        throw new Error('Invalid application frame');
      }
      const transition = channel === 'startupProject' || channel === 'openProject' || channel === 'createProject'
        || channel === 'editProject' || channel === 'importProject';
      if (transition) changing++;
      try {
        return await invoke(api,channel,args);
      } catch (error) {
        const cancelled = cancelledRead(channel, args, error);
        if (cancelled) return cancelled;
        throw new Error('ML2:' + JSON.stringify(desktopFailure(channel, args, error)));
      } finally {
        if (transition) changing--;
      }
    });
  }
}
