"""Referenční backend pro homr_web v normálním Pythonu (onnxruntime).
Dělá přesně to, co bude dělat JavaScript v prohlížeči – slouží k ověření."""
import asyncio
import glob
import os
import sys

import numpy as np
import onnxruntime as ort

import homr

D = os.path.dirname(homr.__file__)


class NativeBackend:
    def __init__(self, seg=None, enc=None, dec=None):
        self.seg = ort.InferenceSession(seg or glob.glob(f"{D}/segmentation/segnet_*.onnx")[0])
        self.enc = ort.InferenceSession(enc or glob.glob(f"{D}/transformer/encoder_*.onnx")[0])
        self.dec = ort.InferenceSession(dec or glob.glob(f"{D}/transformer/decoder_*.onnx")[0])

    async def segnet(self, batch):
        out = self.seg.run(None, {"input": batch.astype(np.float32)})[0]
        return out.argmax(axis=1).astype(np.uint8)

    async def tromr(self, x, max_len=608, eos=2, depth=8, heads=8, head_dim=64):
        context = self.enc.run(None, {"input": x})[0]
        reduced = context[:, :1]
        cache = [np.zeros((1, heads, 0, head_dim), np.float32) for _ in range(depth * 4)]
        last = {"rhythms": 1, "pitchs": 0, "lifts": 0, "articulations": 0, "slurs": 0}
        res = {k: [] for k in ["rhythm", "pitch", "lift", "position", "articulation", "slur", "attention"]}
        for step in range(max_len):
            feeds = {k: np.array([[v]], np.int64) for k, v in last.items()}
            feeds["context"] = context if step == 0 else reduced
            feeds["cache_len"] = np.array([step], np.int64)
            for i, c in enumerate(cache):
                feeds[f"cache_in{i}"] = c
            outs = self.dec.run(None, feeds)
            r, p, l, pos, a, s, att = (int(o[0, -1].argmax()) if i < 6 else o for i, o in enumerate(outs[:7]))
            cache = outs[7:]
            if r == eos:
                break
            for k, v in zip(["rhythm", "pitch", "lift", "position", "articulation", "slur", "attention"],
                            [r, p, l, pos, a, s, att]):
                res[k].append(v)
            last = {"rhythms": r, "pitchs": p, "lifts": l, "articulations": a, "slurs": s}
        return res


async def main(path, out):
    sys.path.insert(0, os.path.dirname(__file__))
    import homr_web
    xml = await homr_web.recognize(path, NativeBackend())
    open(out, "w").write(xml)


if __name__ == "__main__":
    asyncio.run(main(sys.argv[1], sys.argv[2]))
