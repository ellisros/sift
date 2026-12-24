# What sift. uses, and what has to change before a public release

sift. itself is proprietary (AltProductions, no open-source licence). Right now it is a **personal build**, so the
models were picked for quality only. Checked at each source on 24 December 2026.

## Models: three of these block a public release

The app downloads each file from its author's own page. sift. ships only a graph that describes the network, not the weights.

| Model | Author | Licence at the source | Public closed-source release? |
|---|---|---|---|
| [BS-RoFormer ft1](https://huggingface.co/anvuew/BS-RoFormer) | anvuew | GPL-3.0 | **No.** Needs anvuew's permission, or a legal opinion that downloading GPL weights separately is fine. |
| [Mel-Band RoFormer deux](https://huggingface.co/becruily/mel-band-roformer-deux) | becruily | CC BY-NC 4.0 | **No**, unless becruily agrees. Non-commercial, which also limits what people may do with their stems. Commercial contact is on the model page. |
| [Mel-Band RoFormer vocfv7beta3](https://huggingface.co/GaboxR67/MelBandRoformers) | Gabox | None stated | **No.** No licence means no permission. Ask Gabox. |
| [Mel-Band RoFormer inst Flowers V10](https://huggingface.co/GaboxR67/MelBandRoformers) | Gabox | None stated | **No.** Same as above. |

### Replacements that are clear today

| Model | Author | Licence | Notes |
|---|---|---|---|
| [Mel-Band RoFormer vocals](https://huggingface.co/KimberleyJSN/melbandroformer) | Kimberley Jensen | MIT (stated on the model page since April 2026) | A 464 MB ONNX export is at `audiojs/mel-roformer`. |
| [SCNet-large](https://huggingface.co/audiojs/scnet-large) | starrytong | MIT, and the author confirmed in writing that it covers the weights | 4 stems, 45 MB. A different architecture, so a useful partner. Also fits Main Split, Bass and Drums. |

Ruled out: Demucs weights (the author has said they are not covered by the MIT licence) and UVR's MDX-Net models
(UVR says each model keeps its own author's terms, and most state none).

Swapping: put the replacements in `engine/ensembles.json`, export graphs with `tools/export_graph.py`, then score the
new blend with `tools/bench.py`. SCNet uses a different STFT, so it also needs `engine/dsp.js` to accept an FFT size.

One open question covers nearly every public model, the MIT ones included: many were trained on datasets such as
MUSDB18, which is for research use. Nobody has settled whether that reaches the weights.

## Software that ships inside sift.

| Component | Licence | Closed-source release? |
|---|---|---|
| Electron, Chromium | MIT, BSD and others | Yes. Keep `LICENSES.chromium.html` in the install folder. |
| ONNX Runtime | MIT | Yes |
| DirectML | Microsoft redistributable terms | Yes, unmodified, with sift. |
| FFmpeg (LGPL build, a separate program) | LGPL-2.1+/3 | Yes. Must stay an LGPL build, stay replaceable, and the source has to be offered. |
| LAME, inside FFmpeg | LGPL-2.0+ | Yes, same conditions |
| Svelte | MIT | Yes |
| Mona Sans | SIL OFL 1.1 | Yes |

Used only while building, never shipped: the RoFormer model code from
[Music-Source-Separation-Training](https://github.com/ZFTurbo/Music-Source-Separation-Training) (MIT) and
[BS-RoFormer](https://github.com/lucidrains/BS-RoFormer) (MIT), and the MUSDB18 previews (research use) for scoring.
