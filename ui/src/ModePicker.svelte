<script>
  import { app, changeSettings, COLOURS, GROUPS, MODES, separate, size, stemList } from './state.svelte.js'

  let chosen = $derived(MODES.find((m) => m.id === app.mode))
  let files = $derived(app.models.modes[app.mode])
  let slow = $derived(app.settings.processor === 'cpu' || app.settings.gpu === 'none')
</script>

<div class="picker">
  <div class="groups" role="radiogroup" aria-label="What to separate">
    {#each GROUPS as [title, modes] (title)}
      {@const none = !modes.some((m) => m.id in app.available)}
      <section class:wide={modes.length > 2}>
        <h2>{title}{#if none}<small>Not available yet</small>{/if}</h2>
        <div class="modes">
          {#each modes as mode (mode.id)}
            {@const ready = mode.id in app.available}
            <label class:selected={app.mode === mode.id} class:off={!ready}>
              <input type="radio" name="mode" value={mode.id} disabled={!ready} checked={app.mode === mode.id} onchange={() => { app.mode = mode.id; changeSettings({ mode: mode.id }) }} />
              <span class="name">{mode.name}{#if !ready && !none}<small>Not available yet</small>{/if}</span>
              {#if modes.length > 2}
                <span class="bars" aria-hidden="true">{#each mode.stems as [id]}<i style:background={COLOURS[id]}></i>{/each}</span>
              {:else}
                <span class="stems">{#each mode.stems as [id, name]}<span><i style:background={COLOURS[id]}></i>{name}</span>{/each}</span>
              {/if}
            </label>
          {/each}
        </div>
      </section>
    {/each}
  </div>
  <div class="action">
    <p>Makes separate tracks for {stemList(chosen.stems)}.</p>
    {#if files && !files.ready}<p class="soft">The first time needs a {size(files.missing)} download. You have {size(app.models.free)} free.</p>
    {:else if slow}<p class="soft">Running on your processor, so this will take several times the length of the song.</p>{/if}
    <button class="button primary go" onclick={separate}>{files && !files.ready ? 'Download and separate' : 'Separate'}</button>
  </div>
</div>

<style>
  .picker { display: flex; gap: 28px; padding: 18px 20px 20px; border-top: 1px solid var(--line); }
  .groups { flex: 1; display: grid; grid-template-columns: 1fr 1.25fr 1.1fr; gap: 22px; }
  h2 { margin: 0 11px 8px; color: var(--soft); display: flex; justify-content: space-between; align-items: baseline; }
  .modes { display: grid; gap: 3px; }
  .wide .modes { grid-template-columns: 1fr 1fr; }
  label { position: relative; display: flex; flex-direction: column; justify-content: center; gap: 5px; min-height: 33px; padding: 7px 11px; border-radius: 5px; transition: background 0.12s; }
  label:hover { background: var(--raised); }
  .selected { background: var(--raised); box-shadow: inset 0 0 0 1px var(--blue); }
  label:has(:focus-visible) { outline: 2px solid var(--blue-hover); outline-offset: 1px; }
  input { position: absolute; opacity: 0; }
  .name { font-weight: 580; display: flex; flex-wrap: wrap; justify-content: space-between; align-items: baseline; gap: 8px; }
  small { white-space: nowrap; font-size: 11.5px; font-weight: 440; font-stretch: 90%; color: var(--faint); }
  .off { pointer-events: none; }
  .off .name { color: var(--faint); font-weight: 480; }
  .off :is(.stems, .bars) { opacity: 0.55; }
  .stems { display: flex; flex-wrap: wrap; gap: 2px 11px; font-size: 12px; font-stretch: 92%; color: var(--soft); }
  .stems > span { display: inline-flex; align-items: center; gap: 5px; }
  i { width: 3px; height: 10px; border-radius: 1px; }
  .bars { position: absolute; right: 11px; display: flex; gap: 3px; }
  .action { width: 226px; display: flex; flex-direction: column; justify-content: flex-end; gap: 7px; }
  .soft { color: var(--soft); }
  .go { height: 38px; justify-content: center; margin-top: 7px; font-size: 14px; }
  @media (max-width: 1040px) { .groups { gap: 12px; } .picker { gap: 16px; } .action { width: 196px; } }
</style>
