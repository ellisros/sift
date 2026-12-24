# sift.

Splits a song into stems on your own computer. By AltProductions. Proprietary, not open source.

**Works now:** Vocals (Music + Vocals). The other nine modes are listed in the app as not available yet.

This is a personal build. Read [LICENCES.md](LICENCES.md) before giving it to anyone: three of the four models can't ship in a public release.

## Run and build

Needs Node 22 and ffmpeg on PATH.

```bash
npm install
npm start          # run the app
npm test           # quick checks
npm run dist:win   # Windows installer in release/ (building on Linux also needs a working wine)
```

`node test/e2e.mjs <song> <data dir> <screenshot dir>` drives the real app through a real separation, 2 GB download included.

## How it fits together

| Part | Where | Job |
|---|---|---|
| Interface | `ui/` | Svelte. Draws everything, holds no files. `public/mixer.js` plays all stems from one sample clock. |
| App | `app/` | Electron main process: import and export (`audio.js`), downloads (`models.js`), jobs (`jobs.js`), settings. |
| Engine | `engine/` | One process per separation, so cancelling or crashing never touches the app. ONNX Runtime with DirectML (any DirectX 12 card) or the processor. |
| Ensembles | `engine/ensembles.json` | Which models each mode uses and how they blend. The only file to edit to change them. |

**Model files.** `engine/graphs/*.onnx` describe the networks and hold no weights. They point into the authors' original
`.ckpt` files, which the app downloads from their own pages and checks by SHA-256. `tools/export_graph.py` makes them.

**Blending.** Every model becomes an estimate of the vocals (an instrumental model counts as the song less its output).
Those are averaged with the weights in `ensembles.json`. Music is the untouched song less the result, so the stems
always add back up to the original. `tools/bench.py` scores blends.

**Where things are kept.** Models, settings, the log and temporary audio live in `%APPDATA%/sift`. Temporary audio is
deleted when a song is closed, on exit and at the next start.
