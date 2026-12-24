// Downloads and stores the model files behind each separation mode, shared between modes.
import { createHash } from 'node:crypto'
import { createReadStream, readFileSync } from 'node:fs'
import { copyFile, mkdir, open, readdir, readFile, rename, rm, stat, statfs, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { UserError } from './audio.js'

const ENGINE = join(import.meta.dirname, '../engine')
export const catalogue = JSON.parse(readFileSync(join(ENGINE, 'ensembles.json'), 'utf8'))

const sizeOf = (path) => stat(path).then((s) => s.size, () => 0)

export class ModelStore {
  constructor(root, fetch) {
    this.root = root
    this.fetch = fetch
  }

  // The hash in the folder name is the version: an updated model lands beside the old one.
  dir(id) { return join(this.root, `${id}-${catalogue.models[id].sha256.slice(0, 12)}`) }
  weights(id) { return join(this.dir(id), 'weights.ckpt') }
  async installed(id) { return (await sizeOf(this.weights(id))) === catalogue.models[id].bytes }

  modeModels(mode) { return catalogue.modes[mode]?.models ?? [] }

  /** Per mode: total size, what is still to download, and free disk space. */
  async status() {
    const have = {}
    for (const id of Object.keys(catalogue.models)) have[id] = await this.installed(id)
    const modes = {}
    for (const [mode, { models }] of Object.entries(catalogue.modes)) {
      const bytes = models.reduce((n, id) => n + catalogue.models[id].bytes, 0)
      let missing = 0
      for (const id of models) if (!have[id]) missing += catalogue.models[id].bytes - Math.min(catalogue.models[id].bytes, await sizeOf(this.weights(id) + '.part'))
      modes[mode] = { bytes, missing, ready: models.every((id) => have[id]) }
    }
    return { modes, free: await this.free() }
  }

  async free() {
    await mkdir(this.root, { recursive: true })
    const s = await statfs(this.root)
    return s.bavail * s.bsize
  }

  async download(mode, { signal, onProgress }) {
    const ids = []
    for (const id of this.modeModels(mode)) if (!(await this.installed(id))) ids.push(id)
    const { modes, free } = await this.status()
    if (free < modes[mode].missing + 200e6) {
      throw new UserError(`This needs ${gb(modes[mode].missing)} of disk space and you have ${gb(free)} free.`)
    }
    const total = ids.reduce((n, id) => n + catalogue.models[id].bytes, 0)
    let before = 0
    for (const id of ids) {
      await this.#one(id, signal, (bytes) => onProgress({ received: before + bytes, total }))
      before += catalogue.models[id].bytes
    }
  }

  async #one(id, signal, onBytes) {
    const { url, bytes, sha256 } = catalogue.models[id]
    const part = this.weights(id) + '.part'
    await mkdir(this.dir(id), { recursive: true })
    for (let attempt = 1; ; attempt++) {
      try {
        await this.#fetchInto(part, url, bytes, signal, onBytes)
        if ((await hash(part, signal)) !== sha256) {
          await rm(part, { force: true })
          throw new Error(`${id}: checksum mismatch`)
        }
        await copyFile(join(ENGINE, 'graphs', `${id}.onnx`), join(this.dir(id), 'graph.onnx'))
        await rename(part, this.weights(id))
        return
      } catch (error) {
        if (signal.aborted) throw error
        if (error.code === 'ENOSPC') throw new UserError('Your disk filled up during the download. Free up some space, then try again. It will continue where it stopped.')
        if (attempt === 4) throw Object.assign(new UserError("The download didn't finish. Check your internet connection, then try again. It will continue where it stopped."), { cause: error })
        await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt))
      }
    }
  }

  async #fetchInto(part, url, bytes, signal, onBytes) {
    let have = await sizeOf(part)
    if (have > bytes) { await rm(part); have = 0 }
    if (have === bytes) return onBytes(have)
    const idle = new AbortController()
    let timer
    const alive = () => { clearTimeout(timer); timer = setTimeout(() => idle.abort(new Error('the connection stalled')), 30_000) }
    alive()
    let file
    try {
      const response = await this.fetch(url, {
        headers: have ? { Range: `bytes=${have}-` } : {},
        signal: AbortSignal.any([signal, idle.signal]),
      })
      if (!response.ok) throw new Error(`${url} answered ${response.status}`)
      if (have && response.status !== 206) have = 0 // the server restarted the file
      file = await open(part, have ? 'a' : 'w')
      for await (const chunk of response.body) {
        alive()
        await file.write(chunk)
        have += chunk.length
        onBytes(have)
      }
    } finally {
      clearTimeout(timer)
      await file?.close()
    }
    if (have !== bytes) throw new Error(`${url}: got ${have} of ${bytes} bytes`)
  }

  /** Engine-ready description of a mode, refreshing graphs shipped with a newer sift. */
  async recipe(mode) {
    const { models, blend } = catalogue.modes[mode]
    return {
      blend,
      models: await Promise.all(models.map(async (id) => {
        const graph = join(this.dir(id), 'graph.onnx')
        await writeFile(graph, await readFile(join(ENGINE, 'graphs', `${id}.onnx`)))
        return { id, graph, ...catalogue.models[id].run }
      })),
    }
  }

  /** Remove a mode's files, keeping any that another installed mode shares. */
  async remove(mode) {
    const { modes } = await this.status()
    const shared = new Set(Object.keys(modes).filter((m) => m !== mode && modes[m].ready).flatMap((m) => this.modeModels(m)))
    for (const id of this.modeModels(mode)) if (!shared.has(id)) await rm(this.dir(id), { recursive: true, force: true })
  }

  /** Drop model folders this version no longer uses. */
  async prune() {
    const keep = new Set(Object.keys(catalogue.models).map((id) => this.dir(id)))
    for (const name of await readdir(this.root).catch(() => [])) {
      if (!keep.has(join(this.root, name))) await rm(join(this.root, name), { recursive: true, force: true })
    }
  }
}

export const gb = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(n / 1e6))} MB`)

async function hash(path, signal) {
  const digest = createHash('sha256')
  for await (const chunk of createReadStream(path, { highWaterMark: 1 << 20, signal })) digest.update(chunk)
  return digest.digest('hex')
}
