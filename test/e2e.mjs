// Drives the real app through a real separation, first download included (2 GB, and slow without a GPU).
//   node test/e2e.mjs <song> <data dir> <screenshot dir>     (Linux without a display: prefix with xvfb-run -a)
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { join, parse } from 'node:path'
import { createRequire } from 'node:module'
import { _electron } from 'playwright-core'

const [song, data, shots] = process.argv.slice(2)
const out = join(data, 'exports'), root = join(import.meta.dirname, '..')
rmSync(out, { recursive: true, force: true })
mkdirSync(shots, { recursive: true })
const env = { ...process.env, SIFT_DATA: data }
delete env.NODE_OPTIONS
const app = await _electron.launch({ executablePath: createRequire(import.meta.url)('electron'), args: ['--no-sandbox', root], env })
const w = await app.firstWindow()
const problems = []
w.on('pageerror', (e) => problems.push(e.message))
w.on('console', (m) => m.type() === 'error' && problems.push(m.text()))
const shot = (name) => w.screenshot({ path: join(shots, name + '.png') })
const step = (text) => console.log(new Date().toISOString().slice(11, 19), text)
const picks = (path) => app.evaluate(({ dialog }, p) => { dialog.showOpenDialog = async () => ({ filePaths: [p] }) }, path)
const pcm = (path) => { const b = execFileSync('ffmpeg', ['-v', 'error', '-i', path, '-ac', '2', '-f', 'f32le', '-'], { maxBuffer: 1 << 30 }); return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)) }

// an error in the app would otherwise leave the long waits below hanging
w.waitForSelector('.notice.error', { timeout: 0 }).then(async (el) => {
  console.error('the app showed an error:', await el.innerText())
  app.process().kill()
  process.exit(1)
}, () => {})

try {
  await picks(song)
  await w.click('text=Browse files')
  await w.waitForSelector('.picker')
  await shot('song')

  const needs = await w.isVisible('text=Download and separate')
  if (needs) {
    await w.click('text=Download and separate')
    await w.waitForFunction(() => parseInt(document.querySelector('.numbers b')?.textContent) >= 3, null, { timeout: 120_000 })
    await shot('download')
    await w.click('text=Cancel')
    await w.waitForSelector('.picker')
    step(`cancelled a download: ${await w.textContent('.action .soft')}`)
  }
  await w.click('.go')
  await w.waitForFunction(() => document.querySelector('.status h2')?.textContent === 'Separating vocals', null, { timeout: 600_000 })
  step('models ready, separating')
  await w.click('[aria-label=Play]')
  await w.waitForFunction(() => parseInt(document.querySelector('.numbers b')?.textContent) >= 5, null, { timeout: 600_000 })
  assert.notEqual(await w.textContent('.time b'), '0:00.0', 'the original should keep playing during a separation')
  await w.click('text=Cancel')
  await w.waitForSelector('.picker', { timeout: 5000 })
  step('cancelled a separation')
  await w.click('.go')
  await w.waitForFunction(() => parseInt(document.querySelector('.numbers b')?.textContent) >= 30, null, { timeout: 1_800_000 })
  await shot('working')
  await w.waitForSelector('.lane', { timeout: 3_600_000 })
  step('stems ready')
  await shot('stems')

  await w.click('[aria-label="Solo Vocals"]')
  await w.keyboard.press('Home')
  if (await w.isVisible('[aria-label=Play]')) await w.click('[aria-label=Play]')
  await w.waitForTimeout(1200)
  await shot('solo')
  assert.notEqual(await w.textContent('.time b'), '0:00.0')
  await w.click('[aria-label=Pause]')
  await w.click('[aria-label="Solo Vocals"]')

  await picks(out)
  await w.click('text=Export all')
  await w.click('dialog >> text=Change')
  await w.click('dialog .format >> text=WAV')
  await w.selectOption('dialog select', { label: '32-bit float' })
  await shot('export')
  await w.click('dialog >> text=Export 2 stems')
  await w.waitForSelector('text=Exported 2 stems')
  await w.click('[aria-label=Dismiss]')
  await w.click('text=Export mix')
  await w.click('dialog footer >> text=Export mix')
  await w.waitForSelector('.notice')
  const name = parse(song).name
  assert.deepEqual(readdirSync(out).sort(), ['Mix', 'Music', 'Vocals'].map((s) => `${name} - ${s}.wav`))
  const [original, vocals, music, mix] = [pcm(song), ...['Vocals', 'Music', 'Mix'].map((s) => pcm(join(out, `${name} - ${s}.wav`)))]
  assert.equal(vocals.length, original.length)
  let worst = 0, difference = 0
  for (let i = 0; i < original.length; i++) {
    worst = Math.max(worst, Math.abs(original[i] - vocals[i] - music[i]), Math.abs(original[i] - mix[i]))
    difference += Math.abs(vocals[i])
  }
  assert.ok(difference / original.length > 1e-4, 'the vocals are silent')
  assert.ok(worst < 1e-5, `stems and mix should add back up to the song, off by ${worst}`)
  step(`exports add back up to the original (largest error ${worst.toExponential(1)})`)
  assert.deepEqual(problems, [])
} catch (error) {
  await shot('failure').catch(() => {})
  console.log(problems, readFileSync(join(data, 'logs/sift.log'), 'utf8').slice(-1500))
  throw error
} finally {
  await app.evaluate(({ dialog }) => { dialog.showMessageBoxSync = () => 0 }).catch(() => {})
  await app.close()
}
assert.deepEqual(readdirSync(data).includes('sessions') ? readdirSync(join(data, 'sessions')) : [], [], 'temporary audio left behind')
step('closed cleanly')
