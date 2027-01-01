import { app, BrowserWindow, Menu } from 'electron';
import { createMainWindow, entry } from './window';

const launch:import('./composition/localMcp').Launch|undefined=process.env.ML_PROJECT_LAUNCH?JSON.parse(process.env.ML_PROJECT_LAUNCH):undefined;
delete process.env.ML_PROJECT_LAUNCH;
// Windows safeStorage needs the same Local State as the editor.
if(launch)app.setPath('userData',launch.data);
const player = process.argv.includes('--player');

function createWindow(): BrowserWindow {
  const window = createMainWindow(launch);
  window.once('ready-to-show', () => window.show());
  window.loadURL(player ? entry + '#player' : entry).catch(error => console.error(error));
  return window;
}

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  if(launch?.headless){
    void import('./protocols/headless').then(({headless})=>headless(launch,()=>app.exit(),true)).catch(error=>{console.error(error);app.exit(1);});
    return;
  }
  let cleanup:Promise<void>|undefined;
  let cleaned=false;
  app.on('will-quit',event=>{
    if(cleaned)return;
    event.preventDefault();
    cleanup??=import('./composition/testCleanup')
      .then(({cleanupTestDeployments})=>cleanupTestDeployments(app.getPath('userData')))
      .then(issues=>{for(const issue of issues)console.warn('Test cleanup',issue);})
      .catch(error=>console.warn('Test cleanup',error))
      .finally(()=>{cleaned=true;app.quit();});
  });
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
