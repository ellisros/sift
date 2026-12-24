<script>
  import Icon from './Icon.svelte'
  let { title, width = 440, onclose, children, foot } = $props()
  let box
  $effect(() => { box.showModal() })
</script>

<dialog bind:this={box} {onclose} style:width="{width}px" aria-label={title} onpointerdown={(e) => e.target === box && box.close()}>
  <div class="sheet">
    <header><h1>{title}</h1><button class="button quiet icon" onclick={() => box.close()} aria-label="Close"><Icon name="close" /></button></header>
    <div class="content">{@render children(() => box.close())}</div>
    {#if foot}<footer>{@render foot(() => box.close())}</footer>{/if}
  </div>
</dialog>

<style>
  dialog { margin: auto; padding: 0; max-height: calc(100vh - 72px); border: 1px solid #383d45; border-radius: 9px; background: var(--window); color: var(--text); box-shadow: 0 24px 70px rgb(0 0 0 / 0.55); }
  dialog::backdrop { background: rgb(8 9 11 / 0.62); }
  .sheet { display: flex; flex-direction: column; max-height: calc(100vh - 74px); }
  header { display: flex; align-items: center; justify-content: space-between; padding: 14px 14px 10px 20px; }
  h1 { font-size: 17px; font-weight: 600; }
  .content { padding: 4px 20px 20px; overflow-y: auto; }
  footer { display: flex; justify-content: flex-end; gap: 8px; padding: 14px 20px; border-top: 1px solid var(--line); }
</style>
