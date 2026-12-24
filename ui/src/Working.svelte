<script>
  import { app, cancel, clock, size } from './state.svelte.js'

  const NAMES = { download: 'Downloading what this split needs', prepare: 'Preparing audio', separate: 'Separating vocals', combine: 'Combining results', finish: 'Finishing stems' }
  let now = $state(Date.now())
  $effect(() => {
    const id = setInterval(() => { now = Date.now() }, 500)
    return () => clearInterval(id)
  })
  let job = $derived(app.job)
  let done = $derived(job.stage === 'download' ? job.received / job.total : job.progress)
  // Only once enough real work has been timed to extrapolate from.
  let left = $derived.by(() => {
    if (job.stage !== 'separate' && job.stage !== 'download') return null
    const spent = (now - (job.stageStarted ?? job.started)) / 1000, share = done - (job.from ?? 0)
    return share > 0.06 && spent > 8 ? (spent / share) * (1 - done) : null
  })
  const about = (s) => (s < 60 ? 'less than a minute left' : s < 5400 ? `about ${Math.round(s / 60)} min left` : `about ${(s / 3600).toFixed(1)} hours left`)
</script>

<div class="working">
  <div class="status" role="status">
    <h2>{job.cancelling ? 'Stopping' : NAMES[job.stage]}</h2>
    {#if job.stage === 'download'}<p>{size(job.received)} of {size(job.total)}. This only happens once.</p>
    {:else if job.device === 'cpu'}<p>Running on your processor. You can keep listening while it works.</p>
    {:else}<p>You can keep listening while it works.</p>{/if}
  </div>
  <div class="numbers">
    {#if done !== undefined && !job.cancelling}<b>{Math.floor(done * 100)}%</b>{:else}<span class="busy" aria-hidden="true"></span>{/if}
    <p>{clock((now - job.started) / 1000)} elapsed{left === null || job.cancelling ? '' : `, ${about(left)}`}</p>
  </div>
  <button class="button" onclick={cancel} disabled={job.cancelling}>Cancel</button>
</div>

<style>
  .working { display: flex; align-items: center; gap: 24px; min-height: 96px; padding: 18px 20px; border-top: 1px solid var(--line); }
  .status { flex: 1; }
  h2 { font-size: 17px; font-weight: 600; }
  p { color: var(--soft); }
  .numbers { text-align: right; }
  b { font-size: 26px; line-height: 1.15; font-weight: 600; font-stretch: 88%; }
  .busy { display: inline-block; width: 76px; height: 3px; border-radius: 2px; background: linear-gradient(90deg, transparent, var(--blue), transparent) 0 / 40px no-repeat #3a3f47; animation: slide 1.1s linear infinite; }
  @keyframes slide { from { background-position: -40px; } to { background-position: 76px; } }
</style>
