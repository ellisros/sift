import { svelte } from '@sveltejs/vite-plugin-svelte'

export default { root: 'ui', plugins: [svelte()], build: { outDir: '../dist', emptyOutDir: true, target: 'chrome140', assetsInlineLimit: 0 } }
