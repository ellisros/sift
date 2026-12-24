<script>
  // Draws the real min/max of the audio under every pixel column.
  import { app, waves } from './state.svelte.js'

  const PER_POINT = 256, COARSE = 32
  let { track, colour, dim = false } = $props()
  let canvas, width = $state(0), height = $state(0)

  let coarse, coarseOf // lets whole-song views of long files skip most points
  function shrink(points) {
    if (coarseOf !== points) {
      coarse = new Float32Array(Math.ceil(points.length / 2 / COARSE) * 2)
      for (let i = 0; i < points.length; i += 2) {
        const o = Math.floor(i / 2 / COARSE) * 2
        if (points[i] < coarse[o]) coarse[o] = points[i]
        if (points[i + 1] > coarse[o + 1]) coarse[o + 1] = points[i + 1]
      }
      coarseOf = points
    }
    return coarse
  }

  $effect(() => {
    const { start, span } = app.view
    const all = waves.get(track)
    if (!all || !width || !height) return
    const ratio = devicePixelRatio, w = Math.round(width * ratio), h = Math.round(height * ratio)
    canvas.width = w
    canvas.height = h
    const g = canvas.getContext('2d')
    let points = all, per = PER_POINT
    if (span / w > PER_POINT * COARSE * 2) { points = shrink(all); per *= COARSE }
    const mid = h / 2, half = mid - ratio * 3, last = points.length / 2 - 1
    g.fillStyle = colour
    for (let x = 0; x < w; x++) {
      const from = Math.floor((start + (x * span) / w) / per), to = Math.max(from, Math.ceil((start + ((x + 1) * span) / w) / per) - 1)
      let lo = 0, hi = 0
      for (let p = from; p <= Math.min(to, last); p++) {
        if (points[2 * p] < lo) lo = points[2 * p]
        if (points[2 * p + 1] > hi) hi = points[2 * p + 1]
      }
      const top = mid - Math.min(1, hi) * half, bottom = mid - Math.max(-1, lo) * half
      g.fillRect(x, top - ratio / 2, 1, bottom - top + ratio)
    }
  })
</script>

<div class="wave" class:dim bind:clientWidth={width} bind:clientHeight={height}>
  <canvas bind:this={canvas}></canvas>
</div>

<style>
  .wave { position: absolute; inset: 0; transition: opacity 0.15s; }
  .dim { opacity: 0.28; }
  canvas { display: block; width: 100%; height: 100%; }
</style>
