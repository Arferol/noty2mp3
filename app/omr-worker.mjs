// Rozpoznávání not v prohlížeči: homr (Python v Pyodide) + neuronové sítě v onnxruntime-web.
// Běží ve Web Workeru, aby stránka během výpočtu nezamrzla.
import { loadPyodide } from "./pyodide/pyodide.mjs";

const BASE = new URL("./", import.meta.url).href;
const CACHE = "noty2mp3-v1";

const MODELS = {
  segnet: ["models/segnet.onnx"],
  encoder: ["models/encoder.onnx"],
  decoder: ["models/decoder.onnx.part0", "models/decoder.onnx.part1"],
};

let py = null, homr = null, ort = null;
const sessions = {};

const post = (m) => self.postMessage(m);
const status = (text, done = 0, total = 0) => post({ type: "status", text, done, total });

// Stáhne soubor (s mezipamětí prohlížeče, ať se příště nestahuje znovu) a hlásí průběh.
let SIZES = {}, GZ = {}; // GZ = velikosti zabalených souborů (jen na webu, viz tools/web.mjs)
const downloadSize = (path) => GZ[path] || SIZES[path] || 0;
async function fetchCached(path, onBytes) {
  // velikost souboru v adrese: po aktualizaci aplikace se nepoužije stará verze z mezipaměti
  const url = BASE + path + (SIZES[path] ? `?v=${SIZES[path]}` : "");
  let cache = null;
  try { cache = await caches.open(CACHE); } catch { /* bez mezipaměti */ }
  if (cache) {
    try {
      const hit = await cache.match(url);
      if (hit) { const buf = await hit.arrayBuffer(); onBytes(downloadSize(path)); return new Uint8Array(buf); }
    } catch { /* ignorovat */ }
  }
  let out = null;
  if (GZ[path] && self.DecompressionStream) {
    try { out = await download(`${BASE}${path}.gz?v=${SIZES[path]}`, path, onBytes, true); }
    catch (e) { console.warn(e); } // zkusit nezabalený soubor
  }
  out ??= await download(url, path, onBytes, false);
  if (cache) {
    try {
      for (const k of await cache.keys()) if (k.url.split("?")[0] === BASE + path && k.url !== url) await cache.delete(k);
      await cache.put(url, new Response(out.slice()));
    } catch { /* plná mezipaměť */ }
  }
  return out;
}

