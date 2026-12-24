import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { access, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { decode, exportStem, resample, UserError } from '../app/audio.js'
import { catalogue, ModelStore } from '../app/models.js'

const dir = await mkdtemp(join(tmpdir(), 'sift-test-'))
after(() => rm(dir, { recursive: true }))
const make = (name, ...args) => { execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', ...args, join(dir, name)]); return join(dir, name) }
const load = async (path) => { const b = await readFile(path); return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)) }

test('every promised format imports', async () => {
  for (const [name, ...codec] of [['a.wav'], ['a.mp3'], ['a.flac'], ['a.m4a'], ['a.aiff'], ['a.ogg', '-c:a', 'libvorbis'], ['a.opus', '-c:a', 'libopus']]) {
    const info = await decode(make(name, 'sine=440:r=48000:d=0.5', '-ac', '2', ...codec), join(dir, 'd.f32'))
    assert.equal(info.rate, 48000, name)
    assert.ok((await stat(join(dir, 'd.f32'))).size >= 0.49 * 48000 * 8, name)
  }
})

test('mono plays at full level on both sides, and depth is reported', async () => {
  const info = await decode(make('mono.flac', 'aevalsrc=0.5*sin(2*PI*441*t):s=44100:d=0.2', '-sample_fmt', 's32'), join(dir, 'm.f32'))
  assert.deepEqual([info.codec, info.bits, info.layout], ['FLAC', 24, 'mono'])
  const pcm = await load(join(dir, 'm.f32'))
  assert.ok(Math.abs(pcm.reduce((a, b) => Math.max(a, b), 0) - 0.5) < 0.001)
  assert.equal(pcm[200], pcm[201])
})

test('a WAV that only gives a channel count is still understood', async () => {
  const frames = 1000, wav = Buffer.alloc(44 + frames * 2) // plain header, no channel layout
  wav.write('RIFF', 0); wav.writeUInt32LE(36 + frames * 2, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(1, 22); wav.writeUInt32LE(44100, 24); wav.writeUInt32LE(88200, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34)
  wav.write('data', 36); wav.writeUInt32LE(frames * 2, 40)
  for (let i = 0; i < frames; i++) wav.writeInt16LE(16384, 44 + i * 2)
  await writeFile(join(dir, 'plain.wav'), wav)
  const info = await decode(join(dir, 'plain.wav'), join(dir, 'plain.f32'))
  assert.deepEqual([info.layout, info.bits], ['mono', 16])
  assert.equal((await load(join(dir, 'plain.f32')))[500], 0.5)
})

test('a file without audio gives a readable error', async () => {
  await writeFile(join(dir, 'notes.mp3'), 'not audio')
  await assert.rejects(decode(join(dir, 'notes.mp3'), join(dir, 'x.f32')), (e) => e instanceof UserError && /notes\.mp3/.test(e.message))
  await assert.rejects(decode(join(dir, 'gone.wav'), join(dir, 'x.f32')), UserError)
})

test('resampling there and back keeps length and timing', async () => {
  await decode(make('r.wav', 'aevalsrc=0.4*sin(2*PI*300*t)+0.2*sin(2*PI*5000*t)|0.3*sin(2*PI*700*t):s=48000:d=1', '-c:a', 'pcm_f32le'), join(dir, 'r.f32'))
  const want = await load(join(dir, 'r.f32')), frames = want.length / 2
  await resample(join(dir, 'r.f32'), 48000, join(dir, 'r44.f32'), 44100)
  await resample(join(dir, 'r44.f32'), 44100, join(dir, 'r48.f32'), 48000, { frames })
  const got = await load(join(dir, 'r48.f32'))
  assert.equal(got.length, want.length)
  let signal = 0, noise = 0
  for (let i = 4000; i < want.length - 4000; i++) { signal += want[i] ** 2; noise += (want[i] - got[i]) ** 2 }
  assert.ok(10 * Math.log10(signal / noise) > 70, `${10 * Math.log10(signal / noise)} dB`)
})

test('exports are lossless, named after the stem and never overwrite', async () => {
  const pcm = Float32Array.from({ length: 2000 }, (_, i) => Math.round(Math.sin(i) * 8e6) / 8388608)
  await writeFile(join(dir, 's.f32'), pcm)
  const job = { path: join(dir, 's.f32'), rate: 44100, song: 'AC/DC: Live?', stem: 'Vocals', folder: dir, gain: 1 }
  const first = await exportStem({ ...job, format: 'wav', quality: 24 }), second = await exportStem({ ...job, format: 'wav', quality: 24 })
  assert.equal(first, join(dir, 'AC_DC_ Live_ - Vocals.wav'))
  assert.equal(second, join(dir, 'AC_DC_ Live_ - Vocals (2).wav'))
  for (const [format, quality] of [['wav', 24], ['flac', 24], ['wav', 32]]) {
    await decode(await exportStem({ ...job, stem: format + quality, format, quality }), join(dir, 'back.f32'))
    assert.deepEqual(await load(join(dir, 'back.f32')), pcm, `${format} ${quality}`)
  }
  assert.equal((await decode(await exportStem({ ...job, format: 'mp3', quality: 320 }), join(dir, 'back.f32'))).codec, 'MP3')
  assert.ok(!(await readdir(dir)).some((n) => n.endsWith('.part')))
})

test('downloads resume, survive drops and reject corrupt files', async () => {
  const body = Buffer.alloc(300_000, 'sift'), requests = []
  let drop = true, corrupt = false
  const server = createServer((req, res) => {
    const from = Number(req.headers.range?.match(/bytes=(\d+)-/)?.[1] ?? 0)
    requests.push(from)
    res.writeHead(from ? 206 : 200)
    if (drop) { drop = false; res.write(body.subarray(0, 100_000), () => setTimeout(() => res.destroy(), 50)) }
    else res.end(corrupt ? Buffer.alloc(body.length - from) : body.subarray(from))
  }).listen(0)
  after(() => server.close())
  await new Promise((r) => server.once('listening', r))
  const real = structuredClone(catalogue)
  const model = (extra) => ({ url: `http://localhost:${server.address().port}/`, sha256: createHash('sha256').update(body).digest('hex'), bytes: body.length, run: {}, ...extra })
  catalogue.models = { ft1: model() }
  catalogue.modes = { one: { models: ['ft1'] }, two: { models: ['ft1'] } }
  try {
    const store = new ModelStore(join(dir, 'models'), fetch), seen = []
    const options = { signal: new AbortController().signal, onProgress: (p) => seen.push(p.received) }
    await store.download('one', options)
    assert.ok(requests.length === 2 && requests[1] > 0, `resumed from ${requests}`)
    assert.equal(seen.at(-1), body.length)
    assert.deepEqual((await store.status()).modes.two, { bytes: body.length, missing: 0, ready: true })
    await store.remove('one')
    assert.ok((await store.status()).modes.two.ready, 'files another mode uses stay')

    catalogue.models = { ft1: model({ sha256: 'f'.repeat(64) }) }
    corrupt = true
    const stop = new AbortController()
    await assert.rejects(store.download('one', { ...options, signal: AbortSignal.any([stop.signal, AbortSignal.timeout(1500)]) }))
    await assert.rejects(access(store.weights('ft1')))
    await store.prune()
    assert.equal((await readdir(join(dir, 'models'))).length, 1, 'old versions are pruned')
  } finally {
    Object.assign(catalogue, real)
  }
})
