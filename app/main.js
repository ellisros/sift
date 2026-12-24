import { app, BrowserWindow, dialog, ipcMain, Menu, net, protocol, session, shell } from 'electron'
import { appendFileSync, mkdirSync, renameSync, statSync } from 'node:fs'
import { mkdir, mkdtemp, open, readFile, rm, statfs } from 'node:fs/promises'
import { basename, join, normalize, parse, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { decode, exportStem, FORMATS, UserError } from './audio.js'
import { separate } from './jobs.js'
import { catalogue, gb, ModelStore } from './models.js'
import { Settings } from './settings.js'
import { combine, FRAME, peaks } from '../engine/pcm.js'

const ROOT = join(import.meta.dirname, '..')
const UI = join(ROOT, 'dist')
export const EXTENSIONS = ['wav', 'flac', 'mp3', 'm4a', 'aac', 'ogg', 'opus', 'aif', 'aiff', 'wma', 'mp4', 'webm']

if (process.env.SIFT_DATA) app.setPath('userData', process.env.SIFT_DATA)
if (!app.requestSingleInstanceLock()) app.exit()

const DATA = app.getPath('userData')
const SESSIONS = join(DATA, 'sessions')
const LOG = join(DATA, 'logs', 'sift.log')
mkdirSync(join(DATA, 'logs'), { recursive: true })

function log(text) {
  try {
    if (statSync(LOG, { throwIfNoEntry: false })?.size > 2e6) renameSync(LOG, LOG + '.old')
    appendFileSync(LOG, `${new Date().toISOString()} ${text}\n`)
  } catch {} // a full disk must not take the app down with it
}
process.on('uncaughtException', (e) => log(`uncaught: ${e.stack}`))
process.on('unhandledRejection', (e) => log(`unhandled: ${e?.stack ?? e}`))

protocol.registerSchemesAsPrivileged([{ scheme: 'sift', privileges: { standard: true, secure: true, supportFetchAPI: true } }])

const settings = new Settings(join(DATA, 'settings.json'))
const models = new ModelStore(join(DATA, 'models'), (url, options) => net.fetch(url, options))
let win
let project = null
let task = null // the one running separation, download or export: { kind, controller, finished }

const emit = (channel, data) => { if (win && !win.isDestroyed()) win.webContents.send(channel, data) }

// ---------------------------------------------------------------- requests from the interface

/** Errors reach the interface as sentences; the detail goes to the log. */
function handle(channel, fn) {
  ipcMain.handle(channel, async (event, ...args) => {
    if (event.senderFrame?.origin !== 'sift://app') throw new Error('unexpected sender')
    try {
      return { ok: await fn(...args) }
    } catch (error) {
      if (error?.name === 'AbortError') return { cancelled: true }
      log(`${channel}: ${error?.stack ?? error}${error?.cause ? `\ncaused by ${error.cause.stack}` : ''}`)
      return { error: error instanceof UserError ? error.message : 'Something went wrong. The log in Settings has the details.' }
    }
  })
}

/** One heavy job at a time. */
async function exclusive(kind, fn) {
  if (task) throw new UserError('sift. is still busy with the last job.')
  const controller = new AbortController()
  let finish
  task = { kind, controller, finished: new Promise((r) => { finish = r }) }
  try {
    return await fn(controller.signal)
  } catch (error) {
    if (controller.signal.aborted) throw controller.signal.reason
    throw error
  } finally {
    task = null
    finish()
  }
}

async function stopTask() {
  task?.controller.abort()
  await task?.finished
}

const publicStem = ({ id, name, points, loudest }) => ({ id, name, points, loudest })

handle('open', async (path) => {
  if (typeof path !== 'string') throw new Error('no path')
  return exclusive('open', async () => {
    const dir = await mkdtemp(join(SESSIONS, 's-'))
    try {
      const original = join(dir, 'original.f32')
      const info = await decode(path, original)
      const wave = await peaks(original)
      if (!wave.frames) throw new UserError(`${basename(path)} is empty.`)
      const old = project
      project = { dir, original, frames: wave.frames, name: parse(path).name, stems: {}, ...info }
      if (old) await rm(old.dir, { recursive: true, force: true })
      await settings.set({ recent: [path, ...settings.values.recent.filter((p) => p !== path)].slice(0, 6) })
      return { ...info, name: project.name, file: basename(path), frames: wave.frames, points: wave.points, loudest: wave.loudest }
    } catch (error) {
      await rm(dir, { recursive: true, force: true })
      if (error instanceof UserError) await settings.set({ recent: settings.values.recent.filter((p) => p !== path) })
      throw error
    }
  })
})

handle('browse', async () => {
  const { filePaths } = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'Audio', extensions: EXTENSIONS }, { name: 'All files', extensions: ['*'] }] })
  return filePaths[0] ?? null
})

