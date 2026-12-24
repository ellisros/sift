const { contextBridge, ipcRenderer, webUtils } = require('electron')

const calls = ['open', 'browse', 'close', 'pcm', 'separate', 'download', 'cancel', 'models', 'remove-models', 'export', 'settings', 'choose-folder', 'show', 'about', 'modes']
const events = ['progress', 'download', 'export']

contextBridge.exposeInMainWorld('sift', {
  call: (name, ...args) => (calls.includes(name) ? ipcRenderer.invoke(name, ...args) : Promise.reject(new Error(name))),
  /** Returns a function that stops listening. */
  on: (name, fn) => {
    if (!events.includes(name)) throw new Error(name)
    const listener = (_, data) => fn(data)
    ipcRenderer.on(name, listener)
    return () => { ipcRenderer.off(name, listener) }
  },
  pathOf: (file) => webUtils.getPathForFile(file),
})
