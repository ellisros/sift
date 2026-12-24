// Plays every track from one sample clock, so stems cannot drift apart: each output sample is the sum
// of all tracks at the same frame. If any track's audio is late, all of them wait together.
const CHUNK = 1 << 15

class Mixer extends AudioWorkletProcessor {
  constructor() {
    super()
    this.tracks = new Map() // key -> { chunks: Map(index -> interleaved Float32Array), gain, target }
    this.frame = 0
    this.total = 0
    this.playing = false
    this.level = 0 // short fade around play, pause and seek
    this.jump = null
    this.blocks = 0
    this.port.onmessage = ({ data }) => this.receive(data)
  }

  receive(m) {
    if (m.tracks) {
      this.total = m.total
      for (const key of this.tracks.keys()) if (!m.tracks.includes(key)) this.tracks.delete(key)
      for (const key of m.tracks) if (!this.tracks.has(key)) this.tracks.set(key, { chunks: new Map(), gain: 0, target: 0 })
    }
    if (m.gains) for (const [key, gain] of Object.entries(m.gains)) if (this.tracks.has(key)) this.tracks.get(key).target = gain
    if (m.chunk) this.tracks.get(m.key)?.chunks.set(m.index, m.chunk)
    if (m.drop) for (const t of this.tracks.values()) for (const i of t.chunks.keys()) if (i < m.drop[0] || i > m.drop[1]) t.chunks.delete(i)
    if (m.seek !== undefined) { if (this.playing && this.level > 0) this.jump = m.seek; else { this.frame = m.seek; this.jump = null } }
    if (m.playing !== undefined) this.playing = m.playing
  }

  process(_, [[left, right]]) {
    const step = 1 / (0.006 * sampleRate), glide = 1 - Math.exp(-1 / (0.008 * sampleRate))
    for (let i = 0; i < left.length; i++) {
      const fadeOut = !this.playing || this.jump !== null
      if (fadeOut && this.level <= 0) {
        if (this.jump !== null) { this.frame = this.jump; this.jump = null }
        if (!this.playing) break
      }
      if (this.frame >= this.total) {
        this.playing = false
        this.level = 0
        this.port.postMessage({ frame: this.total, ended: true })
        break
      }
      const index = Math.floor(this.frame / CHUNK), at = (this.frame % CHUNK) * 2
      let l = 0, r = 0, late = false
      for (const t of this.tracks.values()) {
        const chunk = t.chunks.get(index)
        if (!chunk) { late = true; break }
        const gain = t.gain + (t.target - t.gain) * glide
        t.gain = gain
        l += chunk[at] * gain
        r += chunk[at + 1] * gain
      }
      if (late) { this.level = 0; if (this.jump !== null) { this.frame = this.jump; this.jump = null } break }
      this.level = Math.min(1, Math.max(0, this.level + (fadeOut ? -step : step)))
      left[i] = l * this.level
      right[i] = r * this.level
      this.frame++
    }
    if (++this.blocks % 6 === 0) this.port.postMessage({ frame: this.jump ?? this.frame })
    return true
  }
}
registerProcessor('mixer', Mixer)
