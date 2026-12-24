// Import, resample and export through the bundled ffmpeg.
import { spawn } from 'node:child_process'
import { access, constants, rename, rm } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join, parse } from 'node:path'

const exe = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'
const bundled = [process.resourcesPath && join(process.resourcesPath, 'ffmpeg', exe), join(import.meta.dirname, '../vendor/ffmpeg', exe)]
const FFMPEG = bundled.find((p) => p && existsSync(p)) ?? exe

const RESAMPLE = 'aresample=filter_size=64:phase_shift=10:cutoff=0.97' // long windowed-sinc filter

export class UserError extends Error {} // its message is written for the person using sift.

function ffmpeg(args, signal) {
  return new Promise((resolve, reject) => {
    const child = spawn(FFMPEG, ['-hide_banner', '-nostdin', '-y', ...args], { signal, windowsHide: true })
    let log = ''
    child.stderr.on('data', (d) => { if (log.length < 64_000) log += d })
    child.on('error', reject)
    child.on('close', (code) => (code === 0 ? resolve(log) : reject(new Error(`ffmpeg exited with ${code}\n${log.slice(-4000)}`))))
  })
}

/** Decode any supported file to stereo float PCM at its own sample rate. */
export async function decode(path, outPath) {
  const name = parse(path).base
  await access(path, constants.R_OK).catch(() => {
    throw new UserError(`${name} can't be opened. It may have been moved, or another program is using it.`)
  })
  let log
  try {
    // mono plays at full level on both sides instead of ffmpeg's -3 dB
    const mono = /Audio:.*? (mono|1 channels)/.test(await ffmpeg(['-i', path, '-map', '0:a:0', '-frames:a', '1', '-f', 'null', '-']))
    log = await ffmpeg(['-i', path, '-map', '0:a:0', ...(mono ? ['-af', 'pan=stereo|c0=c0|c1=c0'] : ['-ac', '2']),
      '-f', 'f32le', '-c:a', 'pcm_f32le', outPath])
  } catch (error) {
    if (/No space left/i.test(error.message)) throw new UserError('Your disk is full. Free up some space and open the file again.')
    throw Object.assign(new UserError(`${name} doesn't contain audio sift. can read. Try a WAV, FLAC, MP3, M4A, OGG or AIFF file.`), { cause: error })
  }
  const stream = log.match(/Stream #0:\S+.*?Audio: (\w+)[^,]*, (\d+) Hz, ([^,\n]+)(?:, (\w+)(?: \((\d+) bit\))?)?/)
  if (!stream) throw new UserError(`${name} doesn't contain audio sift. can read.`)
  const [, codec, rate, layout, sample, bits] = stream
  const lossless = /^(pcm|flac|alac|wavpack|ape|tta)/.test(codec)
  return {
    codec: codec.startsWith('pcm') ? 'PCM' : codec.toUpperCase(),
    rate: Number(rate),
    layout: { '1 channels': 'mono', '2 channels': 'stereo' }[layout.trim()] ?? layout.replace(/\s*\(.*/, ''),
    bits: lossless ? Number(bits ?? { u8: 8, s16: 16, s16p: 16, s32: 32, s32p: 32, flt: 32, fltp: 32, dbl: 64 }[sample]) || null : null,
  }
}

/** Resample raw float PCM; `frames` fixes the exact output length so stems stay aligned. */
export function resample(inPath, inRate, outPath, outRate, { frames, signal } = {}) {
  const exact = frames ? `,apad,atrim=end_sample=${frames}` : ''
  return ffmpeg(['-f', 'f32le', '-ar', inRate, '-ac', 2, '-i', inPath, '-af', `${RESAMPLE}:out_sample_rate=${outRate}${exact}`,
    '-f', 'f32le', '-c:a', 'pcm_f32le', outPath].map(String), signal)
}

export const FORMATS = {
  wav: { ext: 'wav', qualities: { 16: ['-c:a', 'pcm_s16le'], 24: ['-c:a', 'pcm_s24le'], 32: ['-c:a', 'pcm_f32le'] } },
  flac: { ext: 'flac', qualities: { 16: ['-c:a', 'flac', '-sample_fmt', 's16'], 24: ['-c:a', 'flac', '-sample_fmt', 's32', '-bits_per_raw_sample', '24'] } },
  mp3: { ext: 'mp3', qualities: { 320: ['-c:a', 'libmp3lame', '-b:a', '320k'], 256: ['-c:a', 'libmp3lame', '-b:a', '256k'], 192: ['-c:a', 'libmp3lame', '-b:a', '192k'] } },
}

const safe = (name) => name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/, '') || 'Audio'

/** Write one stem as "Song - Vocals.wav", adding (2), (3)... rather than replacing a file. */
export async function exportStem({ path, rate, song, stem, folder, format, quality, gain, signal }) {
  const { ext, qualities } = FORMATS[format]
  const args = qualities[quality]
  if (!args) throw new Error(`no ${format} quality ${quality}`)
  const base = `${safe(song)} - ${stem}`
  let out = join(folder, `${base}.${ext}`)
  for (let n = 2; existsSync(out); n++) out = join(folder, `${base} (${n}).${ext}`)
  const partial = out + '.part'
  const filters = [gain < 1 && !(format === 'wav' && quality == 32) && `volume=${gain}`, format === 'mp3' && rate > 48000 && `${RESAMPLE}:out_sample_rate=48000`].filter(Boolean)
  try {
    await ffmpeg(['-f', 'f32le', '-ar', rate, '-ac', 2, '-i', path, ...(filters.length ? ['-af', filters.join(',')] : []),
      ...args, '-f', ext, partial].map(String), signal)
    await rename(partial, out)
  } catch (error) {
    await rm(partial, { force: true })
    if (/No space left/i.test(error.message)) throw new UserError('That disk is full. Free up some space or pick another folder.')
    if (/Permission denied|EACCES|EPERM/i.test(error.message)) throw new UserError("sift. isn't allowed to save in that folder. Pick another one.")
    throw error
  }
  return out
}
