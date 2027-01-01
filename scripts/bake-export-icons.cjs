// Refresh the exporter's PNGs after changing ProjectIcon.vue:
// npx electron scripts/bake-export-icons.cjs
// The packaged main process has neither the Vue source nor a DOM.
const { app, BrowserWindow } = require('electron');
const { readFileSync, writeFileSync, mkdtempSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { PNG } = require('pngjs');
const { createSSRApp } = require('vue');
const { renderToString } = require('vue/server-renderer');

app.setPath('userData', mkdtempSync(join(tmpdir(), 'ml-pack-icons-')));
app.disableHardwareAcceleration();

async function rasterize(svg) {
  const image = new Image();
  image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  canvas.getContext('2d').drawImage(image, 0, 0);
  return canvas.toDataURL().split(',')[1];
}

app.whenReady().then(async () => {
  const source = name => readFileSync(join(__dirname, '../src/start', name), 'utf8');
  const template = source('ProjectIcon.vue').match(/<template>([\s\S]*?)<\/template>/)[1];
  const presets = source('projects.ts').match(/export const presets = \[([\s\S]*?)\]/)[1].match(/\w+/g);
  const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true } });
  await win.loadURL('about:blank');
  const icons = {};
  for (const kind of presets) {
    const component = { template, props: ['kind', 'image'], methods: { t: key => key } };
    const markup = await renderToString(createSSRApp(component, { kind }));
    const svg = markup.replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" ');
    const base64 = await win.webContents.executeJavaScript(`(${rasterize})(${JSON.stringify(svg)})`);
    const png = PNG.sync.read(Buffer.from(base64, 'base64'));
    if (!png.data.some(byte => byte)) throw Error('Empty icon: ' + kind);
    icons[kind] = PNG.sync.write(png, { filterType: 0, deflateStrategy: 0 }).toString('base64');
  }
  if (new Set(Object.values(icons)).size !== presets.length) throw Error('Duplicate preset icons');
  writeFileSync(join(__dirname, '../electron/platforms/bedrock/export/icons.json'), JSON.stringify(icons, null, 2) + '\n');
  console.log('Bedrock pack icons:', presets.length);
  app.quit();
}).catch(error => { console.error(error); app.exit(1); });
