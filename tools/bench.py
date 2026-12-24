"""Score ensemble blends on MUSDB18 previews, through the real engine.

  python tools/bench.py prepare <MUSDB18-7-STEMS/test> <work dir> [clips]
  python tools/bench.py run <work dir> <dir of model folders> model[,model...]
  python tools/bench.py score <work dir>

MUSDB18 is licensed for research use: it measures the ensemble and never ships with sift.
"""
import glob, itertools, json, os, subprocess, sys, time
import numpy as np

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CLIP = 298000  # the previews are about 6.8 s once the codec padding is cut


def pcm(path, stream):
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-map', f'0:{stream}', '-ac', '2', '-ar', '44100', '-f', 'f32le', '-'],
                         capture_output=True, check=True).stdout
    return np.frombuffer(raw, '<f4').reshape(-1, 2)[1024:1024 + CLIP]


def prepare(source, work, count=10):
    os.makedirs(work, exist_ok=True)
    files = sorted(glob.glob(source + '/*.stem.mp4'))
    names, voice, music = [], [], []
    for f in files[::max(1, len(files) // int(count))]:
        v, m = pcm(f, 4), pcm(f, 1) + pcm(f, 2) + pcm(f, 3)
        if len(v) < CLIP or np.sqrt((v ** 2).mean()) < 5e-3: continue  # SDR means nothing without vocals
        names.append(os.path.basename(f)[:-9]); voice.append(v); music.append(m)
        if len(names) == int(count): break
    v, m = np.concatenate(voice), np.concatenate(music)
    for name, x in (('vocals', v), ('mix', v + m)): x.astype('<f4').tofile(f'{work}/{name}.f32')
    json.dump(names, open(f'{work}/names.json', 'w'))
    print(len(names), 'clips,', round(len(v) / 44100), 's')


def run(work, models, ids):
    catalogue = json.load(open(f'{HERE}/engine/ensembles.json'))['models']
    for i in ids.split(','):
        spec = catalogue[i]['run']
        job = dict(mix=f'{work}/mix.f32', dir=work, device='cpu', keepMembers=True, models=[dict(id=i, graph=f'{models}/{i}/graph.onnx', **spec)], blend=[])
        start = time.time()
        subprocess.run(['node', f'{HERE}/engine/engine.js', json.dumps(job)], check=True, stdout=subprocess.DEVNULL)
        print(i, f'{time.time() - start:.0f}s', flush=True)


def score(work):
    names = json.load(open(f'{work}/names.json'))
    load = lambda n: np.fromfile(f'{work}/{n}.f32', '<f4').reshape(len(names), -1, 2).astype(np.float64)
    truth, mix = load('vocals'), load('mix')
    music = mix - truth
    est = {}
    for i, m in json.load(open(f'{HERE}/engine/ensembles.json'))['models'].items():
        for s in m['run']['stems']:
            if os.path.exists(f'{work}/{i}.{s}.f32'):
                x = load(f'{i}.{s}')
                est[f'{i}.{s}'] = mix - x if s == 'music' else x
    energy = lambda x: (x ** 2).sum((1, 2)) + 1e-9
    sdr = lambda e: 10 * np.log10(np.stack([energy(truth), energy(music)]) / energy(truth - e))
    rows = [(k, sdr(e)) for k, e in est.items()]
    keys = list(est)
    for n in range(2, len(keys) + 1):
        for c in itertools.combinations(keys, n):
            rows.append(('mean ' + ' + '.join(c), sdr(sum(est[k] for k in c) / n)))
    # Louder-wins and quieter-wins blends of the instrumentals, per time-frequency bin, with the mix's own phase
    from scipy.signal import istft, stft
    def spectral(names, pick):
        out = []
        for i in range(len(truth)):
            f = lambda x: stft(x.T, nperseg=2048, noverlap=1536)[2]
            m = f(mix[i]); mags = np.stack([np.abs(f(mix[i] - est[k][i])) for k in names])
            y = istft(pick(mags) * np.exp(1j * np.angle(m)), nperseg=2048, noverlap=1536)[1].T
            out.append(mix[i] - np.pad(y, ((0, max(0, mix.shape[1] - len(y))), (0, 0)))[:mix.shape[1]])
        return np.stack(out)
    for label, pick in (('max mag', lambda m: m.max(0)), ('min mag', lambda m: m.min(0))):
        rows.append((f'{label} of all instrumentals, mix phase', sdr(spectral(keys, pick))))
    best = None
    grid = [w for w in itertools.product(range(6), repeat=len(keys)) if sum(w) == 5]
    for w in grid:
        s = sdr(sum(a * est[k] for a, k in zip(w, keys)) / 5)
        if best is None or s[0].mean() > best[1][0].mean(): best = ('best weights ' + ' '.join(f'{k}={a / 5}' for a, k in zip(w, keys)), s)
    print(f'{"vocals":>7} {"music":>7}  mean SDR in dB over {len(names)} clips')
    for name, s in sorted(rows, key=lambda r: -r[1][0].mean())[:14] + rows[:len(keys)] + [r for r in rows if 'mag' in r[0]] + [best]:
        print(f'{s[0].mean():7.3f} {s[1].mean():7.3f}  {name}')
    print('per clip:', *(f'\n  {n[:40]:40}' + ' '.join(f'{sdr(est[k])[0][i]:6.2f}' for k in keys) + f'  best {best[1][0][i]:6.2f}' for i, n in enumerate(names)))


if __name__ == '__main__':
    globals()[sys.argv[1]](*sys.argv[2:])
