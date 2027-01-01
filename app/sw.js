// Service worker: uloží aplikaci v prohlížeči (příště se nestahuje a jede i bez internetu)
// a přidá hlavičky, se kterými smí rozpoznávání běžet na více jádrech procesoru.
// Otisky souborů jsou ve verze.json (vytváří tools/web.mjs při zveřejnění). Nová verze souboru
// se tak stáhne hned a nezměněné soubory zůstanou v mezipaměti.
const CACHE = "noty2mp3-aplikace";
const SCOPE = self.registration.scope;
// základ aplikace, který se uloží hned; ostatní se ukládá při prvním použití
const SHELL = ["index.html", "music.js", "edit.js", "pages.js", "omr-worker.mjs", "verovio-worker.js", "sizes.json", "manifest.webmanifest",
  "lib/libfluidsynth-2.4.6.js", "lib/js-synthesizer.min.js", "lib/lamejs.iife.js"];
// Safari (a všechny prohlížeče na iOS) vícevláknové sítě nezvládne – tam se hlavičky nepřidávají
const WEBKIT = /AppleWebKit/.test(navigator.userAgent) && !/Chrome\//.test(navigator.userAgent);

let versions = null;
async function loadVersions() {
  const url = `${SCOPE}verze.json`, cache = await caches.open(CACHE);
  try {
    const res = await fetch(url, { cache: "no-cache", signal: AbortSignal.timeout(5000) });
    if (res.ok) { await cache.put(url, res.clone()); return (await res.json()).files; }
    if (res.status === 404) return {}; // nezveřejněno přes tools/web.mjs: bez ukládání
  } catch { /* bez internetu */ }
  const old = await cache.match(url);
  return old ? (await old.json()).files : {};
}
const getVersions = (fresh) => (versions = fresh || !versions ? loadVersions() : versions);

async function store(path, hash, res) {
  const body = await res.arrayBuffer();
  const sum = [...new Uint8Array(await crypto.subtle.digest("SHA-256", body))].map((b) => b.toString(16).padStart(2, "0")).join("");
  if (!sum.startsWith(hash)) return; // jiná verze, než čekáme (zrovna se nasazuje): neukládat
  const cache = await caches.open(CACHE), key = `${SCOPE}${path}?h=${hash}`;
  await cache.put(key, new Response(body, { headers: { "content-type": res.headers.get("content-type") || "application/octet-stream" } }));
  for (const k of await cache.keys()) if (k.url.split("?")[0] === SCOPE + path && k.url !== key) await cache.delete(k);
}

async function load(path, event, fresh) {
  const hash = (await getVersions(fresh))[path], cache = await caches.open(CACHE);
  const hit = hash && await cache.match(`${SCOPE}${path}?h=${hash}`);
  if (hit) return hit;
  try {
    const res = await fetch(SCOPE + path, { cache: "no-cache" }); // ověřit u serveru, ne starou kopii z prohlížeče
    if (res.ok && hash) event.waitUntil(store(path, hash, res.clone()).catch(() => { /* plná mezipaměť */ }));
    return res;
  } catch (e) {
    const old = await cache.match(SCOPE + path, { ignoreSearch: true });
    if (old) return old;
    throw e;
  }
}

function isolate(res) {
  if (WEBKIT || !res.ok) return res;
  const headers = new Headers(res.headers);
  headers.delete("content-encoding"); headers.delete("content-length"); // tělo už je rozbalené
  headers.set("Cross-Origin-Opener-Policy", "same-origin");
  headers.set("Cross-Origin-Embedder-Policy", "require-corp");
  headers.set("Cross-Origin-Resource-Policy", "same-origin");
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

self.addEventListener("install", (e) => {
  self.skipWaiting();
  e.waitUntil(getVersions(true).then((v) => Promise.allSettled(SHELL.filter((p) => v[p]).map(async (p) => {
    const res = await fetch(SCOPE + p, { cache: "no-cache" });
    if (res.ok) await store(p, v[p], res);
  }))));
});
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", (e) => {
  const url = e.request.url.split(/[?#]/)[0];
  if (e.request.method !== "GET" || !url.startsWith(SCOPE)) return;
  const path = url.slice(SCOPE.length) || "index.html";
  // modely a homr si ukládá omr-worker.mjs sám
  if (/^(models|py)\//.test(path) || path === "sw.js" || path === "verze.json") return;
  e.respondWith(load(path, e, e.request.mode === "navigate").then(isolate));
});
