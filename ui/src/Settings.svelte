<script>
  import Dialog from './Dialog.svelte'
  import { call, Cancelled, on } from './api.js'
  import { app, changeSettings, MODES, player, size } from './state.svelte.js'

  let devices = $state([]), about = $state(null), notices = $state(false), problem = $state(null)
  let getting = $state(null) // { mode, received, total }
  let modes = $derived(MODES.filter((m) => m.id in app.available))
  let everything = $derived(modes.every((m) => app.models.modes[m.id]?.ready))
  $effect(() => on('download', (p) => { if (getting) getting = { ...getting, ...p } }))

  $effect(() => {
    call('about').then((a) => { about = a })
    navigator.mediaDevices.enumerateDevices().then((all) => { devices = all.filter((d) => d.kind === 'audiooutput' && !['default', 'communications'].includes(d.deviceId)) })
  })
  async function act(name, mode) {
    problem = null
    if (name === 'download') getting = { mode, received: 0, total: 0 }
    try { await call(name, mode) } catch (e) { if (!(e instanceof Cancelled)) problem = e.message }
    getting = null
    app.models = await call('models')
  }
</script>

<Dialog title={notices ? 'Licences' : 'Settings'} width={560} onclose={() => { if (getting) call('cancel'); app.panel = null }}>
  {#snippet children()}
    {#if notices}
      <button class="button" onclick={() => (notices = false)}>Back to settings</button>
      <pre>{about.notices}</pre>
    {:else}
      <section>
        <h2>Appearance</h2>
        <div class="row"><label for="scale">Interface size</label>
          <select id="scale" value={app.settings.scale} onchange={(e) => changeSettings({ scale: +e.target.value })}><option value={0.9}>Small</option><option value={1}>Normal</option><option value={1.1}>Large</option><option value={1.25}>Larger</option></select></div>
      </section>
      <section>
        <h2>Playback</h2>
        <div class="row"><label for="device">Output device</label>
          <select id="device" value={app.settings.outputDevice} onchange={(e) => { changeSettings({ outputDevice: e.target.value }); player.setDevice(e.target.value) }}><option value="default">System default</option>{#each devices as d}<option value={d.deviceId}>{d.label || 'Output device'}</option>{/each}</select></div>
      </section>
      <section>
        <h2>Processing</h2>
        <div class="row"><label for="processor">Run on</label>
          <select id="processor" value={app.settings.processor} onchange={(e) => changeSettings({ processor: e.target.value })}><option value="auto">Automatic</option><option value="cpu">Processor only</option></select></div>
        <p>{app.settings.processor === 'cpu' ? 'Your graphics card stays free, but separating takes much longer.' : { unchecked: 'sift. times your graphics card against your processor the first time you separate, then uses the faster one.', none: 'No graphics card here is faster than your processor, so sift. uses the processor.', found: 'sift. uses your graphics card.' }[app.settings.gpu]}</p>
      </section>
      <section>
        <h2>Downloads</h2>
        {#each modes as mode (mode.id)}
          {@const files = app.models.modes[mode.id]}
          <div class="row"><span>{mode.name}</span>
            {#if getting?.mode === mode.id}<em>{size(getting.received)} of {size(getting.total)}</em><button class="button" onclick={() => call('cancel')}>Cancel</button>
            {:else if files.ready}<em>{size(files.bytes)}, works offline</em><button class="button" disabled={!!app.job || !!getting} onclick={() => act('remove-models', mode.id)}>Remove</button>
            {:else}<em>{size(files.missing)} to download</em><button class="button" disabled={!!app.job || !!getting} onclick={() => act('download', mode.id)}>Download</button>{/if}
          </div>
        {/each}
        {#if modes.length > 1 && !everything}<div class="row"><span>Everything</span><button class="button" disabled={!!app.job || !!getting} onclick={() => act('download', 'all')}>Download all</button></div>{/if}
        {#if problem}<p class="bad" role="alert">{problem}</p>{/if}
        <p>{size(app.models.free)} free. sift. only goes online to download these files. Your audio never leaves this computer.</p>
      </section>
      <section>
        <h2>Export</h2>
        <div class="row"><label for="format">Format</label>
          <select id="format" value={app.settings.exportFormat} onchange={(e) => changeSettings({ exportFormat: e.target.value })}><option value="wav">WAV</option><option value="flac">FLAC</option><option value="mp3">MP3</option></select></div>
        <div class="row"><span>Folder</span><em class="path" title={app.settings.exportFolder}>{app.settings.exportFolder}</em><button class="button" onclick={async () => { const f = await call('choose-folder'); if (f) changeSettings({ exportFolder: f }) }}>Change</button></div>
      </section>
      <section>
        <h2>About</h2>
        <div class="row"><span>sift. {about?.version} by AltProductions</span></div>
        <p>Automatic updates are not available in this version.</p>
        <div class="links"><button class="link" onclick={() => (notices = true)} disabled={!about}>Licences</button><button class="link" onclick={() => call('show', 'log')}>Show log file</button></div>
      </section>
    {/if}
  {/snippet}
</Dialog>

<style>
  section { padding: 14px 0; border-top: 1px solid var(--line); }
  section:first-child { border: 0; padding-top: 0; }
  h2 { font-weight: 600; margin-bottom: 6px; }
  .row { display: flex; align-items: center; gap: 12px; min-height: 36px; }
  .row > :first-child { flex: 1; white-space: nowrap; }
  .row select { width: 216px; }
  em { font-style: normal; color: var(--soft); }
  .path { max-width: 270px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  p { color: var(--soft); max-width: 62ch; }
  .bad { color: var(--bad); }
  .links { display: flex; gap: 18px; margin-top: 8px; }
  pre { margin-top: 14px; white-space: pre-wrap; font: inherit; font-size: 12px; color: var(--soft); user-select: text; }
</style>
