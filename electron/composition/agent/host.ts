import { app, dialog, shell, type BrowserWindow } from 'electron';
import { join } from 'node:path';
import type { AgentPlatform } from '../../api';
import { uid } from '../../agent/node/data';
import type { AgentHostPorts } from '../../agent/ports';
import {display,msg} from '../../i18n';
import { Preferences, secureStorage } from '../../agent/preferences';
import { Shelf } from '../../agent/shelf';
import { SpeechStore } from '../../agent/speech/store';
import { Voice } from '../../agent/voice';
import { visitReplyURL } from './replyMedia';
import { desktopServers } from './mcp';

let sharedSpeech: SpeechStore | undefined;

export function desktopAgentPorts(win: BrowserWindow, url: string): AgentHostPorts<AgentPlatform> {
  const page = win.webContents;
  const current = () => !win.isDestroyed() && !page.isDestroyed() && page.getURL() === url;
  const speech = sharedSpeech ??= new SpeechStore(join(app.getPath('userData'), 'dictation'));
  return {
    speech,
    mcpStore:()=>desktopServers(current),
    preferences: () => new Preferences(win),
    persistent: secureStorage,
    shelf: (key, changesProject, source) => new Shelf<AgentPlatform>(key, changesProject, source),
    window: {
      openArt:folder=>shell.openPath(folder),
      async saveMcp(name){
        const choice=await dialog.showSaveDialog(win,{defaultPath:name});
        return current()&&!choice.canceled?choice.filePath:undefined;
      },
      send(session, event) {
        if (current()) page.send('agent-event', session, event);
      },
      watch(reset, unsubscribe) {
        win.once('closed', unsubscribe);
        page.on('render-process-gone', reset);
        page.on('did-start-loading', reset);
        win.on('closed', reset);
      },
      voice: partial => new Voice(page, url, speech, partial),
      async chooseReference() {
        const chosen = await dialog.showOpenDialog(win, { properties: ['openDirectory'] });
        return chosen.canceled ? undefined : chosen.filePaths[0];
      },
      async saveHistory(scope,locale) {
        if(!current())return;
        const stamp=new Date().toISOString().replace(/[:.]/g,'-');
        const chosen=await dialog.showSaveDialog(win,{
          title:display(msg(scope==='all'?'agent.exportAllHistory':'agent.exportThreadHistory'),locale)+' · '+display(msg('agent.historyExportPlaintext'),locale),
          defaultPath:join(app.getPath('documents'),'ModLattice-Agent-'+stamp+'.json'),
          filters:[{name:'JSON',extensions:['json']}]
        });
        return current()&&!chosen.canceled?chosen.filePath:undefined;
      },
      async savePeer(active) {
        const chosen = await dialog.showSaveDialog(win, {
          defaultPath: 'ModLattice-' + uid() + '.mlpeer',
          filters: [{ name: 'MCP · ' + active, extensions: ['mlpeer'] }],
        });
        return chosen.canceled ? undefined : chosen.filePath;
      },
      async openPeer() {
        const chosen = await dialog.showOpenDialog(win, {
          properties: ['openFile'],
          filters: [{ name: 'MCP', extensions: ['mlpeer'] }],
        });
        return chosen.canceled ? undefined : chosen.filePaths[0];
      },
      visit: (request, locale, projectCurrent) =>
        visitReplyURL(win, request, locale, () => current() && projectCurrent()),
    },
  };
}
