// Picks the processor by timing it, so nobody has to know what an execution provider is.
import { fileURLToPath } from 'node:url'
import { ort, sessionOptions } from './separate.js'

const graph = fileURLToPath(new URL('./graphs/bench.onnx', import.meta.url))

async function time(device) {
  const session = await ort.InferenceSession.create(graph, sessionOptions(device))
  try {
    const x = new ort.Tensor('float32', new Float32Array(8 * 800 * 64).map((_, i) => Math.sin(i)), [8, 800, 64])
    await session.run({ x }) // warm up
    const start = performance.now()
    for (let i = 0; i < 3; i++) await session.run({ x })
    return (performance.now() - start) / 3
  } finally {
    await session.release()
  }
}

/** Returns { gpu: adapter number or null, speedup } comparing every DirectX adapter with the CPU. */
export async function findGpu() {
  if (!ort.listSupportedBackends().some((b) => b.name === 'dml')) return { gpu: null }
  const cpu = await time('cpu')
  let best = { gpu: null, speedup: 1 }
  for (let id = 0; id < 4; id++) {
    try {
      const speedup = cpu / (await time(id))
      if (speedup > best.speedup) best = { gpu: id, speedup }
    } catch {} // no adapter with this number, or one too old: a later one may still work
  }
  return best
}
