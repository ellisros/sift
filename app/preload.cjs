const { contextBridge, ipcRenderer, webUtils } = require('electron')

const calls = ['open', 'browse', 'close', 'pcm', 'separate', 'download', 'cancel', 'models', 'remove-models', 'export', 'settings', 'choose-folder', 'show', 'about', 'modes']
const events = ['progress', 'download', 'export']

contextBridge.exposeInMainWorld('sift', {
  call: (name, ...args) => (calls.includes(name) ? ipcRenderer.invoke(name, ...args) : Promise.reject(new Error(name))),
  on: (name, fn) => { if (events.includes(name)) ipcRenderer.on(name, (_, data) => fn(data)) },
  pathOf: (file) => webUtils.getPathForFile(file),
})
