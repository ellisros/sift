// Stereo STFT / inverse STFT matching torch.stft(center=True, reflect, periodic Hann).
// Left and right travel through one complex FFT as its real and imaginary parts.

export const N = 2048
const HALF = N / 2
export const ROWS = (HALF + 1) * 2 // bins x channels, the models' first axis

const hann = Float64Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N))
const cos = Float64Array.from({ length: HALF }, (_, i) => Math.cos((2 * Math.PI * i) / N))
const sin = Float64Array.from({ length: HALF }, (_, i) => Math.sin((2 * Math.PI * i) / N))
const BITS = Math.log2(N)
const flip = Uint16Array.from({ length: N }, (_, i) => {
  let r = 0
  for (let b = 0; b < BITS; b++) r |= ((i >> b) & 1) << (BITS - 1 - b)
  return r
})

/** In-place radix-2 FFT; sign -1 forward, +1 inverse (unscaled). */
function fft(re, im, sign) {
  for (let i = 0; i < N; i++) {
    const j = flip[i]
    if (j > i) {
      let t = re[i]; re[i] = re[j]; re[j] = t
      t = im[i]; im[i] = im[j]; im[j] = t
    }
  }
  for (let size = 2; size <= N; size *= 2) {
    const half = size / 2, stride = N / size
    for (let start = 0; start < N; start += size) {
      for (let k = 0; k < half; k++) {
        const wr = cos[k * stride], wi = sign * sin[k * stride]
        const a = start + k, b = a + half
        const xr = re[b] * wr - im[b] * wi, xi = re[b] * wi + im[b] * wr
        re[b] = re[a] - xr; im[b] = im[a] - xi
        re[a] += xr; im[a] += xi
      }
    }
  }
}

const re = new Float64Array(N), im = new Float64Array(N)

/** audio: interleaved stereo, (T-1)*hop frames. out: [ROWS, T, 2]. */
export function stft(audio, T, hop, normalized, out) {
  const frames = audio.length / 2, scale = 0.5 * (normalized ? 1 / Math.sqrt(N) : 1)
  for (let t = 0; t < T; t++) {
    for (let i = 0; i < N; i++) {
      let p = t * hop - HALF + i
      if (p < 0) p = -p
      if (p >= frames) p = 2 * (frames - 1) - p
      re[i] = audio[2 * p] * hann[i]
      im[i] = audio[2 * p + 1] * hann[i]
    }
    fft(re, im, -1)
    for (let k = 0; k <= HALF; k++) {
      const m = (N - k) % N, row = 2 * k * T * 2 + t * 2, next = row + T * 2
      out[row] = (re[k] + re[m]) * scale
      out[row + 1] = (im[k] - im[m]) * scale
      out[next] = (im[k] + im[m]) * scale
      out[next + 1] = (re[m] - re[k]) * scale
    }
  }
}

/** spec: [ROWS, T, 2] with the DC bin dropped, as the models do. Returns interleaved stereo. */
export function istft(spec, T, hop, normalized) {
  const frames = (T - 1) * hop, total = frames + N
  const out = new Float32Array(frames * 2), sum = new Float64Array(total * 2), weight = new Float64Array(total)
  const scale = (normalized ? Math.sqrt(N) : 1) / N
  for (let t = 0; t < T; t++) {
    re[0] = im[0] = 0
    for (let k = 1; k <= HALF; k++) {
      const row = 2 * k * T * 2 + t * 2, next = row + T * 2, m = N - k
      const lr = spec[row], rr = spec[next]
      const edge = k === HALF ? 0 : 1 // the Nyquist bin is real
      const li = spec[row + 1] * edge, ri = spec[next + 1] * edge
      re[k] = lr - ri; im[k] = li + rr
      if (edge) { re[m] = lr + ri; im[m] = rr - li }
    }
    fft(re, im, 1)
    const at = t * hop
    for (let i = 0; i < N; i++) {
      sum[2 * (at + i)] += re[i] * hann[i] * scale
      sum[2 * (at + i) + 1] += im[i] * hann[i] * scale
      weight[at + i] += hann[i] * hann[i]
    }
  }
  for (let i = 0; i < frames; i++) {
    const w = weight[i + HALF]
    out[2 * i] = sum[2 * (i + HALF)] / w
    out[2 * i + 1] = sum[2 * (i + HALF) + 1] / w
  }
  return out
}
