const { contextBridge, ipcRenderer } = require('electron');
const channels = new Set(['bootstrap', 'status', 'models-list', 'chat-data-open', 'studio-check', 'chat-create', 'chat-get', 'chat-list', 'chat-update', 'chat-delete', 'chat-send', 'chat-stop', 'settings-save', 'clipboard-read', 'file-pick', 'attachment-discard', 'blender-pick', 'auth-login', 'assets-list', 'asset-open', 'asset-model', 'link-open', 'builder-open', 'design-open']);
channels.add('gfx-file');
channels.add('designer');
channels.add('opencode-login');
channels.add('opencode-models');
channels.add('asset-image');
channels.add('window-control');
channels.add('logs-open');
channels.add('short-video-open');
channels.add('provider-key-save');
channels.add('claude-connect');
contextBridge.exposeInMainWorld('studioCodex', {
  customFrame: process.platform === 'win32',
  invoke: (channel, payload) => { if (!channels.has(channel)) return Promise.reject(new Error('Unknown action')); return ipcRenderer.invoke(channel, payload); },
  onEvent: callback => { const listener = (_event, value) => callback(value); ipcRenderer.on('workspace-event', listener); return () => ipcRenderer.removeListener('workspace-event', listener); }
});
