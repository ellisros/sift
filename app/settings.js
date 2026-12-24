import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

/** What may be stored, and what happens to anything else found in the file. */
const RULES = {
  scale: [1, (v) => [0.9, 1, 1.1, 1.25].includes(v)],
  outputDevice: ['default', (v) => typeof v === 'string'],
  volume: [1, (v) => v >= 0 && v <= 1],
  processor: ['auto', (v) => ['auto', 'cpu'].includes(v)],
  gpu: [undefined, (v) => v == null || Number.isInteger(v)], // undefined: measure on the next separation
  exportFormat: ['wav', (v) => ['wav', 'flac', 'mp3'].includes(v)],
  exportQuality: [{ wav: 24, flac: 24, mp3: 320 }, (v) => v && [16, 24, 32].includes(v.wav) && [16, 24].includes(v.flac) && [320, 256, 192].includes(v.mp3)],
  exportFolder: [null, (v) => v === null || typeof v === 'string'],
  mode: ['vocals', (v) => typeof v === 'string'],
  recent: [[], (v) => Array.isArray(v) && v.every((p) => typeof p === 'string')],
}

export class Settings {
  constructor(path) {
    this.path = path
    this.values = {}
    this.writing = Promise.resolve()
  }

  async load() {
    const saved = await readFile(this.path, 'utf8').then(JSON.parse).catch(() => ({}))
    for (const [key, [fallback, valid]] of Object.entries(RULES)) this.values[key] = key in saved && valid(saved[key]) ? saved[key] : fallback
  }

  set(changes) {
    for (const [key, value] of Object.entries(changes)) {
      if (!RULES[key]?.[1](value)) throw new Error(`invalid setting ${key}`)
      this.values[key] = value
    }
    const text = JSON.stringify(this.values, null, 2)
    // write beside, then swap in: losing power can't leave half a file
    this.writing = this.writing.catch(() => {}).then(async () => {
      await mkdir(dirname(this.path), { recursive: true })
      await writeFile(this.path + '.tmp', text)
      await rename(this.path + '.tmp', this.path)
    })
    return this.writing
  }
}
