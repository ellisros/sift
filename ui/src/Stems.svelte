<script>
  import Icon from './Icon.svelte'
  import Wave from './Wave.svelte'
  import { app, applyGains, COLOURS } from './state.svelte.js'

  const flip = (stem, what) => { stem[what] = !stem[what]; app.comparing = false; applyGains() }
  let anySolo = $derived(app.stems.some((s) => s.solo))
</script>

{#each app.stems as stem (stem.key)}
  {@const silent = anySolo ? !stem.solo : stem.muted}
  <div class="lane" role="group" aria-label={stem.name} style:--stem={COLOURS[stem.id]}>
    <div class="head">
      <h2>{stem.name}</h2>
      <div class="mix">
        <button class="mute" aria-pressed={stem.muted} onclick={() => flip(stem, 'muted')} title="Mute" aria-label="Mute {stem.name}">M</button>
        <button class="solo" aria-pressed={stem.solo} onclick={() => flip(stem, 'solo')} title="Solo" aria-label="Solo {stem.name}">S</button>
        <input type="range" min="0" max="1" step="0.01" bind:value={stem.volume} oninput={applyGains} ondblclick={() => { stem.volume = 1; applyGains() }} aria-label="{stem.name} volume" style:--at="{stem.volume * 100}%" style:--tint="var(--stem)" />
      </div>
    </div>
    <div class="audio"><Wave track={stem.key} colour={COLOURS[stem.id]} dim={silent || app.comparing} />
      <button class="save" onclick={() => (app.panel = { export: [stem.key] })} title="Export {stem.name}" aria-label="Export {stem.name}"><Icon name="save" /></button>
    </div>
  </div>
{/each}

<style>
  .lane { flex: 1 0 86px; display: flex; border-bottom: 1px solid var(--window); }
  .lane:last-child { border: 0; }
  .head { position: relative; width: 268px; padding: 0 14px 0 20px; display: grid; align-content: center; gap: 9px; background: var(--window); z-index: 3; }
  h2 { font-size: 15px; font-weight: 600; }
  .mix { display: flex; align-items: center; gap: 4px; }
  .mix input { flex: 1; min-width: 0; margin-left: 9px; }
  .mix button { width: 25px; height: 22px; border: 0; border-radius: 4px; background: var(--raised); color: var(--soft); font-size: 12px; font-weight: 620; }
  .mix button:hover { background: var(--raised-hover); color: var(--text); }
  .mute[aria-pressed='true'] { background: #e9ebee !important; color: #17191c !important; }
  .solo[aria-pressed='true'] { background: var(--stem) !important; color: #17191c !important; }
  .audio { position: relative; flex: 1; background: color-mix(in oklab, var(--stem) 21%, var(--well)); }
  .save { position: absolute; top: 10px; right: 10px; width: 30px; height: 30px; display: grid; place-items: center; border: 0; border-radius: 5px; background: color-mix(in oklab, var(--stem) 24%, var(--well)); color: var(--text); z-index: 3; transition: background 0.12s; }
  .save:hover { background: var(--stem); color: var(--well); }
</style>
