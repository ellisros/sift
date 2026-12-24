// One model pass over a whole song: chunked, overlap-added, streamed from and to disk.
import { open } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { ROWS, stft, istft } from './dsp.js'
import { bytesOf, frameCount, readMirrored } from './pcm.js'

export const ort = createRequire(import.meta.url)('onnxruntime-node')

/** device: 'cpu' or a DirectX adapter number. */
export function sessionOptions(device) {
  // Memory patterns plan one block of several GB, which Electron's allocator refuses (2 GB limit) and DirectML forbids.
  const common = { logSeverityLevel: 3, executionMode: 'sequential', enableMemPattern: false }
  if (device === 'cpu') return { ...common, executionProviders: ['cpu'], enableCpuMemArena: false }
  return { ...common, executionProviders: [{ name: 'dml', deviceId: device }, 'cpu'] }
}

export function segmentCount(model, frames) {
  const size = (model.frames - 1) * model.hop
  return Math.ceil((frames + size - size / model.overlap) / (size / model.overlap))
}

/**
 * outPaths[i] receives the model's stem i, aligned sample for sample with inPath.
 * onSegment() fires after each chunk the model has really finished.
 */
export async function separate({ graph, model, device, inPath, outPaths, onSegment }) {
  const { frames: T, hop, normalized, overlap } = model
  const size = (T - 1) * hop, step = size / overlap
  if (!Number.isInteger(step)) throw new Error('chunk size must divide by the overlap')
  const total = await frameCount(inPath)
  const session = await ort.InferenceSession.create(graph, sessionOptions(device))
  const input = await open(inPath)
  const outputs = await Promise.all(outPaths.map((p) => open(p, 'w')))
  try {
    // linear fades over a tenth of the chunk, as the models' own inference does
    const fade = Math.floor(size / 10)
    const weightAt = (i) => Math.min(1, (Math.min(i, size - 1 - i) + 1) / fade)
    const sums = outPaths.map(() => new Float32Array(size * 2))
    const weights = new Float32Array(size)
    const spec = new Float32Array(ROWS * T * 2)

    // starting early gives the first samples as many passes as the rest
    for (let at = step - size; at < total; at += step) {
      const audio = await readMirrored(input, total, at, size)
      stft(audio, T, hop, normalized, spec)
      const feed = { spec: new ort.Tensor('float32', spec, [1, ROWS, T, 2]) }
      const { stems } = await session.run(feed)
      for (let i = 0; i < size; i++) weights[i] += weightAt(i)
      for (let s = 0; s < outPaths.length; s++) {
        const wave = istft(stems.data.subarray(s * spec.length, (s + 1) * spec.length), T, hop, normalized)
        const sum = sums[s]
        for (let i = 0; i < size; i++) {
          const w = weightAt(i)
          sum[2 * i] += wave[2 * i] * w
          sum[2 * i + 1] += wave[2 * i + 1] * w
        }
      }
      stems.dispose?.()
      // the first `step` samples have now seen every chunk that covers them
      const from = Math.max(0, -at), to = Math.min(step, total - at)
      for (let s = 0; s < outPaths.length; s++) {
        const sum = sums[s]
        if (to > from) {
          const done = new Float32Array((to - from) * 2)
          for (let i = from; i < to; i++) {
            done[2 * (i - from)] = sum[2 * i] / weights[i]
            done[2 * (i - from) + 1] = sum[2 * i + 1] / weights[i]
          }
          await outputs[s].write(bytesOf(done))
        }
        sum.copyWithin(0, step * 2)
        sum.fill(0, (size - step) * 2)
      }
      weights.copyWithin(0, step)
      weights.fill(0, size - step)
      onSegment()
    }
  } finally {
    await Promise.all([input, ...outputs].map((f) => f.close()))
    await session.release()
  }
}
