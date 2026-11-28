const { app, BrowserWindow, Menu, Tray, dialog } = require('electron');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

let window;
let tray;
let server;
let quitting = false;
function showWindow() {
  if (!window || window.isDestroyed()) return;
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
}

async function launch() {
  const resources = app.isPackaged ? process.resourcesPath : path.join(__dirname, '..');
  const bundle = app.isPackaged ? path.join(resources, 'server/server.mjs') : path.join(__dirname, 'dist/server.mjs');
  const icon = app.isPackaged ? path.join(resources, 'icon.png') : path.join(__dirname, 'build/icon.png');
  const { startServer } = await import(pathToFileURL(bundle).href);
  server = await startServer({
    port: Number(process.env.CGX_PORT ?? 4317), fallbackPort: true,
    dataDir: path.join(app.getPath('userData'), 'data'),
    webDist: path.join(resources, 'web/dist'), templatesDir: path.join(resources, 'shared/templates')
  });
  const url = 'http://127.0.0.1:' + server.port;
  window = new BrowserWindow({ width: 1440, height: 900, backgroundColor: '#09090b',
    autoHideMenuBar: true, icon, show: false,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
  Menu.setApplicationMenu(null);
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event, target) => {
    if (new URL(target).origin !== url) event.preventDefault();
  });
  window.on('close', event => {
    if (!quitting) { event.preventDefault(); window.hide(); }
  });
  tray = new Tray(icon);
  tray.setToolTip('CGX');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: '打开 CGX', click: showWindow },
    { label: '退出', click: () => app.quit() }
  ]));
  tray.on('click', showWindow);
  await window.loadURL(url);
  showWindow();
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', showWindow);
  app.on('activate', showWindow);
  app.on('before-quit', event => {
    if (quitting) return;
    quitting = true;
    if (server) {
      event.preventDefault();
      server.close().finally(() => app.quit());
    }
  });
  app.whenReady().then(launch).catch(error => {
    dialog.showErrorBox('CGX 启动失败', error.message);
    app.quit();
  });
}
