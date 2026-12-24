<script>
  import Dialog from './Dialog.svelte'
  import Export from './Export.svelte'
  import Icon from './Icon.svelte'
  import ModePicker from './ModePicker.svelte'
  import Settings from './Settings.svelte'
  import Stems from './Stems.svelte'
  import Timeline from './Timeline.svelte'
  import Transport from './Transport.svelte'
  import Wave from './Wave.svelte'
  import Working from './Working.svelte'
  import { call, pathOf } from './api.js'
  import { answerDiscard, app, applyGains, browse, COLOURS, openFile, player, start, togglePlay } from './state.svelte.js'

  start()
  let timeline = $state(), over = $state(false)
  let song = $derived(app.song)
  let facts = $derived(song && [song.codec, song.bits && `${song.bits}-bit`, `${song.rate / 1000} kHz`, song.layout].filter(Boolean).join(' '))
  let done = $derived(app.job?.stage === 'separate' ? app.job.progress : ['combine', 'finish'].includes(app.job?.stage) ? 1 : 0)

  function drop(e) {
    e.preventDefault()
    over = false
    const file = e.dataTransfer.files[0]
    if (file) openFile(pathOf(file))
  }
  function key(e) {
    if (app.panel) return
    const act = { o: () => (e.ctrlKey || e.metaKey) && browse() }
    if (song && !e.ctrlKey && !e.metaKey) Object.assign(act, {
      ' ': togglePlay, Home: () => player.seek(0), '+': () => timeline.zoom(0.5), '=': () => timeline.zoom(0.5), '-': () => timeline.zoom(2), 0: () => timeline.fit(),
      ...(e.target.type !== 'range' && e.target.type !== 'radio' && { ArrowLeft: () => player.seek(player.position - 5 * song.rate), ArrowRight: () => player.seek(player.position + 5 * song.rate) }),
      ...(app.screen === 'stems' && { c: () => { app.comparing = !app.comparing; applyGains() } }),
    })
    if (!act[e.key]) return
    if (act[e.key]() !== false) e.preventDefault()
  }
</script>

<svelte:window onkeydown={key} ondragover={(e) => { e.preventDefault(); over = !app.job }} ondragleave={(e) => { if (!e.relatedTarget) over = false }} ondrop={drop} />