async function download(url, path, onBytes, packed) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Nepodařilo se stáhnout ${path} (${res.status})`);
  let body = res.body.pipeThrough(new TransformStream({ transform(c, ctl) { onBytes(c.length); ctl.enqueue(c); } }));
  if (packed) body = body.pipeThrough(new DecompressionStream("gzip"));
  const out = new Uint8Array(await new Response(body).arrayBuffer());
  if (SIZES[path] && out.length !== SIZES[path]) throw new Error(`Soubor ${path} se nestáhl celý.`);
  return out;
}

async function loadOrt(multi) {
  if (multi) {
    ort = await import("./ort/ort.wasm.min.mjs");
    ort.env.wasm.wasmPaths = BASE + "ort/";
    ort.env.wasm.numThreads = Math.min(4, navigator.hardwareConcurrency || 1);
  } else {
    const code = await (await fetch(BASE + "ort118/ort.wasm.min.js")).text();
    (0, eval)(code + "\n;self.__ort118 = ort;");
    ort = self.__ort118;
    ort.env.wasm.wasmPaths = BASE + "ort118/";
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.proxy = false;
  }
}

async function init(sizes, gz, opts = {}) {
  SIZES = sizes || {}; GZ = gz || {};
  const total = Object.values(MODELS).flat().reduce((a, p) => a + downloadSize(p), 0);
  let got = 0;
  const tick = (n) => { got = Math.min(total, got + n); status("Stahuji modely pro rozpoznávání not", got, total); };

  // Vícevláknové ONNX Runtime jen tam, kde to prohlížeč opravdu dovolí (spouštěč s izolací stránky).
  // Jinde (GitHub Pages, iPad/iPhone) jednovláknové sestavení 1.18 s běžnou pamětí –
  // vícevláknové si rezervuje velkou sdílenou paměť a Safari to odmítne ("Out of memory").
  let multi = self.crossOriginIsolated && !opts.single;
  await loadOrt(multi);

  // Python + homr
  status("Spouštím Python v prohlížeči");
  const pyReady = (async () => {
    py = await loadPyodide({ indexURL: BASE + "pyodide/" });
    await py.loadPackage(["numpy", "opencv-python", "pillow", "typing-extensions"]);
    const zip = await fetchCached("py/homr.zip", () => {});
    py.unpackArchive(zip.buffer, "zip", { extractDir: "/home/pyodide/omr" });
    py.runPython("import sys; sys.path.insert(0, '/home/pyodide/omr')");
    homr = py.pyimport("homr_web");
  })();

  const loadModels = async () => {
    for (const [name, files] of Object.entries(MODELS)) {
      const chunks = [];
      for (const f of files) chunks.push(await fetchCached(f, tick));
      const size = chunks.reduce((a, c) => a + c.length, 0);
      const buf = new Uint8Array(size); let o = 0;
      for (const c of chunks) { buf.set(c, o); o += c.length; }
      status("Připravuji neuronové sítě", got, total);
      sessions[name] = await ort.InferenceSession.create(buf, { executionProviders: ["wasm"], graphOptimizationLevel: "all" });
    }
  };
  try { await loadModels(); } catch (e) {
    if (!multi) throw e;
    // zařízení vícevláknový výpočet neuneslo (málo paměti) – pokračovat na jednom jádře
    console.warn(e); multi = false; got = 0;
    await loadOrt(false);
    await loadModels();
  }
  status("Připravuji Python a OpenCV");
  await pyReady;
}

function argmax(a, off, n) {
  let best = 0, bv = -Infinity;
  for (let i = 0; i < n; i++) { const v = a[off + i]; if (v > bv) { bv = v; best = i; } }
  return best;
}

// --- backend, který volá Python (homr_web.recognize)
const backend = {
  // batch: bajty float32 [B,3,320,320] -> uint8 [B,320,320] (index nejpravděpodobnější třídy)
  async segnet(bytes, b) {
    const x = new Float32Array(bytes.slice().buffer);
    const out = await sessions.segnet.run({ input: new ort.Tensor("float32", x, [b, 3, 320, 320]) });
    const y = out.output.data, C = 6, P = 320 * 320;
    const res = new Uint8Array(b * P);
    for (let k = 0; k < b; k++) {
      const base = k * C * P;
      for (let p = 0; p < P; p++) {
        let best = 0, bv = y[base + p];
        for (let c = 1; c < C; c++) { const v = y[base + c * P + p]; if (v > bv) { bv = v; best = c; } }
        res[k * P + p] = best;
      }
    }
    return res;
  },

  // x: bajty float32 [1,1,256,1280] -> tokeny osnovy (hladové dekódování jako v homr)
  async tromr(bytes) {
    const x = new Float32Array(bytes.slice().buffer);
    const enc = await sessions.encoder.run({ input: new ort.Tensor("float32", x, [1, 1, 256, 1280]) });
    const context = enc.output;
    const reduced = new ort.Tensor("float32", context.data.slice(0, 512), [1, 1, 512]);
    let cache = Array.from({ length: 32 }, () => new ort.Tensor("float32", new Float32Array(0), [1, 8, 0, 64]));
    const i64 = (v, dims = [1, 1]) => new ort.Tensor("int64", BigInt64Array.from([BigInt(v)]), dims);
    let last = { r: 1, p: 0, l: 0, a: 0, s: 0 };
    const res = { rhythm: [], pitch: [], lift: [], position: [], articulation: [], slur: [], attention: [] };
    for (let step = 0; step < 608; step++) {
      const feeds = {
        rhythms: i64(last.r), pitchs: i64(last.p), lifts: i64(last.l), articulations: i64(last.a), slurs: i64(last.s),
        context: step === 0 ? context : reduced, cache_len: i64(step, [1]),
      };
      cache.forEach((c, i) => { feeds["cache_in" + i] = c; });
      const out = await sessions.decoder.run(feeds);
      const pick = (name) => { const t = out[name]; const n = t.dims[t.dims.length - 1]; return argmax(t.data, t.data.length - n, n); };
      const r = pick("out_rhythms"), p = pick("out_pitchs"), l = pick("out_lifts"),
        pos = pick("out_positions"), a = pick("out_articulations"), s = pick("out_slurs");
      const att = Array.from(out.attention.data);
      cache = cache.map((_, i) => out["cache_out" + i]);
      if (r === 2) break; // EOS
      res.rhythm.push(r); res.pitch.push(p); res.lift.push(l); res.position.push(pos);
      res.articulation.push(a); res.slur.push(s); res.attention.push(att);
      last = { r, p, l, a, s };
    }
    return res;
  },
};

async function recognize(id, bytes) {
  py.FS.writeFile("/tmp/page.png", bytes);
  const jsBackend = backend;
  py.globals.set("_js_backend", jsBackend);
  py.globals.set("_js_progress", (stage, done, total) => {
    if (stage === "segment") status("Hledám osnovy a noty", done, total);
    else status(`Čtu noty – osnova ${Math.min(done + 1, total)} z ${total}`, done, total);
  });
  const xml = await py.runPythonAsync(`
import numpy as np
from pyodide.ffi import to_js

class _Backend:
    async def segnet(self, batch):
        out = await _js_backend.segnet(to_js(batch.astype(np.float32).tobytes()), batch.shape[0])
        return np.frombuffer(out.to_py(), dtype=np.uint8).reshape(batch.shape[0], 320, 320)
    async def tromr(self, x):
        r = (await _js_backend.tromr(to_js(x.astype(np.float32).tobytes()))).to_py()
        r["attention"] = [np.array(a, dtype=np.float32) for a in r["attention"]]
        return r

async def _progress(stage, done, total):
    _js_progress(stage, done, total)

import homr_web
await homr_web.recognize("/tmp/page.png", _Backend(), _progress)
`);
  post({ type: "result", id, xml });
}

self.onmessage = async (e) => {
  const m = e.data;
  try {
    if (m.type === "init") { await init(m.sizes, m.gz, m.opts || {}); post({ type: "ready" }); }
    else if (m.type === "recognize") { await recognize(m.id, m.bytes); }
  } catch (err) {
    post({ type: "error", id: m.id, message: String(err && err.message || err) });
  }
};
