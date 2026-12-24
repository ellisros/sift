<script>
  let { name } = $props()
  const paths = {
    play: '<path d="M4.5 2.6v10.8L13 8z" fill="currentColor" stroke="none"/>',
    pause: '<path d="M4 2.8h2.8v10.4H4zM9.2 2.8H12v10.4H9.2z" fill="currentColor" stroke="none"/>',
    start: '<path d="M3.5 3v10"/><path d="M13 3.2v9.6L6 8z" fill="currentColor" stroke="none"/>',
    settings: '<path d="M2 4.5h6.5M12.5 4.5H14M2 11.5h1.5M7.5 11.5H14"/><circle cx="10.5" cy="4.5" r="2"/><circle cx="5.5" cy="11.5" r="2"/>',
    volume: '<path d="M2.5 6v4H5l3.5 2.8V3.2L5 6z"/><path d="M11 5.6a3.4 3.4 0 0 1 0 4.8"/>',
    save: '<path d="M8 2.5v7.8M4.8 7.3 8 10.5l3.2-3.2M2.8 13.3h10.4"/>',
    plus: '<path d="M8 3.5v9M3.5 8h9"/>',
    minus: '<path d="M3.5 8h9"/>',
    fit: '<path d="M2.5 4v8M13.5 4v8M5 8h6M6.6 6.2 4.8 8l1.8 1.8M9.4 6.2 11.2 8 9.4 9.8"/>',
    close: '<path d="m4 4 8 8M12 4l-8 8"/>',
    back: '<path d="M9.5 3.5 5 8l4.5 4.5"/>',
  }
</script>

<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{@html paths[name]}</svg>
