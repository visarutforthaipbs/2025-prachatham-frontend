// Speaks Thai text on the reader's own device. Nothing the article says leaves the browser.
// in:  {t:"load"} · {t:"text", paragraphs, run} · {t:"say", i, run}
// out: {t:"progress", done, total} · {t:"ready"} · {t:"total", n, run} · {t:"clip", i, run, pcm, rate, gap, ms} · {t:"error", message}
import init, { Model } from "./engine/phonon_tts.js";
import { Reader } from "./reader.js";
import { complete, finish, longest } from "./tone.js";

const at = (f) => new URL(f, import.meta.url);
const SEEDS = [22n, 33n, 11n], TEMPERATURE = 0.3, STEPS = 2; // steps: 1 is the default; 2 sounds smoother and costs about 15 % more time
let model, voice, rate, reader, segments = [];

// One Relaxed SIMD instruction: Safari cannot compile it and gets the plain SIMD build.
const RELAXED = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 61, 1, 59, 0, 253, 12, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 253, 12, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 253, 12, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 253, 133, 2, 11]);

async function get(f) {
  const r = await fetch(at(f));
  if (!r.ok) throw new Error(`${f}: HTTP ${r.status}`);
  return r;
}

/** voice.bin is gzip. Served as plain bytes, so Content-Length is the real download size. */
async function download(f) {
  const r = await get(f), total = Number(r.headers.get("content-length")) || 13692090; let done = 0;
  const count = new TransformStream({ transform(chunk, c) { done += chunk.length; postMessage({ t: "progress", done, total: Math.max(total, done) }); c.enqueue(chunk); } });
  return new Response(r.body.pipeThrough(count).pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
}

function safetensors(list) { // [name, dtype, shape, bytes]
  const head = {}; let off = 0;
  for (const [n, d, s, b] of list) { head[n] = { dtype: d, shape: s, data_offsets: [off, off + b.length] }; off += b.length; }
  const h = new TextEncoder().encode(JSON.stringify(head)), start = 8 + h.length + ((8 - (h.length % 8)) % 8), out = new Uint8Array(start + off);
  new DataView(out.buffer).setBigUint64(0, BigInt(start - 8), true);
  out.fill(32, 8, start); out.set(h, 8);
  let p = start; for (const [, , , b] of list) { out.set(b, p); p += b.length; }
  return out;
}

/** Undo scripts/tts/pack.py: each row was stored as 8-bit steps of its own scale. */
function unpack(buf) {
  const n = new DataView(buf).getUint32(0, true), meta = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, n))), base = 4 + n, g = { model: [], voice: [] };
  for (const [group, name, type, shape, off, rows] of meta.tensors) {
    const size = shape.reduce((a, b) => a * b, 1);
    if (type !== "I8") { g[group].push([name, type, shape, new Uint8Array(buf, base + off, size * (type === "I64" ? 8 : 4))]); continue; }
    const scale = new Float32Array(buf.slice(base + off, base + off + rows * 4)), q = new Int8Array(buf, base + off + rows * 4, size), out = new Float32Array(size), w = size / rows;
    for (let r = 0, i = 0; r < rows; r++) for (let c = 0; c < w; c++, i++) out[i] = q[i] * scale[r];
    g[group].push([name, "F32", shape, new Uint8Array(out.buffer)]);
  }
  return { meta, model: safetensors(g.model), voice: safetensors(g.voice) };
}

async function load() {
  const json = (f) => get(f).then((r) => r.json());
  const [ipa, en, words, buf] = await Promise.all([json("ipa.json"), json("en.json"), json("words.json"), download("voice.bin"),
    init({ module_or_path: at(WebAssembly.validate(RELAXED) ? "engine/phonon_tts_relaxed.wasm" : "engine/phonon_tts_simd.wasm") })]);
  reader = new Reader(ipa, { words, en });
  const u = unpack(buf), bytes = (x) => new TextEncoder().encode(JSON.stringify(x));
  model = await Model.load(u.model, bytes(u.meta.tokenizer), bytes({ ...u.meta.config, lsd_decode_steps: STEPS }), "f32", "none", "none", [], "cpu");
  voice = model.add_voice(u.voice); rate = model.sample_rate();
}

async function speak(p, seed) {
  const chunks = [], limit = rate * longest(p); let n = 0;
  model.start_generation(voice, p, TEMPERATURE, seed);
  while (n < limit && model.next_chunk() !== undefined) for (let pcm; n < limit && (pcm = await model.generation_step()) !== undefined; ) { chunks.push(pcm); n += pcm.length; }
  model.stop_generation();
  return { chunks, n };
}

async function say({ i, run }) {
  const { p, gap } = segments[i], t0 = performance.now();
  // The mark tells the voice to let the phrase fall. Only at the end: a comma inside a phrase makes it skip whole clauses.
  const text = p + (gap >= 0.5 ? "." : gap >= 0.1 ? "," : "");
  let best = null;
  for (const seed of SEEDS) {
    best = await speak(text, seed);
    if (complete(p, best.n / rate)) break;
  }
  const pcm = finish(best.chunks, best.n, rate);
  postMessage({ t: "clip", i, run, pcm, rate, gap, ms: performance.now() - t0 }, [pcm.buffer]);
}

let queue = Promise.resolve();
onmessage = ({ data }) => {
  queue = queue.then(async () => {
    if (data.t === "load") { await load(); postMessage({ t: "ready" }); }
    if (data.t === "text") { segments = reader.segments(data.paragraphs.join("\n")); postMessage({ t: "total", n: segments.length, run: data.run }); }
    if (data.t === "say") await say(data);
  }).catch((e) => postMessage({ t: "error", message: String(e?.message ?? e) }));
};
