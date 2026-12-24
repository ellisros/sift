// Runs a separation in its own process and turns its passes into finished stems.
import { rm, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { utilityProcess } from 'electron'
import { resample, UserError } from './audio.js'
import { catalogue } from './models.js'
import { combine, peaks } from '../engine/pcm.js'

const MODEL_RATE = 44100
const ENGINE = join(import.meta.dirname, '../engine/engine.js')

/** Start the engine with a job; resolves with its result. Aborting ends the process. */
export function runEngine(job, { signal, onProgress = () => {}, log }) {
  return new Promise((resolve, reject) => {
    const child = utilityProcess.fork(ENGINE, [], { serviceName: 'sift engine', stdio: 'pipe' })
    let result, failure
    const stop = () => child.kill()
    signal?.addEventListener('abort', stop, { once: true })
    child.stderr.on('data', (d) => log(`engine: ${d}`))
    child.on('message', (m) => {
      if (m.type === 'progress') onProgress(m)
      if (m.type === 'done') result = { value: m.result }
      if (m.type === 'error') failure = Object.assign(new Error(m.message), { code: m.code })
    })
    child.on('exit', (code) => {
      signal?.removeEventListener('abort', stop)
      if (signal?.aborted) reject(signal.reason)
      else if (result) resolve(result.value)
      else reject(failure ?? new Error(`the engine stopped unexpectedly (${code})`))
    })
    child.postMessage(job)
  })
}

export async function separate({ project, mode, models, settings, signal, onProgress, log }) {
  const { stems } = catalogue.modes[mode]
  const dir = join(project.dir, `work-${mode}`)
  await rm(dir, { recursive: true, force: true })
  await mkdir(dir, { recursive: true })
  try {
    onProgress({ stage: 'prepare' })
    let mix = project.original
    if (project.rate !== MODEL_RATE) {
      mix = join(dir, 'mix.f32')
      await resample(project.original, project.rate, mix, MODEL_RATE, { signal })
    }

    let gpu = null
    if (settings.values.processor === 'auto') {
      if (settings.values.gpu === undefined) {
        const found = await runEngine({ type: 'find-gpu' }, { signal, log }).catch((error) => {
          if (signal.aborted) throw error
          log(`gpu check failed: ${error.message}`)
          return { gpu: null }
        })
        log(`gpu check: ${JSON.stringify(found)}`)
        await settings.set({ gpu: found.gpu })
      }
      gpu = settings.values.gpu
    }

    const job = { mix, dir, ...(await models.recipe(mode)) }
    const run = (device) => runEngine({ ...job, device }, { signal, log, onProgress: (p) => onProgress({ ...p, device: device === 'cpu' ? 'cpu' : 'gpu' }) })
    try {
      await run(gpu ?? 'cpu')
    } catch (error) {
      if (signal.aborted || error.code === 'ENOSPC') throw error
      if (gpu === null) throw error
      // Out of video memory or a driver fault: passes already finished are kept, the rest run on the CPU.
      log(`gpu run failed, continuing on the cpu: ${error.message}`)
      await settings.set({ gpu: undefined }) // the card may have changed, so measure again next time
      await run('cpu')
    }

    onProgress({ stage: 'finish' })
    let target = join(dir, 'target.f32')
    if (project.rate !== MODEL_RATE) {
      const full = join(dir, 'target-full.f32')
      await resample(target, MODEL_RATE, full, project.rate, { frames: project.frames, signal })
      target = full
    }
    const finished = []
    for (const { id, name, from } of stems) {
      const path = join(project.dir, `${mode}-${id}.f32`)
      // 'rest' is the untouched original less the target, so the stems always add back up to the song.
      if (from === 'rest') await combine([project.original, target], path, ([a, b], out) => { for (let i = 0; i < out.length; i++) out[i] = a[i] - b[i] })
      else await combine([target], path, ([a], out) => out.set(a))
      signal.throwIfAborted()
      finished.push({ id, name, path, ...(await peaks(path)) })
    }
    return finished
  } catch (error) {
    if (error.code === 'ENOSPC' || /No space left/i.test(error.message)) throw new UserError('Your disk filled up while separating. Free up some space, then try again.')
    if (/bad_alloc|allocat|out of memory/i.test(error.message)) throw Object.assign(new UserError('There was not enough memory to finish. Close some other programs, then try again.'), { cause: error })
    throw error
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch((e) => log(`cleanup: ${e.message}`))
  }
}
