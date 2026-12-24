<script>
  // Ruler, lanes and the shared cursor. Lanes are as wide as the ruler, so one time maps to one x everywhere.
  import { app, clock, player } from './state.svelte.js'

  let { heads = false, children } = $props()
  let lanes = $state(), width = $state(0), cursor, now = $state(0)
  let song = $derived(app.song), view = $derived(app.view)

  let ticks = $derived.by(() => {
    const seconds = view.span / song.rate, wanted = (seconds / width) * 90
    const step = [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800, 3600].find((s) => s >= wanted) ?? 7200
    const first = Math.ceil(view.start / song.rate / step), list = []
    for (let i = first; i * step <= (view.start + view.span) / song.rate; i++) list.push({ t: i * step, x: ((i * step * song.rate - view.start) / view.span) * 100, fine: step < 1 })
    return width ? list : []
  })

  $effect(() => {
    let id
    const draw = () => {
      const at = player.position
      const { start, span } = app.view
      if (app.playing && (at > start + span || at < start) && !dragging) app.view = { start: clampStart(at, span), span }
      const x = ((at - app.view.start) / app.view.span) * width
      cursor.style.transform = `translateX(${x}px)`
      cursor.style.visibility = x < 0 || x > width ? 'hidden' : 'visible'
      if (Math.abs(at / song.rate - now) > 0.09) now = at / song.rate
      id = requestAnimationFrame(draw)
    }
    draw()
    return () => cancelAnimationFrame(id)
  })

  const clampStart = (start, span) => Math.max(0, Math.min(app.song.frames - span, start))
  export function zoom(factor, anchor = Math.min(Math.max(player.position, view.start), view.start + view.span)) {
    const span = Math.min(song.frames, Math.max(width * 256 * 0.5, view.span * factor))
    app.view = { start: clampStart(anchor - ((anchor - view.start) / view.span) * span, span), span }
  }
  export function fit() { app.view = { start: 0, span: song.frames } }

  let dragging = false
  const frameAt = (e) => {
    const box = lanes.getBoundingClientRect()
    return view.start + ((e.clientX - box.left) / box.width) * view.span
  }
  function grab(e) {
    if (e.button) return
    dragging = true
    e.currentTarget.setPointerCapture(e.pointerId)
    player.seek(frameAt(e))
  }
  function wheel(e) {
    if (e.ctrlKey) { e.preventDefault(); zoom(Math.exp(e.deltaY * 0.002), frameAt(e)) }
    else if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
      e.preventDefault()
      app.view = { start: clampStart(view.start + ((e.deltaX || e.deltaY) / width) * view.span, view.span), span: view.span }
    }
  }
  function key(e) {
    const jump = { ArrowLeft: -5, ArrowRight: 5, PageDown: -30, PageUp: 30 }[e.key]
    if (jump) player.seek(player.position + jump * song.rate)
    else if (e.key === 'Home') player.seek(0)
    else if (e.key === 'End') player.seek(song.frames)
    else return
    e.preventDefault()
    e.stopPropagation()
  }
</script>

<div class="timeline" class:heads>
  <div class="ruler" role="slider" tabindex="0" aria-label="Position in song" aria-valuemin="0" aria-valuemax={Math.round(song.frames / song.rate)} aria-valuenow={Math.round(now)} aria-valuetext={clock(now)}
    onpointerdown={grab} onpointermove={(e) => dragging && player.seek(frameAt(e))} onpointerup={() => (dragging = false)} onpointercancel={() => (dragging = false)} onkeydown={key} onwheel={wheel}>
    {#each ticks as tick (tick.t)}<span style:left="{tick.x}%">{tick.fine ? `${clock(tick.t)}.${String(Math.round((tick.t % 1) * 100)).padStart(2, '0')}` : clock(tick.t)}</span>{/each}
  </div>
  <div class="body">{@render children()}</div>
  <!-- svelte-ignore a11y_no_static_element_interactions (the ruler above is the keyboard equivalent) -->
  <div class="over" bind:this={lanes} bind:clientWidth={width} onpointerdown={grab} onpointermove={(e) => dragging && player.seek(frameAt(e))} onpointerup={() => (dragging = false)} onpointercancel={() => (dragging = false)} onwheel={wheel}>
    <div class="cursor" bind:this={cursor}></div>
  </div>
</div>

<style>
  .timeline { --head: 0px; position: relative; flex: 1; min-height: 0; display: flex; flex-direction: column; background: var(--well); }
  .heads { --head: 268px; }
  .ruler { position: relative; height: 26px; margin-left: var(--head); overflow: hidden; border-bottom: 1px solid var(--line); outline-offset: -2px; z-index: 3; }
  .ruler span { position: absolute; bottom: 0; height: 12px; padding: 0 0 0 5px; border-left: 1px solid #3a3f47; font-size: 11px; line-height: 7px; font-stretch: 85%; color: var(--faint); }
  .body { flex: 1; min-height: 0; display: flex; flex-direction: column; overflow-y: auto; scrollbar-width: none; }
  .over { position: absolute; inset: 0 0 0 var(--head); overflow: hidden; z-index: 2; }
  .cursor { position: absolute; inset: 0 auto 0 -0.5px; width: 1px; background: #fff; will-change: transform; }
  .cursor::before { content: ''; position: absolute; top: 18px; left: -4px; border: 4.5px solid transparent; border-top: 7px solid #fff; border-bottom: 0; }
</style>
