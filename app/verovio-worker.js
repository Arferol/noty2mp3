// Sazba not (MusicXML -> SVG) pomocí Verovio, v samostatném workeru.
importScripts("lib/verovio-toolkit-wasm.js");
let tk = null;
const ready = new Promise((res) => { verovio.module.onRuntimeInitialized = () => { tk = new verovio.toolkit(); res(); }; });

self.onmessage = async (e) => {
  const { id, xml, width } = e.data;
  try {
    await ready;
    tk.setOptions({
      pageWidth: Math.max(800, Math.round(width * 100 / 38)), scale: 38, adjustPageHeight: true,
      pageMarginTop: 30, pageMarginBottom: 30, pageMarginLeft: 20, pageMarginRight: 20,
      breaks: "auto", header: "none", footer: "none", svgViewBox: true,
    });
    tk.loadData(xml);
    const pages = [];
    for (let p = 1; p <= tk.getPageCount(); p++) pages.push(tk.renderToSVG(p));
    self.postMessage({ id, pages });
  } catch (err) {
    self.postMessage({ id, error: String(err && err.message || err) });
  }
};
