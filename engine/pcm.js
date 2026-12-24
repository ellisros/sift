// Raw interleaved stereo float32 files: the only format sift. uses between import and export.
import { open, stat } from 'node:fs/promises'

export const FRAME = 8 // bytes per stereo frame
export const PEAK_FRAMES = 256 // audio frames per waveform point

export async function frameCount(path) {
  return Math.floor((await stat(path)).size / FRAME)
}

/** Read frames [start, start+count); parts outside the file are mirrored back in, as the models expect. */
export async function readMirrored(file, total, start, count) {
  const out = new Float32Array(count * 2)
  const from = Math.max(0, start), to = Math.min(total, start + count)
  if (to > from) await readInto(file, out, (from - start) * 2, from, to - from)
  const before = from - start, after = start + count - to
  // Mirroring needs at least that much real audio on the inside; very short files get silence.
  if (before > 0 && to - from > before) {
    for (let i = 0; i < before; i++) copyFrame(out, i, 2 * before - i)
  }
  if (after > 0 && to - from > after) {
    const end = to - start
    for (let i = 0; i < after; i++) copyFrame(out, end + i, end - 2 - i)
  }
  return out
}

function copyFrame(a, to, from) {
  a[2 * to] = a[2 * from]
  a[2 * to + 1] = a[2 * from + 1]
}

export async function readInto(file, array, offset, start, count) {
  const bytes = new Uint8Array(array.buffer, array.byteOffset + offset * 4, count * FRAME)
  let done = 0
  while (done < bytes.length) {
    const { bytesRead } = await file.read(bytes, done, bytes.length - done, start * FRAME + done)
    if (!bytesRead) break
    done += bytesRead
  }
  return done / FRAME
}

const bytesOf = (a) => new Uint8Array(a.buffer, a.byteOffset, a.byteLength)

/** Combine files frame by frame: fn(inputs, output) sees blocks of interleaved samples. */
export async function combine(paths, outPath, fn, onProgress = () => {}) {
  const total = Math.min(...(await Promise.all(paths.map(frameCount))))
  const files = await Promise.all(paths.map((p) => open(p)))
  const out = await open(outPath, 'w')
  try {
    const BLOCK = 1 << 17
    for (let at = 0; at < total; at += BLOCK) {
      const count = Math.min(BLOCK, total - at)
      const inputs = files.map(() => new Float32Array(count * 2))
      await Promise.all(files.map((f, i) => readInto(f, inputs[i], 0, at, count)))
      const result = new Float32Array(count * 2)
      fn(inputs, result)
      await out.write(bytesOf(result))
      onProgress((at + count) / total)
    }
  } finally {
    await Promise.all([...files, out].map((f) => f.close()))
  }
}

/** Waveform points: Float32 [min, max] per PEAK_FRAMES frames over both channels. */
export async function peaks(path) {
  const total = await frameCount(path)
  const points = new Float32Array(Math.ceil(total / PEAK_FRAMES) * 2)
  const file = await open(path)
  let loudest = 0
  try {
    const BLOCK = PEAK_FRAMES * 1024
    const block = new Float32Array(BLOCK * 2)
    for (let at = 0; at < total; at += BLOCK) {
      const count = await readInto(file, block, 0, at, Math.min(BLOCK, total - at))
      for (let p = 0; p * PEAK_FRAMES < count; p++) {
        let lo = Infinity, hi = -Infinity
        const end = Math.min(count, (p + 1) * PEAK_FRAMES) * 2
        for (let i = p * PEAK_FRAMES * 2; i < end; i++) {
          const v = block[i]
          if (v < lo) lo = v
          if (v > hi) hi = v
        }
        const o = (at / PEAK_FRAMES + p) * 2
        points[o] = lo; points[o + 1] = hi
        if (hi > loudest) loudest = hi
        if (-lo > loudest) loudest = -lo
      }
    }
  } finally {
    await file.close()
  }
  return { points, loudest, frames: total }
}

export { bytesOf }
