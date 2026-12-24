const { app, BrowserWindow, dialog, ipcMain, net, protocol, shell, Menu, safeStorage } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { randomUUID } = require('node:crypto');

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'graphicllm',
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true },
  },
]);
const isDevelopment = process.env.GRAPHICLLM_DEV === '1';
const requests = new Map();
let mainWindow;
let openedWorkspaceFile;
const workspacePaths = new Map();
const workspaceFileLimit = 250 * 1024 * 1024;

function allowedSender(event) {
  const url = event.senderFrame?.url;
  return (
    event.sender === mainWindow?.webContents &&
    event.senderFrame === mainWindow.webContents.mainFrame &&
    (isDevelopment ? url?.startsWith('http://127.0.0.1:5173/') : url?.startsWith('graphicllm://app/'))
  );
}

function secretPath(event, id) {
  if (!allowedSender(event) || typeof id !== 'string' || !/^[a-f0-9]{64}$/.test(id))
    throw new Error('Invalid secret request.');
  return path.join(app.getPath('userData'), 'secrets.bin');
}

function requireSecureStorage() {
  if (
    !safeStorage.isEncryptionAvailable() ||
    (process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text')
  )
    throw new Error('系统安全存储不可用，无法保存 API Key。');
}

function readSecrets(filename) {
  if (!fs.existsSync(filename)) return {};
  requireSecureStorage();
  return JSON.parse(safeStorage.decryptString(fs.readFileSync(filename)));
}

function writeSecrets(filename, values) {
  requireSecureStorage();
  const temp = `${filename}.tmp`;
  try {
    fs.writeFileSync(temp, safeStorage.encryptString(JSON.stringify(values)), { mode: 0o600 });
    fs.renameSync(temp, filename);
  } finally {
    fs.rmSync(temp, { force: true });
  }
}

ipcMain.handle('secret:get', (event, id) => readSecrets(secretPath(event, id))[id]);
ipcMain.handle('secret:set', (event, id, value) => {
  const filename = secretPath(event, id);
  if (typeof value !== 'string' || !value) throw new Error('Invalid secret value.');
  writeSecrets(filename, { ...readSecrets(filename), [id]: value });
});
ipcMain.handle('secret:delete', (event, id) => {
  const filename = secretPath(event, id);
  const values = readSecrets(filename);
  if (!Object.hasOwn(values, id)) return;
  delete values[id];
  if (Object.keys(values).length) writeSecrets(filename, values);
  else fs.unlinkSync(filename);
});

function validEndpoint(value) {
  const url = new URL(value);
  if (url.username || url.password || url.search || url.hash) throw new Error('服务地址无效。');
  if (
    url.protocol !== 'https:' &&
    !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
  )
    throw new Error('仅支持 HTTPS 或本机 HTTP 服务地址。');
  if (!/(\/responses|\/chat\/completions|\/models)$/.test(url.pathname))
    throw new Error('服务地址接口路径不受支持。');
  return url.href;
}
ipcMain.on('ai:start', async (event, payload) => {
  if (!allowedSender(event)) return;
  let controller;
  let networkError;
  const emit = (data) => {
    if (!event.sender.isDestroyed()) event.sender.send('ai:chunk', { id: payload?.id, ...data });
  };
  try {
    if (
      !payload ||
      typeof payload.id !== 'string' ||
      typeof payload.body !== 'string' ||
      typeof payload.key !== 'string' ||
      payload.body.length > 25 * 1024 * 1024 ||
      requests.has(payload.id)
    )
      throw new Error('Invalid request.');
    controller = new AbortController();
    requests.set(payload.id, controller);
    const endpoint = validEndpoint(payload.url);
    const isList = new URL(endpoint).pathname.endsWith('/models');
    networkError = '无法连接模型服务，请检查网络和服务地址。';
    const response = await fetch(endpoint, {
      method: isList ? 'GET' : 'POST',
      redirect: 'error',
      headers: {
        ...(isList ? { Accept: 'application/json' } : { 'Content-Type': 'application/json' }),
        ...(payload.key ? { Authorization: `Bearer ${payload.key}` } : {}),
      },
      ...(isList ? {} : { body: payload.body }),
      signal: controller.signal,
    });
    networkError = '连接已断开，回答不完整，可以重试。';
    emit({ kind: 'headers', status: response.status, contentType: response.headers.get('content-type') });
    const decoder = new TextDecoder();
    for await (const chunk of response.body ?? [])
      emit({ kind: 'data', data: decoder.decode(chunk, { stream: true }) });
    const final = decoder.decode();
    if (final) emit({ kind: 'data', data: final });
    emit({ kind: 'done' });
  } catch (error) {
    emit({
      kind: 'error',
      message: controller?.signal.aborted ? '请求已取消。' : (networkError ?? error.message),
    });
  } finally {
    if (payload?.id) requests.delete(payload.id);
  }
});
ipcMain.on('ai:cancel', (event, id) => {
  if (allowedSender(event)) requests.get(id)?.abort();
});
ipcMain.on('workspace:edit', (event, command) => {
  if (allowedSender(event) && ['undo', 'redo', 'paste', 'selectAll'].includes(command))
    event.sender[command]();
});

async function writeFileAtomically(filename, data) {
  const temporary = path.join(path.dirname(filename), `.graphicllm-${randomUUID()}.tmp`);
  try {
    await fs.promises.writeFile(temporary, data, { flag: 'wx', mode: 0o600 });
    await fs.promises.rename(temporary, filename);
  } finally {
    await fs.promises.rm(temporary, { force: true });
  }
}

ipcMain.handle('workspace:open-file', async (event) => {
  if (!allowedSender(event)) throw new Error('Invalid workspace file request.');
  openedWorkspaceFile = undefined;
  const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
    title: '打开 .gllm',
    filters: [{ name: 'GraphicLLM', extensions: ['gllm'] }],
    properties: ['openFile'],
  });
  if (canceled) return;
  const [filename] = filePaths;
  if (path.extname(filename).toLowerCase() !== '.gllm') throw new Error('Invalid workspace file.');
  const file = await fs.promises.open(filename, 'r');
  try {
    const stat = await file.stat();
    if (!stat.isFile()) throw new Error('Invalid workspace file.');
    if (stat.size > workspaceFileLimit) throw new Error('工作区文件不能超过 250 MB。');
    const data = Buffer.alloc(stat.size + 1);
    let length = 0;
    while (length < data.length) {
      const { bytesRead } = await file.read(data, length, data.length - length, length);
      if (!bytesRead) break;
      length += bytesRead;
    }
    if (length !== stat.size) throw new Error('读取过程中工作区文件已被修改，请重试。');
    const token = randomUUID();
    openedWorkspaceFile = { filename, token };
    return { token, name: path.basename(filename), bytes: new Uint8Array(data.subarray(0, length)) };
  } finally {
    await file.close();
  }
});

