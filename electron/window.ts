import { previewResource, allowsDocumentation } from './composition/scene';
import { app, BrowserWindow, net, protocol, shell } from 'electron';
import path from 'node:path';
import { readFileSync, readdirSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { attachDesktop, overlay } from './desktop';

export const entry = 'modlattice://app/index.html';
protocol.registerSchemesAsPrivileged([{
  scheme: 'modlattice', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true },
}]);

// Vite replaces dist while a development process can still request lazy chunks.
// Pin that process to its original build, including workers and CSS dependencies.
function developmentBundle(dist: string) {
  const types: Record<string,string> = {
    html:'text/html', js:'text/javascript', css:'text/css', svg:'image/svg+xml',
    ttf:'font/ttf', woff:'font/woff', woff2:'font/woff2',
  };
  const files = new Map<string,Blob>();
  const add = (name:string) => {
    const type = types[path.extname(name).slice(1)];
    if (type) files.set('/'+name, new Blob([new Uint8Array(readFileSync(path.join(dist,name)))], {type}));
  };
  add('index.html');
  for (const entry of readdirSync(path.join(dist,'assets'), {withFileTypes:true}))
    if (entry.isFile()) add('assets/'+entry.name);
  return files;
}

// Workers and the page share one origin. Project paths are never served here.
function serveRenderer() {
  if (protocol.isProtocolHandled('modlattice')) return;
  const dist = path.join(__dirname, '..', 'dist');
  const bundle = app.isPackaged ? undefined : developmentBundle(dist);
  protocol.handle('modlattice', request => {
    const url = new URL(request.url);
    if (request.method === 'GET' && url.host === 'app' && url.pathname.startsWith('/preview/')) {
      const result = previewResource(request.url, () => app.getPath(process.platform === 'linux' ? 'home' : 'appData'));
      if (result) return result.then(data => Response.json(data, {
        headers: { 'Cache-Control': 'no-store', 'Cross-Origin-Resource-Policy': 'same-origin' },
      }));
    }
    if (url.host !== 'app' || !/^\/(?:index\.html|assets\/[\w.-]+\.(?:js|css|svg|ttf|woff2?))$/.test(url.pathname)) {
      return new Response(null, { status: 404 });
    }
    if (bundle) {
      const asset = bundle.get(url.pathname);
      return asset ? new Response(asset) : new Response(null, { status:404 });
    }
    return net.fetch(pathToFileURL(path.join(dist, url.pathname)).href);
  });
}

export function createMainWindow(launch?:import('./composition/localMcp').Launch) {
  serveRenderer();
  const win = new BrowserWindow({
    width: 1280, height: 800, minWidth: 800, minHeight: 500,
    title: 'ModLattice 2', show: false, backgroundColor: '#202020',
    ...(process.platform === 'win32' ? { titleBarStyle: 'hidden', titleBarOverlay: overlay('dark') } : {}),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, sandbox: true, nodeIntegration: false,
    },
  });
  attachDesktop(win, entry,launch);
  win.webContents.on('did-create-window',child=>{
    child.webContents.setWindowOpenHandler(()=>({action:'deny'}));
    child.webContents.on('will-navigate',event=>event.preventDefault());
    child.removeMenu();
  });
  win.webContents.setWindowOpenHandler(({ url,frameName }) => {
    if(url==='about:blank'&&frameName==='modlattice-world'&&win.webContents.getURL()===entry){
      return {action:'allow',overrideBrowserWindowOptions:{
        title:'ModLattice 2',backgroundColor:'#171d24',width:1400,height:900,minWidth:880,minHeight:560,
        show:win.isVisible(),webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false},
      }};
    }
    if (allowsDocumentation(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', event => event.preventDefault());
  return win;
}
