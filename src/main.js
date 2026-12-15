import { app, BrowserWindow, ipcMain, dialog, shell, Menu, safeStorage } from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';
import { designIndex } from './design-system.js';

// A GUI process can outlive the terminal that started it.
for (const output of [process.stdout,process.stderr]) {
  output?.on('error',error=>{
    if(error.code!=='EPIPE'&&error.code!=='ERR_STREAM_DESTROYED')throw error;
  });
}
const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const smoke = process.argv.includes('--smoke-test');
const launchCheck = process.argv.includes('--launch-check');
// Keep the existing data location while giving Windows the real product identity.
const userData = process.platform === 'win32' ? path.join(app.getPath('appData'), 'gpt-studio') : app.getPath('userData');
app.setName('GPT Studio');
app.setPath('userData', userData);
const appId='dev.gptstudio.desktop';
if (process.platform === 'win32') app.setAppUserModelId(appId);
if (smoke) console.log('smoke: main loaded');
if (smoke || launchCheck) app.setPath('userData', process.env.GPT_STUDIO_SMOKE_DATA || path.join(app.isPackaged ? app.getPath('temp') : ROOT, '.data', launchCheck ? 'launch-check' : 'smoke'));
process.env.STUDIO_CODEX_DATA = app.getPath('userData');
if (app.isPackaged) process.env.STUDIO_CODEX_BUNDLED_CLI = path.join(process.resourcesPath, 'codex', 'bin', process.platform === 'win32' ? 'codex.exe' : 'codex');
const { Workspace } = await import('./workspace.js');
if (smoke) console.log('smoke: modules loaded');
const { findCodex, contained } = await import('./runtime.js');
const { killTree } = await import('./process.js');
const { attachmentPreview, readClipboard } = await import('./clipboard.js');
const { savedVideoFile } = await import('./saved-video.js');
const { connectClaude } = await import('./claude-connection.js');
let window, workspace, authChild, claudeConnect;
let pendingFocus = false;
function showWindow() {
  if (!window || window.isDestroyed()) { pendingFocus = true; return; }
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
  pendingFocus = false;
}
function startupFailed(error) {
  console.error(error);
  const language = workspace?.settings.language || app.getLocale().split('-')[0];
  const heading = language === 'ru' ? 'Не удалось открыть приложение.' : 'Could not open the application.';
  if (!smoke) dialog.showErrorBox('GPT Studio', `${heading}\n\n${error.message || error}`);
  app.exit(1);
}
const indexUrl = pathToFileURL(path.join(ROOT, 'web', 'index.html')).href;
const notify = event => { if (window && !window.isDestroyed()) window.webContents.send('workspace-event', event); };
function handle(channel, callback) {
  ipcMain.handle(channel, async (event, payload) => {
    if (event.sender !== window?.webContents || event.senderFrame?.url !== indexUrl) throw new Error('Untrusted IPC sender');
    try { return { ok: true, value: await callback(payload || {}) }; }
    catch (e) { return { ok: false, error: e.message, messageKey: e.messageKey, messageArgs: e.messageArgs, diagnostic: e.diagnostic }; }
  });
}
const {designerAction}=await import('./thumb-desktop.js');
function installHandlers() {
  handle('gfx-file',async payload=>{
    const {gfxFile}=await import('./thumb-chat.js');
    const {image,file}=await gfxFile(workspace,payload);
    if(image)return image;
    shell.showItemInFolder(file);
    return true;
  });
  handle('designer',payload=>designerAction(window,workspace,payload));
  handle('window-control', ({ action }) => {
    if (process.platform !== 'win32') throw new Error('Native title bar');
    switch (action) {
      case 'state': return window.isMaximized();
      case 'minimize': window.minimize(); break;
      case 'toggle': window.isMaximized() ? window.unmaximize() : window.maximize(); break;
      case 'close': window.close(); break;
      default: throw new Error('Invalid window action');
    }
  });
  handle('bootstrap', async () => {
    const status = await workspace.status();
    await workspace.useOnlyConnectedEngine(status);
    return { version: app.getVersion(), chats: workspace.listChats(), settings: workspace.settings, styles: designIndex(), status };
  });
  handle('status', () => workspace.status());
  handle('opencode-models',({refresh})=>workspace.openCodeModels(!!refresh));
  handle('models-list', ({ refresh }) => workspace.getModels(!!refresh));
  handle('logs-open', async () => {
    const dir = path.join(workspace.data, 'logs');
    await fs.mkdir(dir, {recursive:true});
    const error = await shell.openPath(dir);
    if (error) throw new Error(error);
  });
  handle('chat-data-open', async () => { const error = await shell.openPath(path.join(workspace.data, 'chats')); if (error) throw new Error(error); });
  handle('studio-check', () => workspace.checkStudio());
  handle('chat-list', () => workspace.listChats());
  handle('chat-get', ({ id }) => workspace.chatForDisplay(id));
  handle('chat-create', () => workspace.createChat());
  handle('chat-update', ({ id, values }) => workspace.updateChat(id, values));
  handle('chat-delete', ({ id }) => workspace.deleteChat(id));
  handle('chat-send', ({ id, text, attachments }) => workspace.send(id, text, attachments));
  handle('chat-stop', ({ id }) => workspace.stop(id));
  handle('settings-save', values => workspace.saveSettings(values));
  handle('provider-key-save', async ({ provider, key }) => {
    const providers = await workspace.saveProviderKey(provider, key);
    return { providers, settings: workspace.settings };
  });
  handle('claude-connect', async () => {
    if (!workspace.activeProviders.has('claude')) throw new Error('PROVIDER_DISABLED');
    if (claudeConnect) return { started: false };
    const controller = new AbortController();
    claudeConnect = controller;
    const progress = phase => notify({ type: 'claude.connection', phase });
    const cwd = path.join(workspace.data, 'runtime');
    progress('checking');
    void (async () => {
      try {
        await connectClaude({ cwd, signal: controller.signal, progress, resolve: workspace.resolveClaude });
        const status = await workspace.status();
        await workspace.saveSettings({ claudeAuthMethod: 'cli' });
        await workspace.useOnlyConnectedEngine(status);
        notify({ type: 'claude.connection', phase: 'connected', status, settings: workspace.settings });
      } catch (error) {
        if (!controller.signal.aborted) {
          const status = await workspace.status().catch(() => undefined);
          notify({ type: 'claude.connection', phase: 'failed', error: error.message, status });
        }
      } finally { claudeConnect = null; }
    })();
    return { started: true };
  });
  function attachmentCapacity(capacity) { if (!Number.isInteger(capacity) || capacity < 0 || capacity > 5) throw new Error('ATTACHMENT_COUNT'); return capacity; }
  handle('clipboard-read', ({ capacity = 5 }) => readClipboard(workspace, attachmentCapacity(capacity)));
  handle('attachment-discard', ({ id }) => workspace.discardAttachment(id));
  handle('file-pick', async ({ capacity = 5 }) => {
    attachmentCapacity(capacity);
    const result = await dialog.showOpenDialog(window, { properties: ['openFile', 'multiSelections'], filters: [{ name: workspace.settings.language === 'en' ? 'All files' : 'Все файлы', extensions: ['*'] }, { name: workspace.settings.language === 'en' ? 'Images' : 'Изображения', extensions: ['png', 'jpg', 'jpeg', 'webp'] }] });
    if (result.canceled) return [];
    if (result.filePaths.length > capacity) throw new Error('ATTACHMENT_COUNT');
    return workspace.attachMany(result.filePaths);
  });
  handle('blender-pick', async () => {
    const name = workspace.settings.language === 'en' ? 'Blender executable' : 'Приложение Blender';
    const result = await dialog.showOpenDialog(window, { properties: ['openFile'], filters: [{ name, extensions: process.platform === 'win32' ? ['exe'] : ['*'] }] });
    return result.canceled ? null : result.filePaths[0];
  });
  handle('assets-list', () => workspace.listAssets());
  handle('asset-model', ({ id }) => workspace.assetModel(id));
  handle('asset-image', ({ id }) => workspace.assetImage(id));
  handle('short-video-open', async ({ chatId, jobId, folder }) => {
    const chat = workspace.store.get(chatId);
    const work = contained(path.join(workspace.data, 'workspaces'), chat.id);
    const video = await savedVideoFile(work, jobId);
    if (folder === true) return shell.showItemInFolder(video);
    const error = await shell.openPath(video);
    if (error) throw new Error(error);
  });
  handle('design-open', async () => { const error = await shell.openPath(workspace.designFile); if (error) throw new Error(error); });
  handle('asset-open', async ({ id }) => { const asset = (await workspace.listAssets()).find(a => a.id === id); if (!asset) throw new Error('Asset not found'); const error = await shell.openPath(asset.folder); if (error) throw new Error(error); });
  handle('builder-open', async () => { const error = await shell.openPath(workspace.builderFile); if (error) throw new Error(error); });
  handle('link-open', async ({ target }) => {
    const urls = { opencode:'https://opencode.ai/docs/', codex: 'https://developers.openai.com/codex/cli/', blender: 'https://www.blender.org/download/', studio: 'https://create.roblox.com/docs/studio/setup', claude: 'https://code.claude.com/docs/en/setup', openrouter: 'https://openrouter.ai/models' };
    if (!urls[target]) throw new Error('Unknown link'); await shell.openExternal(urls[target]);
  });
  handle('opencode-login',async()=>{
    const {findOpenCode}=await import('./opencode-session.js');
    const {capture}=await import('./process.js');
    const {withoutProviderKeys}=await import('./providers.js');
    const cli=await findOpenCode();
    if(!cli||process.platform!=='win32')throw Error('OPENCODE_NOT_INSTALLED');
    const ps=path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
    const cmd='$ErrorActionPreference="Stop"; $p=Start-Process -FilePath $env:STUDIO_OC_PATH -ArgumentList @("auth","login") -WindowStyle Normal -Wait -PassThru; exit $p.ExitCode';
    const r=await capture(ps,['-NoProfile','-NonInteractive','-Command',cmd],{cwd:workspace.data,env:{...withoutProviderKeys(process.env),STUDIO_OC_PATH:cli.file},timeout:600000});
    if(r.code!==0)throw Error('OPENCODE_LOGIN_FAILED');
    return true;
  });
  handle('auth-login', async () => {
    if (authChild) throw new Error('Вход уже выполняется');
    const cli = await findCodex(); if (!cli) throw new Error('Сначала установите Codex CLI');
    authChild = spawn(cli.file, [...cli.prefix, 'login'], { windowsHide: true, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'] });
    const event = data => notify({ type: 'auth.output', text: data.toString().slice(-4000) });
    authChild.stdout.on('data', event); authChild.stderr.on('data', event);
    authChild.on('error', e => { authChild = null; notify({ type: 'auth.finished', error: e.message }); });
    authChild.on('close', code => { authChild = null; notify({ type: 'auth.finished', code }); });
    return { started: true };
  });
}
if (!smoke && !app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', showWindow);
  app.on('activate', showWindow);
  app.whenReady().then(async () => {
  if (smoke) console.log('smoke: electron ready');
  workspace = new Workspace({ emit: notify, root: ROOT, secureStorage: safeStorage, previewImage: attachmentPreview, assets: path.join(app.isPackaged ? ROOT.replace(/app\.asar$/, 'app.asar.unpacked') : ROOT, 'src', 'assets-mcp.js') });
  await workspace.init();
  if (smoke) console.log('smoke: workspace ready');
  window = new BrowserWindow({ frame: process.platform !== 'win32', width: 1280, height: 860, minWidth: 800, minHeight: 600, show: !smoke, title: 'GPT Studio', icon: path.join(ROOT, 'assets', process.platform === 'win32' ? 'gpt-studio.ico' : 'gpt-studio.png'), backgroundColor: '#101010', autoHideMenuBar: true, webPreferences: { preload: path.join(ROOT, 'src', 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: !smoke } });
  if(process.platform==='win32'){
    // The Windows shell needs an actual file on disk to load a taskbar icon.
    const appIconPath=path.join(app.isPackaged?path.join(process.resourcesPath,'app.asar.unpacked'):ROOT,'assets','gpt-studio.ico');
    window.setIcon(appIconPath);
    window.setAppDetails({
      appId,appIconPath,appIconIndex:0,relaunchDisplayName:app.getName(),
      relaunchCommand:app.isPackaged?`"${process.execPath}"`:`"${process.execPath}" "${ROOT}"`
    });
  }
  Menu.setApplicationMenu(null);
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event, url) => { if (url !== indexUrl) event.preventDefault(); });
  window.webContents.on('console-message', (_event, ...args) => { if (smoke) console.log('renderer:', ...args); });
  for (const name of ['maximize','unmaximize','restore']) {
    window.on(name, () => notify({ type:'window.state', maximized:window.isMaximized() }));
  }
  installHandlers();
  await window.loadFile(path.join(ROOT, 'web', 'index.html'));
  if (!smoke || pendingFocus) showWindow();
  if (launchCheck) {
    const renderer = await window.webContents.executeJavaScript('window.appReady');
    const result = { appName: app.getName(), visible: window.isVisible(), minimized: window.isMinimized(), title: window.getTitle(), rendererReady: renderer?.ready === true, nativeWindow: !window.getNativeWindowHandle().every(byte => byte === 0) };
    await fs.writeFile(path.join(app.getPath('userData'), 'launch-check.json'), JSON.stringify(result, null, 2));
    if (!result.visible || result.minimized || !result.rendererReady || !result.nativeWindow) throw new Error('Main application window is not visible and ready');
    app.quit();
    return;
  }
  if (smoke) {
    try {
      const { runSmoke } = await import('./smoke.js');
      const title = window.getTitle(); // The Windows caption test closes its own window.
      const result = await runSmoke(window, workspace, process.env.GPT_STUDIO_SMOKE_OUTPUT || path.join(process.cwd(), 'artifacts'));
      console.log(JSON.stringify({ smoke: 'passed', result, title }));
    } catch (e) { console.error(e); app.exit(1); return; }
    app.quit();
  }
  app.on('before-quit', () => { workspace.close(); if (authChild) killTree(authChild); claudeConnect?.abort(); });
  app.on('window-all-closed', () => app.quit());
  }).catch(startupFailed);
}

