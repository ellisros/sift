"""Export a RoFormer checkpoint's network as a weight-less ONNX graph.

The graph covers what the model computes between its STFT and iSTFT. Its weights are ONNX external
data that point straight into the author's original .ckpt (a PyTorch .ckpt is an uncompressed zip),
so sift. never converts, re-hosts or redistributes anybody's weights.

  python tools/export_graph.py --msst <Music-Source-Separation-Training checkout> \
      --config model.yaml --ckpt model.ckpt --frames 801 --out engine/graphs/model.onnx [--verify]

Graph: spec [1, 2050, T, 2] -> stems [N, 2050, T, 2]; dim 1 interleaves channels (bin*2 + ch).
Needs: torch onnx onnxruntime librosa einops beartype rotary-embedding-torch pyyaml
"""
import argparse, collections, inspect, os, pickle, sys, zipfile
import numpy as np
import torch, yaml, onnx

ATTENTION_BYTES = 192 << 20  # largest attention matrix held at once


class Attention(torch.nn.Module):
    """The checkpoint's attention with fixed-length rotary tables, run over slices of the batch."""

    def __init__(self, src, n, batch):
        super().__init__()
        self.norm, self.to_qkv, self.to_gates, self.to_out = src.norm, src.to_qkv, src.to_gates, src.to_out
        self.h = src.heads
        angle = torch.outer(torch.arange(n).float(), src.rotary_embed.freqs.detach().float()).repeat_interleave(2, -1)
        d = angle.shape[-1]
        self.register_buffer('cos', angle.cos(), persistent=False)
        self.register_buffer('sin', angle.sin() * torch.tensor([-1.0, 1.0]).repeat(d // 2), persistent=False)
        self.register_buffer('swap', torch.arange(d).view(-1, 2).flip(-1).reshape(-1), persistent=False)
        self.n, self.d, self.batch = n, d, batch
        self.slices = min(batch, -(-(batch * self.h * n * n * 4) // ATTENTION_BYTES))

    def rotate(self, x):
        return x * self.cos + x[..., self.swap] * self.sin

    def forward(self, x):
        x = self.norm(x)
        gates = self.to_gates(x).transpose(1, 2).unsqueeze(-1).sigmoid()
        qkv = self.to_qkv(x).reshape(self.batch, self.n, 3, self.h, self.d).permute(2, 0, 3, 1, 4)
        q, k, v = self.rotate(qkv[0]), self.rotate(qkv[1]), qkv[2]
        size = -(-self.batch // self.slices)
        out = torch.cat([
            ((q[i:i + size] * self.d ** -0.5) @ k[i:i + size].transpose(-1, -2)).softmax(-1) @ v[i:i + size]
            for i in range(0, self.batch, size)])
        return self.to_out((out * gates).transpose(1, 2).reshape(self.batch, self.n, self.h * self.d))


class Core(torch.nn.Module):
    def __init__(self, m, frames):
        super().__init__()
        self.m, self.T = m, frames
        self.B, self.D = len(m.band_split.to_features), m.band_split.to_features[0][1].out_features
        for time, freq in m.layers:
            for tr, n, b in ((time, frames, self.B), (freq, self.B, frames)):
                for layer in tr.layers:
                    layer[0] = Attention(layer[0], n, b)
        self.mel = hasattr(m, 'freq_indices')
        if self.mel:
            # every bin's mask is the mean over the bands holding it: gathers, not a scatter
            where = [(m.freq_indices == f).nonzero()[:, 0] for f in range(2050)]
            depth, pad = max(map(len, where)), len(m.freq_indices)
            idx = torch.tensor([w.tolist() + [pad] * (depth - len(w)) for w in where])
            self.register_buffer('idx', idx, persistent=False)
            self.register_buffer('count', torch.tensor([1.0 / len(w) for w in where]).view(1, -1, 1, 1), persistent=False)

    def forward(self, spec):
        x = spec[:, self.m.freq_indices] if self.mel else spec
        x = self.m.band_split(x.permute(0, 2, 1, 3).reshape(1, self.T, -1))
        for time, freq in self.m.layers:
            x = time(x[0].transpose(0, 1)).transpose(0, 1)
            x = freq(x).unsqueeze(0)
        if hasattr(self.m, 'final_norm'):
            x = self.m.final_norm(x)
        mask = torch.cat([est(x) for est in self.m.mask_estimators]).reshape(len(self.m.mask_estimators), self.T, -1, 2)
        mask = mask.transpose(1, 2)
        if self.mel:
            mask = torch.nn.functional.pad(mask, (0, 0, 0, 0, 0, 1))
            mask = sum(mask[:, self.idx[:, i]] for i in range(self.idx.shape[1])) * self.count
        a, b, c, d = spec[..., :1], spec[..., 1:], mask[..., :1], mask[..., 1:]
        return torch.cat([a * c - b * d, a * d + b * c], -1)


class RMSNorm(torch.nn.Module):
    def __init__(self, src):
        super().__init__()
        self.scale, self.gamma = src.scale, src.gamma

    def forward(self, x):
        return x / x.square().sum(-1, keepdim=True).sqrt().clamp(min=1e-12) * self.scale * self.gamma


def swap_norms(module):
    for name, child in module.named_children():
        if type(child).__name__ == 'RMSNorm':
            setattr(module, name, RMSNorm(child))
        else:
            swap_norms(child)


def load(msst, config, ckpt):
    sys.path.insert(0, msst)
    from models.bs_roformer.bs_roformer import BSRoformer
    from models.bs_roformer.mel_band_roformer import MelBandRoformer
    yaml.SafeLoader.add_constructor('tag:yaml.org,2002:python/tuple', lambda l, n: tuple(l.construct_sequence(n)))
    cfg = yaml.safe_load(open(config))['model']
    cls = MelBandRoformer if 'num_bands' in cfg else BSRoformer
    known = inspect.signature(inspect.unwrap(cls.__init__)).parameters
    model = cls(**{k: v for k, v in cfg.items() if k in known} | {'use_torch_checkpoint': False})
    state = torch.load(ckpt, map_location='cpu', weights_only=True)
    model.load_state_dict({k: v.float() for k, v in state.items()})
    return model.eval()


def tensor_offsets(ckpt):
    """{name: (dtype, shape, byte offset in the file, byte length)} read from the checkpoint's pickle."""
    archive = zipfile.ZipFile(ckpt)
    reader = torch._C.PyTorchFileReader(ckpt)

    class Storage:
        def __init__(self, dtype): self.dtype = dtype

    class Unpickler(pickle.Unpickler):
        def find_class(self, module, name):
            if name == '_rebuild_tensor_v2':
                return lambda st, offset, size, stride, *_: (st, offset, size, stride)
            if name == '_rebuild_parameter':
                return lambda data, *_: data
            if name == 'OrderedDict': return collections.OrderedDict
            if module == 'torch' and name.endswith('Storage'): return name
            raise pickle.UnpicklingError(f'unexpected {module}.{name}')

        def persistent_load(self, pid): return (pid[1], pid[2])

    pkl = next(n for n in archive.namelist() if n.endswith('/data.pkl'))
    dtypes = {'FloatStorage': (onnx.TensorProto.FLOAT, 4), 'HalfStorage': (onnx.TensorProto.FLOAT16, 2)}
    found = {}
    for name, ((storage, key), offset, size, stride) in Unpickler(archive.open(pkl)).load().items():
        dtype, width = dtypes[storage]
        want = tuple(int(np.prod(size[i + 1:])) for i in range(len(size)))
        assert tuple(stride) == want or 1 in size, f'{name} is not contiguous'
        found[name] = (dtype, size, reader.get_record_offset(f'data/{key}') + offset * width, int(np.prod(size)) * width)
    return found


def share_tables(graph):
    """Every layer carries its own copy of the same rotary tables: keep one of each."""
    first, rename = {}, {}
    for node in [n for n in graph.node if n.op_type == 'Constant']:
        data = node.attribute[0].t
        if len(data.raw_data) < 1024: continue
        key = (data.data_type, tuple(data.dims), data.raw_data)
        if key in first:
            rename[node.output[0]] = first[key]
            graph.node.remove(node)
        else:
            first[key] = node.output[0]
    for node in graph.node:
        for i, name in enumerate(node.input):
            if name in rename: node.input[i] = rename[name]


def main():
    p = argparse.ArgumentParser()
    for a in ('msst', 'config', 'ckpt', 'out'): p.add_argument('--' + a, required=True)
    p.add_argument('--frames', type=int, required=True)
    p.add_argument('--weights-name', default='weights.ckpt', help='file name the graph expects beside it')
    p.add_argument('--verify', action='store_true')
    a = p.parse_args()

    model = load(a.msst, a.config, a.ckpt)
    hop, scale = model.stft_kwargs['hop_length'], model.stft_kwargs['normalized']
    torch.manual_seed(0)
    audio = torch.randn(1, 2, (a.frames - 1) * hop) * 0.1 + 0.2 * torch.sin(torch.arange((a.frames - 1) * hop) * 0.05)
    window = torch.hann_window(2048)
    spec = torch.view_as_real(torch.stft(audio[0], 2048, hop, window=window, normalized=scale, return_complex=True))
    spec = spec.permute(1, 0, 2, 3).reshape(1, 2050, a.frames, 2)
    with torch.no_grad():
        want = model(audio) if a.verify else None
        swap_norms(model)
        core = Core(model, a.frames)
        weights = {n for n, _ in core.named_parameters()}
        tmp = a.out + '.tmp'
        torch.onnx.export(core, (spec,), tmp, dynamo=False, opset_version=17, do_constant_folding=False,
                          input_names=['spec'], output_names=['stems'])

    graph, offsets, used = onnx.load(tmp), tensor_offsets(a.ckpt), 0
    os.remove(tmp)
    share_tables(graph.graph)
    casts = []
    for init in graph.graph.initializer:
        name = init.name.removeprefix('m.')
        if name not in offsets:
            assert init.name not in weights, f'{init.name} would be copied into the graph'
            continue
        dtype, shape, offset, length = offsets[name]
        assert tuple(init.dims) == tuple(shape), name
        init.ClearField('raw_data')
        init.data_type, init.data_location = dtype, onnx.TensorProto.EXTERNAL
        del init.external_data[:]
        for k, v in (('location', a.weights_name), ('offset', offset), ('length', length)):
            init.external_data.add(key=k, value=str(v))
        if dtype == onnx.TensorProto.FLOAT16:
            plain, init.name = init.name, init.name + '.f16'
            casts.append(onnx.helper.make_node('Cast', [init.name], [plain], to=onnx.TensorProto.FLOAT))
        used += length
    nodes = casts + list(graph.graph.node)
    del graph.graph.node[:]
    graph.graph.node.extend(nodes)
    with open(a.out, 'wb') as f: f.write(graph.SerializeToString())
    print(f'{a.out}: {os.path.getsize(a.out) / 1e6:.2f} MB, {len(nodes)} nodes, {used / 1e6:.0f} MB of weights by reference')

    if a.verify:
        import onnxruntime as ort, tempfile
        with tempfile.TemporaryDirectory() as d:
            os.link(os.path.abspath(a.ckpt), os.path.join(d, a.weights_name)) if os.stat(a.ckpt).st_dev == os.stat(d).st_dev \
                else __import__('shutil').copy(a.ckpt, os.path.join(d, a.weights_name))
            __import__('shutil').copy(a.out, os.path.join(d, 'g.onnx'))
            got = ort.InferenceSession(os.path.join(d, 'g.onnx')).run(None, {'spec': spec.numpy()})[0]
        out = torch.view_as_complex(torch.from_numpy(got).contiguous()).reshape(len(got), 1025, 2, a.frames).permute(0, 2, 1, 3).reshape(-1, 1025, a.frames)
        out[:, 0] = 0
        out = torch.istft(out, 2048, hop, window=window, normalized=scale)
        want = want.reshape(out.shape[0], -1)[:, :out.shape[1]]
        out = out[:, :want.shape[1]]
        err = 10 * torch.log10(want.square().sum() / (want - out).square().sum())
        print(f'match against the original model: {err:.1f} dB SNR')
        assert err > 60


if __name__ == '__main__':
    main()