ipcMain.handle('workspace:bind-file', (event, id, token) => {
  if (!allowedSender(event) || typeof id !== 'string') throw new Error('Invalid workspace file request.');
  if (token === undefined) {
    workspacePaths.delete(id);
    return;
  }
  if (typeof token !== 'string' || token !== openedWorkspaceFile?.token)
    throw new Error('Invalid workspace file binding.');
  const { filename } = openedWorkspaceFile;
  // 一个文件只绑定最近打开它的工作区，否则两个工作区保存时会互相覆盖。
  for (const [other, bound] of workspacePaths) if (bound === filename) workspacePaths.delete(other);
  workspacePaths.set(id, filename);
  openedWorkspaceFile = undefined;
});

ipcMain.handle('workspace:save-file', async (event, id, data) => {
  if (!allowedSender(event) || typeof id !== 'string' || !(data instanceof ArrayBuffer))
    throw new Error('Invalid workspace file request.');
  const filename = workspacePaths.get(id);
  if (!filename) return false;
  if (data.byteLength > workspaceFileLimit) throw new Error('工作区文件不能超过 250 MB。');
  await writeFileAtomically(filename, Buffer.from(data));
  return true;
});

ipcMain.handle('workspace:print-pdf', async (event, name) => {
  if (!allowedSender(event) || typeof name !== 'string') throw new Error('Invalid PDF export request.');
  const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
    title: '打印 / 导出 PDF',
    defaultPath: `${name.replace(/[\\/:*?"<>|]/g, '_')}.pdf`,
    filters: [{ name: 'PDF', extensions: ['pdf'] }],
  });
  if (canceled || !filePath) return;
  const pdf = await event.sender.printToPDF({ printBackground: true, preferCSSPageSize: true });
  await writeFileAtomically(filePath, pdf);
});

const primaryInstance = app.requestSingleInstanceLock();
if (!primaryInstance) app.quit();
else
  app.on('second-instance', () => {
    if (mainWindow?.isMinimized()) mainWindow.restore();
    mainWindow?.show();
    mainWindow?.focus();
  });

