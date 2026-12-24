import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { promisify } from 'node:util'
import { peaks } from '../engine/pcm.js'
import { segmentCount, separate } from '../engine/separate.js'

const dir = await mkdtemp(join(tmpdir(), 'sift-test-'))
after(() => rm(dir, { recursive: true }))

const graph = join(import.meta.dirname, 'identity.onnx')
const model = { frames: 17, hop: 512, normalized: false, overlap: 2, stems: ['vocals'], cost: 1 }

async function tone(name, frames) {
  const pcm = Float32Array.from({ length: frames * 2 }, (_, i) => Math.sin((i >> 1) * (i % 2 ? 0.11 : 0.05)) * 0.4)
  await writeFile(join(dir, name), pcm)
  return pcm
}
const load = async (path) => { const b = await readFile(path); return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)) }
function snr(want, got) {
  let signal = 0, noise = 0
  for (let i = 0; i < want.length; i++) { signal += want[i] ** 2; noise += (want[i] - got[i]) ** 2 }
  return 10 * Math.log10(signal / noise)
}

for (const normalized of [false, true]) {
  for (const frames of [3000, 8192, 50001]) {
    test(`a model that changes nothing returns the song in place (${frames} frames, normalized ${normalized})`, async () => {
      const want = await tone('in.f32', frames)
      let segments = 0
      await separate({ graph, model: { ...model, normalized }, device: 'cpu', inPath: join(dir, 'in.f32'), outPaths: [join(dir, 'out.f32')], onSegment: () => segments++ })
      const got = await load(join(dir, 'out.f32'))
      assert.equal(got.length, want.length)
      // the DC bin is dropped, as the models do, so this is close and not exact
      assert.ok(snr(want, got) > 30, `${snr(want, got)} dB`)
      assert.equal(segments, segmentCount(model, frames), 'progress would not end at 100%')
    })
  }
}

test('a job blends members, inverts instrumentals and resumes from finished passes', async () => {
  const mix = await tone('mix.f32', 20000)
  await writeFile(join(dir, 'done.vocals.f32'), mix.map((v) => v * 0.5))
  const job = {
    mix: join(dir, 'mix.f32'), dir, device: 'cpu',
    models: [{ ...model, id: 'done', graph: 'missing.onnx' }, { ...model, id: 'fresh', graph, stems: ['music'] }],
    blend: [{ from: 'done.vocals', weight: 0.5 }, { from: 'fresh.music', weight: 0.5, invert: true }],
  }
  const { stdout } = await promisify(execFile)(process.execPath, [join(import.meta.dirname, '../engine/engine.js'), JSON.stringify(job)])
  const messages = stdout.trim().split('\n').map(JSON.parse)
  assert.equal(messages.at(-1).type, 'done')
  const progress = messages.filter((m) => m.stage === 'separate').map((m) => m.progress)
  assert.deepEqual(progress, [...progress].sort((a, b) => a - b))
  assert.equal(progress.at(-1), 1)
  // 0.5 * (mix * 0.5) + 0.5 * (mix - mix)
  assert.ok(snr(mix.map((v) => v * 0.25), await load(join(dir, 'target.f32'))) > 24)
  await assert.rejects(access(join(dir, 'fresh.music.f32')), 'member files should be cleaned up')
})

test('waveform points are the real extremes', async () => {
  const pcm = new Float32Array(600 * 2)
  pcm[2 * 10] = 0.7; pcm[2 * 300 + 1] = -0.9; pcm[2 * 599] = 1.2
  await writeFile(join(dir, 'p.f32'), pcm)
  const { points, loudest, frames } = await peaks(join(dir, 'p.f32'))
  assert.equal(frames, 600)
  assert.deepEqual([...points].map((v) => +v.toFixed(2)), [0, 0.7, -0.9, 0, 0, 1.2])
  assert.equal(+loudest.toFixed(2), 1.2)
})
