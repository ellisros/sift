// The separation process. sift. starts one per job, so cancelling is ending the process and all its
// memory goes with it. Also runs from a terminal: node engine/engine.js '<job json>'
import { access, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import os from 'node:os'
import { combine, frameCount } from './pcm.js'
import { segmentCount, separate } from './separate.js'
import { findGpu } from './device.js'

const port = process.parentPort
const send = (message) => (port ? port.postMessage(message) : console.log(JSON.stringify(message)))
const exists = (path) => access(path).then(() => true, () => false)

/**
 * job: { mix, dir, device, models: [{ id, graph, spec, stems, ... }], blend }
 * mix is 44.1 kHz float PCM. Finished passes stay in dir, so a job restarted there skips them.
 */
async function separateJob(job) {
  const frames = await frameCount(job.mix)
  const cost = job.models.map((m) => segmentCount(m, frames) * m.cost)
  const totalCost = cost.reduce((a, b) => a + b, 0)
  const stage = (name, progress) => send({ type: 'progress', stage: name, progress })
  let done = 0

  for (const [i, model] of job.models.entries()) {
    const outPaths = model.stems.map((s) => join(job.dir, `${model.id}.${s}.f32`))
    if (!(await exists(outPaths.at(-1)))) {
      stage('separate', done / totalCost)
      const partial = outPaths.map((p) => p + '.partial')
      let segments = 0
      await separate({
        graph: model.graph, model, device: job.device, inPath: job.mix, outPaths: partial,
        onSegment: () => stage('separate', (done + ++segments * model.cost) / totalCost),
      })
      for (const [n, p] of partial.entries()) await rename(p, outPaths[n])
    }
    done += cost[i]
  }

  if (!job.blend.length) return // benchmarks score the passes themselves
  stage('combine', 1)
  const parts = job.blend.map((b) => ({ ...b, path: join(job.dir, `${b.from}.f32`) }))
  // Every member becomes an estimate of the target: itself, or the mix less what it isolates.
  await combine([job.mix, ...parts.map((p) => p.path)], join(job.dir, 'target.f32'), ([mix, ...inputs], out) => {
    for (const [n, x] of inputs.entries()) {
      const { weight, invert } = parts[n]
      if (invert) for (let i = 0; i < out.length; i++) out[i] += weight * (mix[i] - x[i])
      else for (let i = 0; i < out.length; i++) out[i] += weight * x[i]
    }
  })
  if (!job.keepMembers) await Promise.all(parts.map((p) => rm(p.path, { force: true })))
}

async function run(job) {
  try {
    os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL)
  } catch {} // only a courtesy to other programs
  try {
    if (job.type === 'find-gpu') send({ type: 'done', result: await findGpu() })
    else {
      await separateJob(job)
      send({ type: 'done' })
    }
    setTimeout(() => process.exit(0), 50)
  } catch (error) {
    send({ type: 'error', message: String(error?.stack ?? error), code: error?.code })
    setTimeout(() => process.exit(1), 50)
  }
}

if (port) port.once('message', ({ data }) => run(data))
else run(JSON.parse(process.argv[2]))
