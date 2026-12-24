<script>
  import Dialog from './Dialog.svelte'
  import { call, on } from './api.js'
  import { app, balance, changeSettings, COLOURS, fail, notify, stemList } from './state.svelte.js'

  const mix = app.panel.export === 'mix' ? balance() : null
  let keys = $state(mix ? app.stems.map((s) => s.key).filter((k) => mix[k] > 0) : [...app.panel.export])
  let format = $state(app.settings.exportFormat), quality = $state({ ...app.settings.exportQuality }), folder = $state(app.settings.exportFolder)
  let busy = $state(null)
  const FORMATS = [['wav', 'WAV'], ['flac', 'FLAC'], ['mp3', 'MP3']]
  const QUALITY = { wav: [[16, '16-bit'], [24, '24-bit'], [32, '32-bit float']], flac: [[16, '16-bit'], [24, '24-bit']], mp3: [[320, '320 kbps'], [256, '256 kbps'], [192, '192 kbps']] }
  $effect(() => on('export', (p) => { if (busy) busy = p }))

  async function save(close) {
    busy = { index: 0, count: keys.length }
    try {
      await changeSettings({ exportFormat: format, exportQuality: $state.snapshot(quality), exportFolder: folder })
      const { files, lowered } = await call('export', { mix, stems: app.stems.map((s) => s.key).filter((k) => keys.includes(k)), format, quality: quality[format], folder })
      app.exported = true
      notify(`Exported ${files.length === 1 ? files[0].split(/[\\/]/).pop() : `${files.length} stems`}.${lowered ? ' Levels were lowered slightly to avoid clipping.' : ''}`, { folder: true })
      close()
    } catch (error) {
      fail(error)
      close()
    } finally { busy = null }
  }
</script>

<Dialog title={mix ? 'Export mix' : 'Export stems'} onclose={() => { if (busy) call('cancel'); app.panel = null }}>
  {#snippet children()}
    <fieldset disabled={!!busy}>
      {#if mix}<p class="mix">{keys.length ? `One file with ${stemList(app.stems.filter((s) => keys.includes(s.key)).map((s) => [s.id, s.name]))} at the volumes you've set.` : 'Every stem is muted, so there is nothing to export.'}</p>{:else}
      <div class="stems">
        {#each app.stems as stem (stem.key)}
          <label><input type="checkbox" value={stem.key} bind:group={keys} /><i style:background={COLOURS[stem.id]}></i><span>{app.song.name} - {stem.name}.{format}</span></label>
        {/each}
      </div>{/if}
      <div class="row"><span>Format</span>
        <div class="format" role="radiogroup" aria-label="Format">{#each FORMATS as [id, name]}<label class:on={format === id}><input type="radio" value={id} bind:group={format} />{name}</label>{/each}</div>
        <select bind:value={quality[format]} aria-label="Quality">{#each QUALITY[format] as [value, name]}<option {value}>{name}</option>{/each}</select>
      </div>
      <div class="row"><span>Save in</span><p title={folder}>{folder}</p><button class="button" onclick={async () => { folder = (await call('choose-folder')) ?? folder }}>Change</button></div>
    </fieldset>
  {/snippet}
  {#snippet foot(close)}
    <button class="button quiet" onclick={close}>Cancel</button>
    <button class="button primary" disabled={!keys.length || !!busy} onclick={() => save(close)}>{busy ? mix ? 'Exporting' : `Exporting ${busy.index + 1} of ${busy.count}` : mix ? 'Export mix' : `Export ${keys.length} ${keys.length === 1 ? 'stem' : 'stems'}`}</button>
  {/snippet}
</Dialog>

<style>
  .mix { margin-bottom: 14px; color: var(--soft); }
  fieldset { border: 0; padding: 0; min-width: 0; }
  .stems { margin-bottom: 14px; padding: 5px 0; border-radius: 6px; background: var(--well); max-height: 270px; overflow-y: auto; }
  .stems label { display: flex; align-items: center; gap: 9px; padding: 6px 12px; }
  .stems span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  i { flex: none; width: 3px; height: 14px; border-radius: 1px; }
  .row { display: flex; align-items: center; gap: 10px; min-height: 30px; margin-top: 10px; }
  .row > span { width: 56px; color: var(--soft); }
  .row p { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .format { flex: 1; display: flex; gap: 3px; }
  .format label { height: 30px; padding: 0 13px; border-radius: 5px; display: flex; align-items: center; color: var(--soft); }
  .format label:hover { color: var(--text); }
  .format .on { background: var(--raised-hover); color: var(--text); }
  .format label:has(:focus-visible) { outline: 2px solid var(--blue-hover); }
  .format input { position: absolute; opacity: 0; }
</style>
