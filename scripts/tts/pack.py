"""Pack Pocket-TTS weights + a saved voice into one 8-bit file for the browser. usage: pack.py model voice config.json tokenizer.json out.gz"""
import gzip, json, struct, sys
import numpy as np


def pack(src_model, src_voice, config, tokenizer, out):
    items, blob = [], bytearray()

    def add(group, k, dt, shape, raw):
        if dt == "I64":
            items.append([group, k, "I64", shape, len(blob), 0]); blob.extend(raw); return
        a = np.frombuffer(raw, {"F16": "<f2", "F32": "<f4"}[dt]).astype(np.float32).reshape(shape)
        if a.ndim < 2 or a.size < 2048:
            items.append([group, k, "F32", shape, len(blob), 0]); blob.extend(a.astype("<f4").tobytes()); return
        rows = a.reshape(-1, a.shape[-1]) if group == "voice" else a.reshape(a.shape[0], -1)
        s = np.abs(rows).max(1); s[s == 0] = 1; s = (s / 127).astype("<f4")
        q = np.clip(np.rint(rows / s[:, None]), -127, 127).astype(np.int8)
        items.append([group, k, "I8", shape, len(blob), rows.shape[0]]); blob.extend(s.tobytes()); blob.extend(q.tobytes())
        while len(blob) % 4: blob.append(0)

    for group, p in (("model", src_model), ("voice", src_voice)):
        b = open(p, "rb").read(); n = struct.unpack("<Q", b[:8])[0]; hh = json.loads(b[8:8 + n])
        for k, x in sorted(((k, x) for k, x in hh.items() if k != "__metadata__"), key=lambda t: (t[1]["dtype"] != "I64", t[0])):
            if k.endswith("/pad"): continue
            name = "flow_lm.condition_provider.conditioners.speaker_wavs.sink" if k == "flow_lm.bos_before_voice" else k
            o0, o1 = x["data_offsets"]; add(group, name, x["dtype"], x["shape"], b[8 + n + o0:8 + n + o1])
    # I64 needs 8-byte alignment inside the voice group; keep it simple: copy on read in JS
    head = json.dumps({"tensors": items, "config": config, "tokenizer": json.load(open(tokenizer)),
                       "credit": "MrJMThaiTTS_CT by FireH2O, CC BY-SA 4.0; changed: stored in 8 bits, slower reference voice. Same licence."},
                      ensure_ascii=False, separators=(",", ":")).encode()
    head += b" " * (-(len(head) + 4) % 8)
    z = gzip.compress(struct.pack("<I", len(head)) + head + bytes(blob), 9)
    open(out, "wb").write(z)
    print(out, f"{len(z) / 1e6:.2f} MB")


if __name__ == "__main__":
    model, voice, config, tokenizer, out = sys.argv[1:]
    pack(model, voice, json.load(open(config)), tokenizer, out)
