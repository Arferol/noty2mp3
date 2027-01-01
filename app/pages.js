// Vstupní soubory: PDF / obrázek -> stránky jako PNG pro rozpoznávání.
export const MAX_PAGES = 12;

async function canvasPng(canvas) { const b = await new Promise((r) => canvas.toBlob(r, "image/png")); return new Uint8Array(await b.arrayBuffer()); }
export async function imageToPng(file) {
  const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
  const k = Math.min(1, 3000 / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas"); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); g.drawImage(bmp, 0, 0, c.width, c.height);
  if (isBlank(c)) throw new Error(BLANK_MSG);
  return [{ png: await canvasPng(c), url: c.toDataURL("image/jpeg", 0.6) }];
}
// Je plátno prázdné? Na iPadu se PDF někdy vykreslí jako bílá stránka.
// Měří se v dost jemném rozlišení, aby se nespletla stránka s jedinou tenkou osnovou.
export function isBlank(c) {
  const w = Math.min(600, c.width), h = Math.max(1, Math.round((w * c.height) / c.width));
  const s = document.createElement("canvas"); s.width = w; s.height = h;
  const g = s.getContext("2d", { willReadFrequently: true });
  g.imageSmoothingQuality = "high";
  g.fillStyle = "#fff"; g.fillRect(0, 0, w, h); g.drawImage(c, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h).data; let ink = 0;
  for (let i = 0; i < d.length; i += 4) if (d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11 < 200) ink++;
  return ink < w * h * 0.0005;
}
export const BLANK_MSG = "Stránka se na tomto zařízení vykreslila prázdná, takže v ní nejsou vidět noty. Zkuste stránku vyfotit, nebo z PDF udělat snímek obrazovky a nahrát ten obrázek.";

export async function pdfToPngs(file, onPage) {
  const pdfjs = await import("./lib/pdf.min.mjs");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL("./lib/pdf.worker.min.mjs", import.meta.url).href;
  // bez ImageDecoderu, OffscreenCanvasu a hardwarové akcelerace – na iOS s nimi bývají bílé stránky
  const task = pdfjs.getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
    // dekodéry obrázků JBIG2, CCITT a JPEG2000 – bez nich pdf.js noty vložené jako obrázek tiše vynechá
    wasmUrl: new URL("./lib/wasm/", import.meta.url).href,
    isImageDecoderSupported: false, isOffscreenCanvasSupported: false, enableHWA: false,
  });
  const doc = await task.promise;
  const out = [];
  out.total = doc.numPages; // kolik stran PDF opravdu má (čte se jich nejvýš MAX_PAGES)
  try {
    for (let p = 1; p <= Math.min(doc.numPages, MAX_PAGES); p++) {
      onPage?.(p, doc.numPages);
      const page = await doc.getPage(p);
      const vp0 = page.getViewport({ scale: 1 });
      let done = null;
      for (const maxW of [2480, 1600]) { // když vyjde bílá stránka, zkusit menší rozlišení
        const vp = page.getViewport({ scale: Math.min(4, maxW / vp0.width) });
        const c = document.createElement("canvas"); c.width = Math.round(vp.width); c.height = Math.round(vp.height);
        const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
        try { await page.render({ canvasContext: g, viewport: vp, canvas: c }).promise; } catch (e) { console.warn(e); continue; }
        if (!isBlank(c)) { done = { png: await canvasPng(c), url: c.toDataURL("image/jpeg", 0.5) }; break; }
        c.width = c.height = 0; // uvolnit paměť plátna (iOS)
      }
      page.cleanup();
      if (!done) throw new Error(BLANK_MSG);
      out.push(done);
    }
  } finally {
    task.destroy();
  }
  return out;
}
