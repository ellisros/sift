<script>
  import Icon from './Icon.svelte'
  import { app, applyGains, changeSettings, clock, player, togglePlay } from './state.svelte.js'

  let { zoom, fit } = $props()
  let now = $state(0)
  $effect(() => {
    const id = setInterval(() => { now = player.position / app.song.rate }, 50)
    return () => clearInterval(id)
  })
  let zoomed = $derived(app.view.span < app.song.frames)
  function compare(on) { app.comparing = on; applyGains() }
</script>

<footer>
  <button class="button quiet icon" onclick={() => player.seek(0)} title="Back to start (Home)" aria-label="Back to start"><Icon name="start" /></button>
  <button class="play" onclick={togglePlay} title="{app.playing ? 'Pause' : 'Play'} (Space)" aria-label={app.playing ? 'Pause' : 'Play'}><Icon name={app.playing ? 'pause' : 'play'} /></button>
  <div class="time"><b>{clock(now, true)}</b> <span>{clock(app.song.frames / app.song.rate, true)}</span></div>

  {#if app.screen === 'stems'}
    <div class="compare" role="group" aria-label="Listen to">
      <button aria-pressed={!app.comparing} onclick={() => compare(false)} title="Switch with C">Stems</button>
      <button aria-pressed={app.comparing} onclick={() => compare(true)} title="Switch with C">Original</button>
    </div>
  {/if}

  <span class="gap"></span>
  <button class="button quiet icon" onclick={() => zoom(2)} disabled={!zoomed} title="Zoom out (-)" aria-label="Zoom out"><Icon name="minus" /></button>
  <button class="button quiet icon" onclick={fit} disabled={!zoomed} title="Show the whole song (0)" aria-label="Show the whole song"><Icon name="fit" /></button>
  <button class="button quiet icon" onclick={() => zoom(0.5)} title="Zoom in (+)" aria-label="Zoom in"><Icon name="plus" /></button>
  <label class="volume" title="Volume"><Icon name="volume" /><input type="range" min="0" max="1" step="0.01" value={app.settings.volume} style:--at="{app.settings.volume * 100}%"
    oninput={(e) => { app.settings.volume = +e.target.value; player.setVolume(app.settings.volume) }} onchange={() => changeSettings({ volume: app.settings.volume })} aria-label="Playback volume" /></label>
  {#if app.screen === 'stems'}
    <button class="button" onclick={() => (app.panel = { export: 'mix' })}>Export mix</button>
    <button class="button primary" onclick={() => (app.panel = { export: app.stems.map((s) => s.key) })}>Export all</button>
  {/if}
</footer>

<style>
  footer { display: flex; align-items: center; gap: 4px; height: 54px; padding: 0 14px 0 12px; border-top: 1px solid var(--line); }
  .play { width: 36px; height: 36px; margin: 0 4px; display: grid; place-items: center; border: 0; border-radius: 50%; background: var(--text); color: var(--window); transition: background 0.12s; }
  .play:hover { background: #fff; }
  .time { margin-left: 8px; min-width: 118px; font-stretch: 88%; color: var(--faint); }
  .time b { font-size: 17px; font-weight: 560; color: var(--text); margin-right: 4px; }
  .compare { display: flex; margin-left: 12px; padding: 2px; border-radius: 6px; background: var(--well); }
  .compare button { height: 26px; padding: 0 12px; border: 0; border-radius: 4px; background: none; color: var(--soft); transition: background 0.12s; }
  .compare button:hover { color: var(--text); }
  .compare [aria-pressed='true'] { background: var(--raised-hover); color: var(--text); }
  .gap { flex: 1; }
  .volume { display: flex; align-items: center; gap: 8px; margin: 0 14px 0 12px; color: var(--soft); }
  .volume input { width: 96px; }
</style>
