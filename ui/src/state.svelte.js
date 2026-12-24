import { call, Cancelled, on } from './api.js'
import { Player } from './player.js'

// One colour per kind of sound, everywhere it appears.
export const COLOURS = {
  original: '#aeb6c1', vocals: '#ff7663', lead: '#ff7663', backing: '#ffb8a0', music: '#2ed3b3', drums: '#f0bf4c', bass: '#a384ff',
  guitar: '#f08b45', piano: '#86cdfa', strings: '#e67ab8', wind: '#93cc62', other: '#8d97a5',
}

const pair = (id, name) => [[id, name], ['other', `No ${name}`]]
export const GROUPS = [
  ['Vocals', [
    { id: 'vocals', name: 'Vocals', stems: [['music', 'Music'], ['vocals', 'Vocals']] },
    { id: 'advanced-vocals', name: 'Advanced Vocals', stems: [['music', 'Music'], ['lead', 'Lead Vocals'], ['backing', 'Backing Vocals']] },
  ]],
  ['Multi-stem', [
    { id: 'main', name: 'Main Split', stems: [['vocals', 'Vocals'], ['bass', 'Bass'], ['drums', 'Drums'], ['other', 'Other']] },
    { id: 'full', name: 'Full Split', stems: [['lead', 'Lead Vocals'], ['backing', 'Backing Vocals'], ['bass', 'Bass'], ['drums', 'Drums'], ['guitar', 'Guitar'], ['piano', 'Piano'], ['strings', 'Strings'], ['wind', 'Wind'], ['other', 'Other']] },
  ]],
  ['Instruments', [
    { id: 'bass', name: 'Bass', stems: pair('bass', 'Bass') },
    { id: 'drums', name: 'Drums', stems: pair('drums', 'Drums') },
    { id: 'guitar', name: 'Guitar', stems: pair('guitar', 'Guitar') },
    { id: 'piano', name: 'Piano', stems: pair('piano', 'Piano') },
    { id: 'strings', name: 'Strings', stems: pair('strings', 'Strings') },
    { id: 'wind', name: 'Wind', stems: pair('wind', 'Wind') },
  ]],
]
export const MODES = GROUPS.flatMap(([, modes]) => modes)

export const player = new Player()

export const app = $state({
  screen: 'empty', // empty | song | working | stems
  opening: null,
  song: null,
  stems: [], // { key, id, name, volume, muted, solo }
  stemsMode: null,
  mode: 'vocals',
  available: {},
  models: { modes: {}, free: 0 },
  settings: { recent: [], scale: 1, exportQuality: {} },
  job: null, // { stage, progress, received, total, started, cancelling, device }
  playing: false,
  comparing: false,
  view: { start: 0, span: 1 }, // visible frames
  panel: null, // 'settings' | 'discard' | { export: [keys] or 'mix' }
  notice: null, // { text, error, folder }
})

/** Waveform points stay out of reactive state: they are large and never change. */
export const waves = new Map()

export async function start() {
  ;[app.settings, app.available, app.models] = await Promise.all([call('settings'), call('modes'), call('models')])
  if (app.available[app.settings.mode]) app.mode = app.settings.mode
}

export function notify(text, extra = {}) {
  app.notice = { text, ...extra }
}
export const fail = (error) => { if (!(error instanceof Cancelled)) notify(error.message, { error: true }) }

on('progress', (p) => { if (app.job && !app.job.cancelling) Object.assign(app.job, { progress: undefined }, p, app.job.stage !== p.stage ? { stageStarted: Date.now(), from: p.progress ?? 0 } : {}) })
on('download', (p) => { if (app.job) Object.assign(app.job, p) })

export async function openFile(path) {
  if (!path || app.job || app.opening) return
  if (app.stems.length && !app.exported && !(await confirmDiscard())) return
  app.opening = path.split(/[\\/]/).pop()
  app.notice = null
  try {
    const { points, ...song } = await call('open', path)
    app.playing = false
    app.comparing = false
    waves.clear()
    waves.set('original', points)
    app.stems = []
    app.song = song
    app.view = { start: 0, span: song.frames }
    await player.load({ rate: song.rate, frames: song.frames, deviceId: app.settings.outputDevice, volume: app.settings.volume })
    applyGains()
    app.screen = 'song'
  } catch (error) {
    fail(error)
  } finally {
    app.opening = null
    app.settings = await call('settings')
  }
}

let answer
const confirmDiscard = () => new Promise((resolve) => { answer = resolve; app.panel = 'discard' })
export function answerDiscard(yes) { app.panel = null; answer(yes) }

export async function browse() {
  openFile(await call('browse').catch(fail))
}

player.onEnd = () => { app.playing = false }
export function togglePlay() {
  if (!app.song) return
  app.playing = !app.playing
  if (app.playing) player.play().catch(() => { app.playing = false; notify("Playback couldn't start. Check the output device in Settings.", { error: true }) })
  else player.pause()
}

/** The balance on the faders: { stem key: gain }. */
export function balance() {
  const solo = app.stems.some((s) => s.solo)
  return Object.fromEntries(app.stems.map((s) => [s.key, (solo ? !s.solo : s.muted) ? 0 : s.volume]))
}
export function applyGains() {
  const original = !app.stems.length || app.comparing, gains = balance()
  if (original) for (const key in gains) gains[key] = 0
  player.setGains({ ...gains, original: original ? 1 : 0 })
}

export async function separate() {
  const mode = app.mode
  const back = app.screen
  app.notice = null
  app.screen = 'working'
  app.job = { stage: 'prepare', started: Date.now() }
  try {
    if (!app.models.modes[mode].ready) {
      Object.assign(app.job, { stage: 'download', received: 0, total: app.models.modes[mode].missing })
      await call('download', mode)
      if (app.job.cancelling) throw new Cancelled()
      app.models = await call('models')
      app.job = { stage: 'prepare', started: Date.now() }
    }
    const stems = await call('separate', mode)
    for (const s of stems) waves.set(`${mode}-${s.id}`, s.points)
    app.stems = stems.map(({ id, name }) => ({ key: `${mode}-${id}`, id, name, volume: 1, muted: false, solo: false }))
    app.stemsMode = mode
    app.exported = false
    app.comparing = false
    player.setTracks(['original', ...app.stems.map((s) => s.key)])
    applyGains()
    app.screen = 'stems'
  } catch (error) {
    app.screen = app.stems.length ? back : 'song'
    fail(error)
  } finally {
    app.job = null
    app.models = await call('models')
    app.settings = await call('settings')
  }
}

export async function cancel() {
  if (!app.job) return
  app.job.cancelling = true
  await call('cancel').catch(fail)
}

export async function changeSettings(changes) {
  try { app.settings = await call('settings', changes) } catch (error) { fail(error) }
}

export const stemList = (stems) => stems.map(([, name]) => name).join(', ').replace(/, ([^,]*)$/, ' and $1')
export const size = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(n / 1e6))} MB`)
export function clock(seconds, tenths = false) {
  const s = Math.max(0, seconds), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60
  const rest = tenths ? (Math.floor(s * 10) / 10 % 60).toFixed(1).padStart(4, '0') : String(Math.floor(s) % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${rest}` : `${m}:${rest}`
}
