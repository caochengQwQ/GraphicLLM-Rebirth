// 桌面测试的入口：窗口照常渲染，但不显示、不抢焦点，也不占用程序坞。
const Module = require('node:module');
const electron = require('electron');
const { name, productName } = require('../package.json');

// Electron 的 getAllWindows() 按类名识别窗口，子类必须仍叫 BrowserWindow。
const BackgroundWindow = class BrowserWindow extends electron.BrowserWindow {
  constructor(options = {}) {
    super({
      ...options,
      show: false,
      webPreferences: { ...options.webPreferences, backgroundThrottling: false },
    });
  }
  show() {}
  showInactive() {}
  focus() {}
};

if (process.platform === 'darwin') electron.app.setActivationPolicy('prohibited');
// 与 `electron .` 使用同一应用名，安全存储才会沿用同一个钥匙串条目。
electron.app.setName(productName ?? name);
const background = Object.create(electron, { BrowserWindow: { value: BackgroundWindow, enumerable: true } });
const load = Module._load;
Module._load = (request, ...rest) => (request === 'electron' ? background : load(request, ...rest));
require('../electron/main.cjs');