handle('close', async () => {
  await stopTask()
  if (project) await rm(project.dir, { recursive: true, force: true })
  project = null
})

/** Raw samples for the player. stem: 'original' or '<mode>-<id>'. */
handle('pcm', async (stem, start, count) => {
  const path = stem === 'original' ? project?.original : project?.stems[stem]?.path
  if (!path || !Number.isInteger(start) || start < 0 || !(count > 0 && count <= 1 << 18)) throw new Error('bad pcm request')
  const file = await open(path)
  try {
    const bytes = new Uint8Array(count * FRAME) // past the end stays silent
    await file.read(bytes, 0, bytes.length, start * FRAME)
    return bytes.buffer
  } finally {
    await file.close()
  }
})

handle('separate', (mode) => exclusive('separate', async (signal) => {
  if (!project || !catalogue.modes[mode]) throw new Error(`cannot separate ${mode}`)
  if (!(await models.status()).modes[mode].ready) throw new UserError('Some files for this split are missing. Download them first.')
  const { bavail, bsize } = await statfs(project.dir)
  const need = project.frames * FRAME * (catalogue.modes[mode].stems.length + 7)
  if (bavail * bsize < need) throw new UserError(`This song needs ${gb(need)} of temporary disk space and you have ${gb(bavail * bsize)} free.`)
  const started = Date.now()
  log(`separate ${mode}: ${project.frames} frames at ${project.rate} Hz`)
  const stems = await separate({ project, mode, models, settings, signal, log, onProgress: (p) => emit('progress', p) })
  for (const stem of stems) project.stems[`${mode}-${stem.id}`] = stem
  project.unsaved = true
  log(`separate ${mode}: finished in ${Math.round((Date.now() - started) / 1000)} s`)
  return stems.map(publicStem)
}))

handle('download', (mode) => exclusive('download', async (signal) => {
  const wanted = mode === 'all' ? Object.keys(catalogue.modes) : [mode]
  let last = 0
  for (const m of wanted) {
    await models.download(m, { signal, onProgress: (p) => {
      if (Date.now() - last < 100 && p.received < p.total) return
      last = Date.now()
      emit('download', { mode: m, ...p })
    } })
  }
}))

handle('cancel', stopTask)
handle('models', () => models.status())
handle('remove-models', (mode) => exclusive('remove', () => models.remove(mode)))

handle('export', ({ stems, mix, format, quality, folder }) => exclusive('export', async (signal) => {
  const chosen = stems.map((key) => project?.stems[key])
  if (!chosen.length || chosen.includes(undefined) || !FORMATS[format]?.qualities[quality]) throw new Error('bad export request')
  if (!folder) throw new UserError('Choose a folder to save in first.')
  await mkdir(folder, { recursive: true }).catch(() => { throw new UserError("That folder can't be reached. Pick another one.") })
  const lossy = !(format === 'wav' && quality == 32) // float files can hold peaks over full scale
  const files = []
  if (mix) {
    const gains = stems.map((key) => mix[key])
    if (!gains.every((g) => g >= 0 && g <= 1)) throw new Error('bad mix')
    const path = join(project.dir, 'mix.f32')
    try {
      await combine(chosen.map((s) => s.path), path, (inputs, out) => {
        for (const [n, x] of inputs.entries()) for (let i = 0; i < out.length; i++) out[i] += gains[n] * x[i]
      })
      const gain = Math.min(1, 0.999 / (await peaks(path)).loudest)
      files.push(await exportStem({ path, rate: project.rate, song: project.name, stem: 'Mix', folder, format, quality, gain, signal }))
      return { files, folder, lowered: gain < 1 && lossy }
    } finally {
      await rm(path, { force: true })
    }
  }
  // One shared gain, only when a stem would clip: levels between stems never change.
  const gain = Math.min(1, 0.999 / Math.max(...Object.values(project.stems).map((s) => s.loudest)))
  for (const [i, stem] of chosen.entries()) {
    emit('export', { index: i, count: chosen.length })
    files.push(await exportStem({ path: stem.path, rate: project.rate, song: project.name, stem: stem.name, folder, format, quality, gain, signal }))
  }
  project.unsaved = false
  return { files, folder, lowered: gain < 1 && lossy }
}))

