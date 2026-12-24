import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import vm from 'node:vm'

const CHUNK = 1 << 15

function mixer() {
  let Mixer
  const scope = { sampleRate: 44100, AudioWorkletProcessor: class { port = { sent: [], postMessage(m) { this.sent.push(m) } } }, registerProcessor: (_, c) => { Mixer = c } }
  vm.runInNewContext(readFileSync(join(import.meta.dirname, '../ui/public/mixer.js'), 'utf8'), scope)
  const m = new Mixer()
  const post = (data) => m.port.onmessage({ data })
  const run = (blocks) => { const all = []; for (let i = 0; i < blocks; i++) { const l = new Float32Array(128), r = new Float32Array(128); m.process([], [[l, r]]); all.push(...l) } return all }
  return { m, post, run }
}
const wave = (index, sign) => Float32Array.from({ length: CHUNK * 2 }, (_, i) => sign * (0.1 + ((index * CHUNK + (i >> 1)) % 997) / 2000))
const loud = (out) => Math.max(...out.map(Math.abs))

test('opposite tracks cancel exactly through seeks and late audio', () => {
  const { m, post, run } = mixer(), chunk = (key, index) => post({ key, index, chunk: wave(index, key === 'a' ? 1 : -1) })
  post({ tracks: ['a', 'b'], total: CHUNK * 4 })
  post({ gains: { a: 1, b: 1 } })
  chunk('a', 0); chunk('b', 0); chunk('a', 1) // b's second chunk is late
  post({ playing: true })
  assert.equal(loud(run(CHUNK / 128 + 20)), 0)
  assert.equal(m.frame, CHUNK, 'every track waits at the gap')
  chunk('b', 1)
  assert.equal(loud(run(20)), 0)
  assert.ok(m.frame > CHUNK)
  post({ seek: 5000 })
  assert.equal(loud(run(40)), 0)
  assert.ok(m.frame > 5000 && m.frame < 5000 + 40 * 128)
})

test('gains, pausing and the end of the song', () => {
  const { m, post, run } = mixer()
  post({ tracks: ['a'], total: 20000 })
  post({ gains: { a: 1 }, key: 'a', index: 0, chunk: wave(0, 1) })
  assert.equal(loud(run(5)), 0, 'silent until played')
  post({ playing: true })
  const out = run(40)
  assert.ok(Math.abs(out.at(-1) - wave(0, 1)[2 * (m.frame - 1)]) < 1e-4, 'full gain plays the samples unchanged')
  post({ gains: { a: 0 } })
  run(60)
  assert.ok(loud(run(2)) < 1e-4)
  post({ playing: false })
  run(5)
  const at = m.frame
  run(5)
  assert.equal(m.frame, at)
  post({ seek: 19900 })
  post({ playing: true })
  run(3)
  assert.ok(m.port.sent.some((p) => p.ended && p.frame === 20000))
  assert.equal(m.playing, false)
})