<header>
  <div class="mark" role="img" aria-label="sift.">sift<span></span></div>
  {#if song}
    <div class="song"><h1 title={song.file}>{song.name}</h1><span>{facts}</span></div>
    <button class="button quiet" onclick={browse} disabled={!!app.job}>Open another</button>
    {#if app.screen === 'stems'}<button class="button quiet" onclick={() => (app.screen = 'song')}>Separate again</button>{/if}
    {#if app.screen === 'song' && app.stems.length}<button class="button quiet" onclick={() => (app.screen = 'stems')}>Back to stems</button>{/if}
  {/if}
  <span class="drag"></span>
  <button class="button quiet icon" onclick={() => (app.panel = 'settings')} title="Settings" aria-label="Settings"><Icon name="settings" /></button>
</header>

<main class:over={over && !app.opening}>
  {#if app.screen === 'empty'}
    <div class="empty" class:over>
      <div class="silence"></div>
      <div class="invite">
        {#if app.opening}<h1>Opening {app.opening}</h1>
        {:else}
          <h1>Drop a song here</h1>
          <p>WAV, FLAC, MP3, M4A, OGG, AIFF and most other audio files</p>
          <button class="button primary" onclick={browse}>Browse files</button>
        {/if}
      </div>
      {#if app.settings.recent.length && !app.opening}
        <div class="recent"><h2>Recent</h2>{#each app.settings.recent as path (path)}<button class="link" title={path} onclick={() => openFile(path)}>{path.split(/[\\/]/).pop()}</button>{/each}</div>
      {/if}
    </div>
  {:else}
    <Timeline bind:this={timeline} heads={app.screen === 'stems'}>
      {#if app.screen === 'stems'}<Stems />
      {:else}
        <div class="whole">
          <Wave track="original" colour={COLOURS.original} dim={app.screen === 'working'} />
          {#if app.screen === 'working' && app.job?.stage !== 'download'}<div class="progress" style:--done={done}><Wave track="original" colour="#4a8ffa" /></div>{/if}
        </div>
      {/if}
    </Timeline>
    {#if app.screen === 'song'}<ModePicker />{:else if app.screen === 'working' && app.job}<Working />{/if}
    <Transport zoom={(f) => timeline.zoom(f)} fit={() => timeline.fit()} />
  {/if}
</main>

{#if app.notice}
  <div class="notice" class:error={app.notice.error} role="alert">
    <p>{app.notice.text}</p>
    {#if app.notice.folder}<button class="link" onclick={() => call('show', 'export')}>Open folder</button>{/if}
    <button class="button quiet icon" onclick={() => (app.notice = null)} aria-label="Dismiss"><Icon name="close" /></button>
  </div>
{/if}

{#if app.panel === 'settings'}<Settings />
{:else if app.panel === 'discard'}
  <Dialog title="Open without exporting?" width={380} onclose={() => app.panel && answerDiscard(false)}>
    {#snippet children()}<p>The stems from {song.name} will be deleted.</p>{/snippet}
    {#snippet foot()}<button class="button quiet" onclick={() => answerDiscard(false)}>Keep them</button><button class="button primary" onclick={() => answerDiscard(true)}>Open new song</button>{/snippet}
  </Dialog>
{:else if app.panel?.export}<Export />{/if}

<style>
  header { -webkit-app-region: drag; display: flex; align-items: center; gap: 4px; height: 44px; width: env(titlebar-area-width, 100%); margin-left: env(titlebar-area-x, 0); padding: 0 7px 0 18px; flex: none; }
  header :is(button, h1) { -webkit-app-region: no-drag; }
  .mark { margin-right: 22px; font-size: 21px; font-weight: 700; font-stretch: 118%; letter-spacing: -0.035em; line-height: 1; padding-bottom: 3px; }
  .mark span { display: inline-block; width: 5px; height: 5px; margin-left: 2.5px; border-radius: 1px; background: var(--blue); }
  .song { display: flex; align-items: baseline; gap: 12px; min-width: 0; margin-right: 10px; }
  .song h1 { font-weight: 600; font-size: 14px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .song span { color: var(--faint); font-stretch: 90%; white-space: nowrap; }
  .drag { flex: 1; }

  main { position: relative; flex: 1; min-height: 0; display: flex; flex-direction: column; border-top: 1px solid var(--line); }
  main.over::after { content: ''; position: absolute; inset: 0; box-shadow: inset 0 0 0 2px var(--blue); z-index: 9; pointer-events: none; }

  .empty { position: relative; flex: 1; background: var(--well); }
  /* a lane with nothing on it is a flat line: silence, waiting for a song */
  .silence { position: absolute; top: 46%; left: 0; right: 0; height: 1px; background: #4b525c; transition: height 0.18s, background 0.18s; }
  .over .silence { height: 5px; background: var(--blue); }
  .invite { position: absolute; left: 64px; bottom: calc(54% + 26px); }
  .invite h1 { font-size: 34px; line-height: 1.1; font-weight: 620; font-stretch: 108%; letter-spacing: -0.022em; }
  .invite p { margin: 8px 0 18px; color: var(--soft); }
  .recent { position: absolute; left: 64px; top: calc(46% + 28px); display: flex; flex-direction: column; align-items: flex-start; gap: 7px; }
  .recent h2 { color: var(--faint); }
  .recent .link { color: var(--soft); max-width: 60vw; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .recent .link:hover { color: var(--text); }

  .whole { position: relative; flex: 1; min-height: 120px; background: color-mix(in oklab, #aeb6c1 9%, var(--well)); }
  .progress { position: absolute; inset: 0; clip-path: inset(0 calc(100% - var(--done) * 100%) 0 0); transition: clip-path 0.5s linear; }

  .notice { position: fixed; left: 50%; bottom: 70px; translate: -50%; display: flex; align-items: center; gap: 14px; max-width: 620px; padding: 7px 8px 7px 16px; border: 1px solid #3d434c; border-radius: 7px; background: var(--raised); box-shadow: 0 10px 34px rgb(0 0 0 / 0.45); z-index: 20; user-select: text; }
  .error { border-color: #7c4640; }
  .notice .link { white-space: nowrap; }
</style>