handle('settings', async (changes) => {
  if (changes) {
    if ('gpu' in changes || 'recent' in changes && changes.recent.length) throw new Error('not settable')
    // choosing automatic again measures again, for a new card or driver
    await settings.set(changes.processor === 'auto' ? { ...changes, gpu: undefined } : changes)
    if ('scale' in changes) win.webContents.setZoomFactor(changes.scale)
  }
  const { gpu, ...rest } = settings.values
  return { ...rest, exportFolder: rest.exportFolder ?? join(app.getPath('music'), 'sift'), gpu: gpu === undefined ? 'unchecked' : gpu === null ? 'none' : 'found' }
})
handle('choose-folder', async () => {
  const { filePaths } = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'] })
  return filePaths[0] ?? null
})
handle('show', async (what) => {
  if (what === 'log') return shell.showItemInFolder(LOG)
  if (what === 'export') return shell.openPath((settings.values.exportFolder ?? join(app.getPath('music'), 'sift')))
  throw new Error('unknown location')
})
handle('about', async () => ({ version: app.getVersion(), notices: await readFile(join(ROOT, 'THIRD-PARTY.txt'), 'utf8') }))
handle('modes', async () => Object.fromEntries(Object.entries(catalogue.modes).map(([k, m]) => [k, { stems: m.stems.map(({ id, name }) => ({ id, name })) }])))

// ---------------------------------------------------------------- window

function serveInterface() {
  protocol.handle('sift', (request) => {
    const path = normalize(join(UI, decodeURIComponent(new URL(request.url).pathname)))
    if (!path.startsWith(UI + sep)) return new Response(null, { status: 404 })
    return net.fetch(pathToFileURL(path).href)
  })
  session.defaultSession.setPermissionRequestHandler((_, permission, allow) => allow(permission === 'speaker-selection'))
}

async function createWindow() {
  win = new BrowserWindow({
    width: 1180, height: 740, minWidth: 860, minHeight: 560, show: false,
    backgroundColor: '#17191c', title: 'sift.',
    titleBarStyle: 'hidden',
    ...(process.platform !== 'darwin' && { titleBarOverlay: { color: '#17191c', symbolColor: '#a4abb5', height: 43 } }),
    webPreferences: { preload: join(import.meta.dirname, 'preload.cjs'), sandbox: true, contextIsolation: true, backgroundThrottling: false },
  })
  win.once('ready-to-show', () => { win.webContents.setZoomFactor(settings.values.scale); win.show() })
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  win.webContents.on('render-process-gone', (_, { reason }) => { log(`interface stopped: ${reason}`); stopTask(); win.reload() })
  let closing = false
  win.on('close', (event) => {
    if (closing) return
    const question = task?.kind === 'separate' ? ['Stop separating and quit?', 'The stems are not finished yet.', 'Stop and quit']
      : project?.unsaved ? ['Quit without exporting?', 'The stems from this song will be deleted.', 'Quit'] : null
    event.preventDefault()
    if (question && dialog.showMessageBoxSync(win, { type: 'question', message: question[0], detail: question[1], buttons: [question[2], 'Cancel'], defaultId: 1, cancelId: 1, noLink: true }) === 1) return
    closing = true
    stopTask().finally(() => win.destroy())
  })
  await win.loadURL('sift://app/index.html')
}

app.on('second-instance', () => { if (win.isMinimized()) win.restore(); win.focus() })
app.on('window-all-closed', () => app.quit())
let cleaned = false
app.on('will-quit', (event) => {
  if (cleaned) return
  event.preventDefault()
  cleaned = true
  rm(SESSIONS, { recursive: true, force: true }).catch((e) => log(`cleanup: ${e.message}`)).finally(() => app.quit())
})

// not a top-level await: Electron only becomes ready once this file has finished loading
app.whenReady().then(async () => {
  log(`sift ${app.getVersion()} on ${process.platform} ${process.arch}`)
  await settings.load()
  await rm(SESSIONS, { recursive: true, force: true }).catch((e) => log(`cleanup: ${e.message}`)) // left by a crash
  await mkdir(SESSIONS, { recursive: true })
  await models.prune()
  Menu.setApplicationMenu(null)
  serveInterface()
  await createWindow()
})
