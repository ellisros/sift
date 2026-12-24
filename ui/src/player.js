import { call } from './api.js'

const CHUNK = 1 << 15 // frames; mixer.js uses the same
const AHEAD = 8

export class Player {
  frame = 0
  playing = false
  onEnd = () => {}

  #keys = []
  #sent = new Set()
  #heard = 0 // when `frame` was reported

  /** Start a new song. deviceId is an output device id or 'default'. */
  async load({ rate, frames, deviceId, volume }) {
    await this.close()
    this.rate = rate
    this.total = frames
    this.frame = 0
    const context = (this.context = new AudioContext({ sampleRate: rate }))
    if (deviceId !== 'default') await this.setDevice(deviceId)
    await context.audioWorklet.addModule('/mixer.js')
    this.node = new AudioWorkletNode(context, 'mixer', { numberOfInputs: 0, outputChannelCount: [2] })
    this.master = new GainNode(context, { gain: volume })
    this.node.connect(this.master).connect(context.destination)
    this.node.port.onmessage = ({ data }) => {
      this.frame = data.frame
      this.#heard = performance.now()
      if (data.ended) { this.playing = false; this.onEnd() }
      this.#feed()
    }
    this.setTracks(['original'])
  }

  async close() {
    this.playing = false
    this.#keys = []
    this.#sent.clear()
    const context = this.context
    this.context = this.node = undefined
    await context?.close()
  }

  setTracks(keys) {
    this.#sent = new Set([...this.#sent].filter((id) => keys.includes(id.slice(0, id.lastIndexOf(':')))))
    this.#keys = keys
    this.node?.port.postMessage({ tracks: keys, total: this.total })
    this.#feed()
  }

  setGains(gains) { this.node?.port.postMessage({ gains: { ...gains } }) }
  setVolume(v) { this.master?.gain.setTargetAtTime(v, this.context.currentTime, 0.01) }
  async setDevice(id) {
    // an unplugged device falls back to the system default
    await this.context?.setSinkId(id === 'default' ? '' : id).catch(() => this.context.setSinkId(''))
  }

  async play() {
    if (this.frame >= this.total) this.seek(0)
    this.playing = true
    this.#heard = performance.now()
    await this.context.resume()
    this.node?.port.postMessage({ playing: true })
  }

  pause() {
    this.playing = false
    this.node?.port.postMessage({ playing: false })
  }

  seek(frame) {
    this.frame = Math.max(0, Math.min(this.total, Math.round(frame)))
    this.#heard = performance.now()
    this.node?.port.postMessage({ seek: this.frame })
    this.#feed()
  }

  /** Where the listener is right now, between the mixer's reports. */
  get position() {
    const since = this.playing ? Math.min(0.1, (performance.now() - this.#heard) / 1000) : 0
    return Math.min(this.total, this.frame + since * this.rate)
  }

  #feed() {
    const node = this.node
    if (!node) return
    const from = Math.floor(this.frame / CHUNK), to = Math.min(from + AHEAD, Math.floor((this.total - 1) / CHUNK))
    let dropped = false
    for (const id of this.#sent) {
      const index = Number(id.slice(id.lastIndexOf(':') + 1))
      if (index < from - 1 || index > from + AHEAD) { this.#sent.delete(id); dropped = true }
    }
    if (dropped) node.port.postMessage({ drop: [from - 1, from + AHEAD] })
    for (let index = from; index <= to; index++) {
      for (const key of this.#keys) {
        const id = `${key}:${index}`
        if (this.#sent.has(id)) continue
        this.#sent.add(id)
        call('pcm', key, index * CHUNK, CHUNK).then((buffer) => {
          if (node === this.node && this.#sent.has(id)) node.port.postMessage({ key, index, chunk: new Float32Array(buffer) }, [buffer])
        }, () => this.#sent.delete(id))
      }
    }
  }
}
