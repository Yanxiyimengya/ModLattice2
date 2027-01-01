import { dialog, type BrowserWindow } from 'electron';
import type { Tool } from '../agent/core/protocol';
import { webTool } from '../agent/web/fetch';
import { searchTool } from '../agent/web/search';
import type { WebConfig } from '../agent/web/transport';
import { bedrockEditor } from '../platforms/bedrock/agent/editor';
import { renderParticles } from './agent/particleRender';
import type { AgentPorts, ProjectAccess } from '../platforms/bedrock/agent/ports';

// Capture this window's native capabilities at composition. A tool never gets
// a BrowserWindow, arbitrary IPC dispatcher or a renderer-selected policy.
export function agentPorts(win:BrowserWindow): AgentPorts {
  return {
    renderParticles,
    async chooseDirectory(title,buttonLabel) {
      const chosen = await dialog.showOpenDialog(win,{properties:['openDirectory'],title,buttonLabel});
      return chosen.canceled ? undefined : chosen.filePaths[0];
    },
    webTools() {
      const web: WebConfig = {
        systemProxy:url=>win.webContents.session.resolveProxy(url),
        proxy:process.env.ML_AGENT_WEB_PROXY,
        dns:process.env.ML_AGENT_WEB_DNS === 'cloudflare' ? 'cloudflare' : undefined,
      };
      const tools: Tool[] = [webTool(web, async (html,url,signal) => {
        const browser = await import('./agent/webRender');
        return browser.render(html,url,web,signal);
      })];
      if (process.env.ML_AGENT_SEARCH_URL) tools.push(searchTool(web,process.env.ML_AGENT_SEARCH_URL));
      return tools;
    },
  };
}

export function desktopEditor(win:BrowserWindow, projects:ProjectAccess) {
  return bedrockEditor(projects,agentPorts(win));
}
