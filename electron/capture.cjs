const { app, BrowserWindow, desktopCapturer, ipcMain, screen, systemPreferences } = require('electron');
const path = require('node:path');
const fs = require('node:fs/promises');

module.exports = function installCapture({ getMain, ensureMain, preload, development }) {
  let helper, overlay, capturedImage;
  const startURL = development ? 'http://127.0.0.1:5173/' : 'graphicllm://app/';
  const directory = path.join(app.getPath('userData'), 'capture-inbox');
  const validID = (value) => typeof value === 'string' && /^[a-zA-Z0-9-]{1,80}$/.test(value);
  const validImage = (value) =>
    typeof value === 'string' &&
    value.length <= 24 * 1024 * 1024 &&
    /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(value);
  const allowed = (event, windows) =>
    windows.some(
      (window) =>
        window &&
        !window.isDestroyed() &&
        window.webContents === event.sender &&
        window.webContents.mainFrame === event.senderFrame &&
        event.senderFrame.url.startsWith(startURL),
    );
  const protect = (window) => {
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', (event, url) => {
      if (!url.startsWith(startURL)) event.preventDefault();
    });
  };
  const options = {
    preload,
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: true,
    webSecurity: true,
  };
  const open = async () => {
    if (helper && !helper.isDestroyed()) {
      helper.show();
      helper.focus();
      return;
    }
    helper = new BrowserWindow({
      width: 450,
      height: 720,
      minWidth: 340,
      minHeight: 520,
      title: 'GraphicLLM · 摘录窗口',
      alwaysOnTop: true,
      backgroundColor: '#F5F4F0',
      webPreferences: options,
    });
    protect(helper);
    helper.on('closed', () => {
      helper = undefined;
      if (overlay && !overlay.isDestroyed()) overlay.close();
    });
    await helper.loadURL(startURL + '?capture=1');
  };
  ipcMain.handle('capture:open', async (event) => {
    if (!allowed(event, [getMain()])) throw new Error('Invalid window.');
    await open();
  });
  ipcMain.handle('capture:main', (event) => {
    if (!allowed(event, [helper])) throw new Error('Invalid window.');
    ensureMain();
    getMain()?.show();
    getMain()?.focus();
  });
  ipcMain.handle('capture:screen', async (event) => {
    if (!allowed(event, [helper])) throw new Error('Invalid window.');
    if (overlay && !overlay.isDestroyed()) return;
    if (
      process.platform === 'darwin' &&
      ['denied', 'restricted'].includes(systemPreferences.getMediaAccessStatus('screen'))
    )
      throw new Error('请在系统设置的「隐私与安全 → 屏幕录制」中允许 GraphicLLM。');
    const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    helper.hide();
    try {
      await new Promise((resolve) => setTimeout(resolve, 220));
      const factor = Math.min(
        display.scaleFactor,
        2,
        5000 / Math.max(display.size.width, display.size.height),
      );
      const sources = await desktopCapturer.getSources({
        types: ['screen'],
        thumbnailSize: {
          width: Math.round(display.size.width * factor),
          height: Math.round(display.size.height * factor),
        },
      });
      const source = sources.find((item) => item.display_id === String(display.id));
      if (!source || source.thumbnail.isEmpty()) throw new Error('无法读取屏幕，请检查屏幕录制权限。');
      capturedImage = source.thumbnail.toDataURL();
      overlay = new BrowserWindow({
        ...display.bounds,
        frame: false,
        resizable: false,
        alwaysOnTop: true,
        skipTaskbar: true,
        backgroundColor: '#F5F4F0',
        webPreferences: options,
      });
      protect(overlay);
      overlay.setAlwaysOnTop(true, 'screen-saver');
      overlay.on('closed', () => {
        overlay = undefined;
        capturedImage = undefined;
        helper?.show();
      });
      await overlay.loadURL(startURL + '?capture=1&overlay=1');
    } catch (error) {
      helper?.show();
      throw error;
    }
  });
  ipcMain.handle('capture:overlay-image', (event) => {
    if (!allowed(event, [overlay])) throw new Error('Invalid window.');
    return capturedImage;
  });
  ipcMain.handle('capture:finish', (event, image) => {
    if (!allowed(event, [overlay]) || !validImage(image)) throw new Error('Invalid capture.');
    helper?.webContents.send('capture:image', image);
    overlay.close();
    helper?.focus();
  });
  ipcMain.handle('capture:cancel', (event) => {
    if (allowed(event, [overlay])) overlay.close();
  });
  ipcMain.handle('capture:submit', async (event, item) => {
    if (
      !allowed(event, [helper]) ||
      !item ||
      !validID(item.id) ||
      !validImage(item.image) ||
      !['image', 'question', 'ask'].includes(item.mode) ||
      typeof item.question !== 'string' ||
      (item.syncToCanvas !== undefined && typeof item.syncToCanvas !== 'boolean') ||
      (item.workspaceId !== undefined && typeof item.workspaceId !== 'string') ||
      item.question.length > 20000 ||
      (item.mode === 'ask' && !item.question.trim())
    )
      throw new Error('Invalid capture.');
    await fs.mkdir(directory, { recursive: true });
    const target = path.join(directory, item.id + '.json');
    await fs.writeFile(
      target + '.tmp',
      JSON.stringify({
        id: item.id,
        image: item.image,
        mode: item.mode,
        question: item.question,
        syncToCanvas: item.syncToCanvas,
        workspaceId: item.workspaceId,
      }),
    );
    await fs.rename(target + '.tmp', target);
    ensureMain();
    getMain()?.webContents.send('capture:ready');
  });
  ipcMain.handle('capture:pending', async (event) => {
    if (!allowed(event, [getMain()])) throw new Error('Invalid window.');
    await fs.mkdir(directory, { recursive: true });
    const names = (await fs.readdir(directory)).filter((name) => name.endsWith('.json'));
    const pending = await Promise.all(
      names.map(async (name) => {
        const file = path.join(directory, name);
        const key = name.slice(0, -5);
        if (!validID(key)) {
          await fs.rm(file, { force: true });
          return;
        }
        const contents = await fs.readFile(file, 'utf8');
        try {
          return { key, item: JSON.parse(contents) };
        } catch {
          return { key };
        }
      }),
    );
    return pending.filter(Boolean);
  });
  ipcMain.handle('capture:ack', async (event, id) => {
    if (!allowed(event, [getMain()]) || !validID(id)) throw new Error('Invalid capture.');
    await fs.rm(path.join(directory, id + '.json'), { force: true });
  });
  return { open };
};