if (primaryInstance)
  app.whenReady().then(async () => {
    const dist = path.resolve(__dirname, '../dist');
    protocol.handle('graphicllm', async (request) => {
      const url = new URL(request.url);
      if (url.host !== 'app') return new Response('Not found', { status: 404 });
      const pathname = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
      const target = path.resolve(dist, `.${pathname}`);
      if (!target.startsWith(dist + path.sep)) return new Response('Forbidden', { status: 403 });
      const response = await net.fetch(pathToFileURL(target).href);
      const headers = new Headers(response.headers);
      headers.set(
        'Content-Security-Policy',
        "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; worker-src 'self' blob:; connect-src 'self' blob: data:; object-src 'none'; base-uri 'self'; frame-src 'none'",
      );
      return new Response(response.body, { status: response.status, headers });
    });
    function createWindow() {
      mainWindow = new BrowserWindow({
        width: 1440,
        height: 1000,
        minWidth: 760,
        minHeight: 580,
        title: 'GraphicLLM',
        backgroundColor: '#F5F4F0',
        webPreferences: {
          preload: path.join(__dirname, 'preload.cjs'),
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
          webSecurity: true,
        },
      });
      const dispatch = (command) => {
        const focused = BrowserWindow.getFocusedWindow();
        if (focused && focused !== mainWindow) {
          if (command === 'closeTab') focused.close();
          else if (['undo', 'redo', 'selectAll'].includes(command)) focused.webContents[command]();
          return;
        }
        mainWindow?.webContents.send('workspace:shortcut', command);
      };
      mainWindow.webContents.on('before-input-event', (event, input) => {
        if (
          input.type !== 'keyDown' ||
          input.alt ||
          !(process.platform === 'darwin' ? input.meta : input.control)
        )
          return;
        const key = input.key.toLowerCase();
        const shortcuts = input.shift
          ? { t: 'reopenTab', z: 'redo' }
          : { t: 'newTab', w: 'closeTab', z: 'undo', y: 'redo', s: 'save', f: 'find', k: 'search' };
        const action = Object.hasOwn(shortcuts, key) ? shortcuts[key] : undefined;
        if (action) {
          event.preventDefault();
          if (!input.isAutoRepeat) dispatch(action);
        }
      });
      Menu.setApplicationMenu(
        Menu.buildFromTemplate([
          ...(process.platform === 'darwin' ? [{ role: 'appMenu' }] : []),
          {
            label: '文件',
            submenu: [
              { label: '新建画布', accelerator: 'CommandOrControl+T', click: () => dispatch('newTab') },
              { label: '关闭画布', accelerator: 'CommandOrControl+W', click: () => dispatch('closeTab') },
              {
                label: '恢复关闭的画布',
                accelerator: 'CommandOrControl+Shift+T',
                click: () => dispatch('reopenTab'),
              },
              { label: '保存工作区', accelerator: 'CommandOrControl+S', click: () => dispatch('save') },
              { type: 'separator' },
              { role: 'quit' },
            ],
          },
          {
            label: '编辑',
            submenu: [
              { label: '撤销', accelerator: 'CommandOrControl+Z', click: () => dispatch('undo') },
              { label: '重做', accelerator: 'CommandOrControl+Shift+Z', click: () => dispatch('redo') },
              { type: 'separator' },
              { role: 'cut' },
              { role: 'copy' },
              { role: 'paste' },
              { label: 'Select All', accelerator: 'CommandOrControl+A', click: () => dispatch('selectAll') },
            ],
          },
          { role: 'viewMenu' },
          { role: 'windowMenu' },
        ]),
      );
      mainWindow.webContents.setWindowOpenHandler(({ url }) => {
        if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
        return { action: 'deny' };
      });
      mainWindow.webContents.on('will-navigate', (event, url) => {
        const allowed = isDevelopment
          ? url.startsWith('http://127.0.0.1:5173/')
          : url.startsWith('graphicllm://app/');
        if (!allowed) event.preventDefault();
      });
      mainWindow.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) =>
        callback(false),
      );
      mainWindow.on('closed', () => {
        requests.forEach((controller) => controller.abort());
        openedWorkspaceFile = undefined;
        workspacePaths.clear();
        mainWindow = undefined;
      });
      void mainWindow.loadURL(isDevelopment ? 'http://127.0.0.1:5173/' : 'graphicllm://app/');
    }
    require('./capture.cjs')({
      getMain: () => mainWindow,
      ensureMain: () => {
        if (!mainWindow) createWindow();
      },
      preload: path.join(__dirname, 'preload.cjs'),
      development: isDevelopment,
    });
    createWindow();
    app.on('activate', () => {
      if (!BrowserWindow.getAllWindows().length) createWindow();
    });
  });
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
